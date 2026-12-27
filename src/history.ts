import { DB, type Row } from './db.ts';
import { D, DAY, Decimal, num, pos, type Num } from './util.ts';
import { hashOf, type Config } from './config.ts';

export type Candle = { t: number; o: string; h: string; l: string; c: string; v: Num };
type Part = 'tang_7n' | 'giao_dich' | 'dai_hep' | 'gan_dinh' | 'bien_dong';
export type Score = { state: string; reason: string | null; momentum: number | null; sideways: number | null; volatility: number | null; components: Row };
export const STATES: Record<string, string> = { loi: 'Dữ liệu lỗi hoặc cũ', khong_giao_dich: 'Không giao dịch', tang_soc: 'Tăng sốc', giam_soc: 'Giảm sốc', chua_du: 'Chưa đủ 8 nến', tang_volume: 'Tăng có volume', suy_yeu: 'Suy yếu', di_ngang: 'Đi ngang', chua_ro: 'Chưa rõ xu hướng' };

const clip = (x: Decimal) => Decimal.min(1, Decimal.max(0, x));
export const validCandle = (k: Candle) => [k.o, k.h, k.l, k.c].every(pos) && D(k.h).gte(Decimal.max(k.o, k.c, k.l)) && D(k.l).lte(Decimal.min(k.o, k.c)) && (k.v === null || D(k.v).gte(0));

/** Chấm điểm ngày T. `all` sắp tăng dần; nến sau T bị loại ngay từ đầu nên dữ liệu tương lai không ảnh hưởng. */
export function scoreDay(all: Candle[], day: number, w: Config['xep_hang']): Score {
  const ks = all.filter(k => k.t <= day), none = (state: string, reason: string, components: Row = {}): Score => ({ state, reason, momentum: null, sideways: null, volatility: null, components });
  const cur = ks.at(-1);
  if (!cur || cur.t !== day) return none('loi', cur ? `Nến mới nhất là ${new Date(cur.t).toISOString().slice(0, 10)}` : 'Chưa có nến');
  if (!validCandle(cur)) return none('loi', 'Nến ngày này không hợp lệ');
  if (cur.v !== null && D(cur.v).isZero()) return none('khong_giao_dich', 'Volume ngày bằng 0');
  const prev = ks.at(-2), prevOk = prev && prev.t === day - DAY && validCandle(prev);
  const d1 = prevOk ? D(cur.c).div(prev.c).minus(1) : null;
  const shock = d1 && d1.abs().gte('0.2') ? (d1.gt(0) ? 'tang_soc' : 'giam_soc') : null;
  const last8 = ks.slice(-8);
  const bad = last8.length < 8 ? `Mới có ${last8.length}/8 nến` : last8.some((k, i) => k.t !== day - (7 - i) * DAY) ? 'Chuỗi 8 nến bị thiếu ngày' : last8.some(k => !validCandle(k)) ? 'Có nến không hợp lệ trong 8 ngày' : last8.some(k => !pos(k.v)) ? 'Có ngày thiếu volume hoặc volume bằng 0' : null;
  if (bad) return none(shock ?? 'chua_du', bad);
  const w7 = last8.slice(1), base = last8.slice(0, 7);
  const r7 = D(cur.c).div(last8[0]!.c).minus(1);
  const med = base.map(k => D(k.v!)).sort((a, b) => a.cmp(b))[3]!, R = D(cur.v!).div(med);
  const range = Decimal.max(...w7.map(k => k.h)).div(Decimal.min(...w7.map(k => k.l))).minus(1), top = Decimal.max(...w7.map(k => k.c));
  const part: Record<Part, Decimal> = {
    tang_7n: clip(r7.div('0.2')), giao_dich: clip(R.minus(1).div(2)), dai_hep: clip(D(1).minus(range.div('0.3'))),
    gan_dinh: clip(D(1).plus(D(cur.c).div(top).minus(1).div('0.2'))), bien_dong: clip(d1!.abs().div('0.2')),
  };
  const total = (x: Record<Part, number>) => (Object.keys(part) as Part[]).reduce((s, k) => s.plus(part[k].times(x[k])), D(0)).toDecimalPlaces(4).toNumber();
  const state = shock ?? (r7.gte('0.1') && R.gte('1.5') ? 'tang_volume' : r7.lte('-0.1') ? 'suy_yeu' : range.lte('0.15') && r7.abs().lte('0.05') ? 'di_ngang' : 'chua_ro');
  return { state, reason: null, momentum: total(w.dong_luong), sideways: total(w.di_ngang), volatility: total(w.bien_dong),
    components: { ...Object.fromEntries(Object.entries(part).map(([k, v]) => [k, v.toDecimalPlaces(6).toNumber()])), loi_suat_7n: r7.toDecimalPlaces(6).toNumber(), R: R.toDecimalPlaces(6).toNumber(), dai_gia_7n: range.toDecimalPlaces(6).toNumber(), doi_1n: d1!.toDecimalPlaces(6).toNumber() } };
}

export const candlesOf = (db: DB, poolId: number, tf = '1d') => db.all('SELECT t,o,h,l,c,v FROM candles WHERE pool_id=? AND tf=? ORDER BY t', poolId, tf) as Candle[];
export const lastClosedDay = (now: number) => Math.floor(now / DAY) * DAY - DAY;

export function saveCandles(db: DB, poolId: number, tf: string, unit: string, source: string, ks: Candle[], now: number): { saved: number; rejected: number } {
  return db.tx(() => {
    let saved = 0, rejected = 0;
    const other = db.get('SELECT v_unit FROM candles WHERE pool_id=? AND tf=? AND v_unit<>? LIMIT 1', poolId, tf, unit);
    if (other) throw new Error(`Pool này đang có volume theo đơn vị ${other.v_unit}; không trộn với ${unit}`);
    for (const k of ks) {
      if (!Number.isFinite(k.t) || !validCandle(k) || (tf === '1d' && k.t % DAY !== 0)) { rejected++; continue; }
      db.insert('candles', { pool_id: poolId, tf, t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v, v_unit: unit, source, imported_at: now }, 'OR REPLACE'); saved++;
    }
    return { saved, rejected };
  });
}

/** CSV: time,open,high,low,close,volume. time là ISO 8601 có múi giờ, YYYY-MM-DD (UTC), hoặc epoch giây/mili giây. */
export function parseCandleCsv(text: string): Candle[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  const sep = lines[0]?.includes(';') ? ';' : ',', head = (lines.shift() ?? '').split(sep).map(h => h.trim().toLowerCase().replace(/^"|"$/g, ''));
  const col = (...n: string[]) => head.findIndex(h => n.includes(h));
  const ix = { t: col('time', 'timestamp', 'date'), o: col('open'), h: col('high'), l: col('low'), c: col('close'), v: col('volume') };
  for (const [k, v] of Object.entries(ix)) if (v < 0) throw new Error(`CSV thiếu cột ${({ t: 'time', o: 'open', h: 'high', l: 'low', c: 'close', v: 'volume' } as Row)[k]}`);
  return lines.map((l, i) => {
    const p = l.split(sep).map(x => x.trim().replace(/^"|"$/g, '')), ts = p[ix.t]!;
    let t: number;
    if (/^\d+$/.test(ts)) t = ts.length > 11 ? +ts : +ts * 1000;
    else { if (/T|\s\d/.test(ts) && !/(Z|[+-]\d\d:?\d\d)$/.test(ts)) throw new Error(`Dòng ${i + 2}: thời gian phải ghi múi giờ, ví dụ 2026-12-01T00:00:00Z`); t = Date.parse(ts); }
    const n = (x: number) => num(p[x]);
    if (!Number.isFinite(t) || [ix.o, ix.h, ix.l, ix.c].some(x => n(x) === null)) throw new Error(`Dòng ${i + 2}: dữ liệu không đọc được`);
    return { t, o: n(ix.o)!, h: n(ix.h)!, l: n(ix.l)!, c: n(ix.c)!, v: n(ix.v) };
  }).sort((a, b) => a.t - b.t);
}

export function poolAt(db: DB, tokenId: number, at: number): number | null {
  const l = db.get('SELECT to_pool FROM pool_ref_log WHERE token_id=? AND at<=? ORDER BY at DESC, id DESC LIMIT 1', tokenId, at);
  return l?.to_pool ?? db.get('SELECT ref_pool_id FROM tokens WHERE id=?', tokenId)?.ref_pool_id ?? null;
}

/** Tính và lưu bảng điểm ngày T cho mọi pool có nến. */
export function rankDay(db: DB, cfg: Config, day: number, now: number): number {
  const w = cfg.xep_hang, hash = hashOf(w);
  return db.tx(() => {
    db.insert('config_versions', { kind: 'xep_hang', hash, json: JSON.stringify(w), created_at: now }, 'OR IGNORE');
    const ps = db.all("SELECT DISTINCT p.id, p.token_id FROM pools p JOIN candles c ON c.pool_id=p.id AND c.tf='1d'");
    for (const p of ps) {
      const s = scoreDay(candlesOf(db, p.id), day, w);
      db.insert('scores', { token_id: p.token_id, pool_id: p.id, day, config_hash: hash, computed_at: now, price_state: s.state, reason: s.reason, momentum: s.momentum, sideways: s.sideways, volatility: s.volatility, components: JSON.stringify(s.components) }, 'OR REPLACE');
    }
    return ps.length;
  });
}

type Sample = { day: number; score: number; hit: boolean };
const rate = (a: Sample[]) => ({ n: a.length, dat: a.filter(x => x.hit).length, ty_le: a.length ? a.filter(x => x.hit).length / a.length : null });
/** Phép thử: sau ngày điểm động lượng cao, có giá đóng nào trong 7 ngày kế tiếp >= 1,2 lần không. */
export function momentumTest(db: DB, cfg: Config, threshold = 65) {
  const xs: Sample[] = [];
  for (const p of db.all("SELECT DISTINCT pool_id FROM candles WHERE tf='1d'")) {
    const ks = candlesOf(db, p.pool_id), at = new Map(ks.map(k => [k.t, k]));
    for (const k of ks) {
      const s = scoreDay(ks, k.t, cfg.xep_hang);
      if (s.momentum === null) continue;
      const next = Array.from({ length: 7 }, (_, i) => at.get(k.t + (i + 1) * DAY));
      if (next.some(n => !n || !validCandle(n))) continue; // cần đủ 7 giá đóng để hai nhóm có cùng thời gian quan sát
      xs.push({ day: k.t, score: s.momentum, hit: next.some(n => D(n!.c).gte(D(k.c).times('1.2'))) });
    }
  }
  const days = [...new Set(xs.map(x => x.day))].sort((a, b) => a - b);
  const all = { nguong: threshold, nhom_diem_cao: rate(xs.filter(x => x.score >= threshold)), moi_ngay_du_dieu_kien: rate(xs) };
  if (days.length < 10) return { ...all, tach_tap: null, ghi_chu: 'Cần ít nhất 10 ngày có điểm và đủ 7 ngày sau đó để tách tập chọn ngưỡng và tập kiểm tra.' };
  const cut = days[Math.floor(days.length * 0.6)]!;
  const tune = xs.filter(x => x.day < cut - 7 * DAY), test = xs.filter(x => x.day >= cut); // bỏ 7 ngày giáp ranh vì nhãn chồng lên tập kiểm tra
  const minN = Math.max(5, Math.ceil(tune.length * 0.02));
  const pick = [50, 55, 60, 65, 70, 75, 80].map(t => ({ t, ...rate(tune.filter(x => x.score >= t)) })).filter(x => x.n >= minN).sort((a, b) => b.ty_le! - a.ty_le! || a.t - b.t)[0];
  const at = (t: number) => ({ nguong: t, nhom_diem_cao: rate(test.filter(x => x.score >= t)), moi_ngay_du_dieu_kien: rate(test) });
  return { ...all, tach_tap: { moc_tach: cut, so_mau_chon_nguong: tune.length, nguong_chon_duoc: pick?.t ?? null, kiem_tra_nguong_mac_dinh: at(threshold), kiem_tra_nguong_chon: pick ? at(pick.t) : null }, ghi_chu: pick ? null : 'Tập chọn ngưỡng chưa đủ mẫu điểm cao.' };
}

/** Với mỗi nến sau call: chạm mốc tăng nào, ngưỡng giảm nào, và có xác định được thứ tự không. */
export function candleCrossings(ks: Candle[], basePrice: string, from: number, ups: number[], downPct: number): Row[] {
  const stop = D(basePrice).times(1 - downPct / 100), done = new Set<number>(), out: Row[] = [];
  let down = false;
  for (const k of ks) {
    if (k.t < from || !validCandle(k)) continue;
    const up = ups.filter(u => !done.has(u) && D(k.h).gte(D(basePrice).times(u))), dn = !down && D(k.l).lte(stop);
    if (!up.length && !dn) continue;
    up.forEach(u => done.add(u)); if (dn) down = true;
    out.push({ t: k.t, tang: up, giam: dn ? downPct : null, thu_tu: up.length && dn ? 'Chưa rõ thứ tự' : up.length ? 'Tăng' : 'Giảm' });
  }
  return out;
}
