import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import { fetchJson, Limiter } from './adapters/http.ts';
import { buoc, laiPhan, tinHieu, type Gia, type Lenh, type LuatSmc, type Nen } from './smc.ts';
import { HOUR, MIN } from './util.ts';

/** Coin vốn hóa lớn, hợp đồng USDT trên Binance có thanh khoản dày. Cấu hình so_coin lấy từ đầu danh sách. */
export const COIN = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'LINK', 'ADA', 'AVAX', 'SUI'];
/** Phí Binance Futures bậc thường: 0,02% lệnh chờ, 0,05% lệnh thị trường. Trượt giá và funding là ước tính, luôn tính là chi phí. */
export const GIA: Gia = { maker: 0.0002, taker: 0.0005, truot: 0.0002, funding: 0.0001 };
const G: LuatSmc = { khung: 60, huong: 1440, n: 6, quet: 0, vung: 'fvg', rr: 2.5, nua: true, phien: false, cho: 12, giu: 24 };
/** hoc và kiem: lãi trung bình mỗi lệnh theo R ở 16 tháng đầu và 8 tháng sau, thử trên nến 15 phút của 10 coin từ 28/12/2024 đến 28/12/2026. */
export const LUAT_DT: Record<string, { ten: string; mo_ta: string; L: LuatSmc; lenh: number; hoc: number; kiem: number }> = {
  chinh: { ten: 'FVG 1 giờ', mo_ta: 'FVG ở nửa giá tốt của nhịp, thuận xu hướng ngày, chốt lời 2,5 lần rủi ro', L: G, lenh: 356, hoc: 0.181, kiem: 0.075 },
  rr2: { ten: 'FVG 1 giờ, chốt sớm', mo_ta: 'Như luật chính, chốt lời 2 lần rủi ro', L: { ...G, rr: 2 }, lenh: 293, hoc: 0.162, kiem: 0.178 },
  giu2: { ten: 'FVG 1 giờ, giữ 2 ngày', mo_ta: 'Như luật chính, giữ tối đa 48 giờ', L: { ...G, giu: 48 }, lenh: 353, hoc: 0.265, kiem: 0.096 },
  n5: { ten: 'FVG 1 giờ, nhịp ngắn', mo_ta: 'Như luật chính, đỉnh đáy cần 5 nến xác nhận', L: { ...G, n: 5 }, lenh: 407, hoc: 0.113, kiem: 0.047 },
  ob_fvg: { ten: 'Khối lệnh có FVG', mo_ta: 'Chờ giá về khối lệnh có FVG đi kèm, thuận xu hướng ngày', L: { ...G, vung: 'ob_fvg', nua: false }, lenh: 499, hoc: 0.062, kiem: 0.018 },
  h4: { ten: 'FVG phiên Âu Mỹ', mo_ta: 'Xu hướng 4 giờ, chỉ vào trong phiên London và New York', L: { ...G, huong: 240, phien: true }, lenh: 263, hoc: 0.088, kiem: 0.072 },
  quet15: { ten: 'Quét thanh khoản 15 phút', mo_ta: 'Quét đỉnh đáy rồi phá cấu trúc trên nến 15 phút, vào ở FVG, chốt lời 1,5 lần rủi ro', L: { khung: 15, huong: 240, n: 6, quet: 12, vung: 'fvg', rr: 1.5, nua: false, phien: false, cho: 24, giu: 12 }, lenh: 805, hoc: 0.046, kiem: -0.182 },
  ob15: { ten: 'Khối lệnh 15 phút', mo_ta: 'Phá cấu trúc trên nến 15 phút, chờ về khối lệnh, thuận xu hướng 4 giờ', L: { khung: 15, huong: 240, n: 6, quet: 0, vung: 'ob', rr: 2.5, nua: false, phien: false, cho: 24, giu: 12 }, lenh: 4288, hoc: -0.087, kiem: -0.158 },
};
export const CHINH = 'chinh';
const lim = new Limiter(120), F = 'https://fapi.binance.com/fapi/v1';
export type Nguon = { nen: (coin: string, phut: number, n: number) => Promise<Nen[]>; gia: () => Promise<Record<string, number>> };
const TEN: Record<number, string> = { 15: '15m', 60: '1h', 240: '4h', 1440: '1d' };
/** Dữ liệu giá công khai của Binance Futures, không cần khóa API. */
export const binance = (signal?: AbortSignal): Nguon => ({
  nen: async (c, p, n) => ((await fetchJson(`${F}/klines?symbol=${c}USDT&interval=${TEN[p]}&limit=${n}`, { signal, limiter: lim })) as any[]).map(x => ({ t: Number(x[0]), o: Number(x[1]), h: Number(x[2]), l: Number(x[3]), c: Number(x[4]) })),
  gia: async () => Object.fromEntries(((await fetchJson(`${F}/ticker/price`, { signal, limiter: lim })) as Row[]).map(x => [String(x.symbol).replace(/USDT$/, ''), Number(x.price)])),
});
/** Nến đã đóng của một coin, giữ trong bộ nhớ và chỉ tải phần còn thiếu. */
export class KhoNen {
  private kho = new Map<string, Nen[]>(); private ng: Nguon; constructor(ng: Nguon) { this.ng = ng; }
  async lay(c: string, phut: number, now: number): Promise<Nen[]> {
    const k = `${c}:${phut}`, ms = phut * MIN, cu = this.kho.get(k) ?? [], cuoi = cu.at(-1)?.t ?? 0, thieu = Math.floor(now / ms) - 1 - cuoi / ms; if (cu.length && thieu <= 0) return cu;
    const day = !cu.length || thieu > 90, moi = (await this.ng.nen(c, phut, day ? (phut >= 240 ? 500 : 1000) : 99)).filter(x => x.t + ms <= now && (day || x.t > cuoi)), r = (day ? moi : [...cu, ...moi]).slice(-1000); this.kho.set(k, r); return r;
  }
}
const soDu = (db: DB, luat: string, von: number): number => von + Number(db.get("SELECT COALESCE(sum(lai_usd),0) s FROM dt_lenh WHERE luat=? AND tt='dong'", luat)!.s);
const COT = 'tt, chieu, vao, sl, tp, het_cho, giu, mo_at, dong_at, gia_dong, ly_do_dong';
type Bao = (khoa: string, tin: string) => void;
const so = (v: number): string => v >= 1000 ? v.toFixed(1) : v >= 10 ? v.toFixed(2) : v.toPrecision(4), LY: Record<string, string> = { chot_loi: 'Chốt lời', cat_lo: 'Cắt lỗ', het_gio: 'Hết giờ giữ' };

/** Một lượt: đưa nến mới qua các lệnh đang có, tìm tín hiệu ở nến vừa đóng, ghi giá hiện tại. Mọi lệnh đều là giả lập. */
export async function chayDay(db: DB, cfg: Config, kho: KhoNen, ng: Nguon, now: number, bao: Bao = () => {}): Promise<{ moi: number; mo: number; cho: number; loi: string[] }> {
  const q = cfg.quy_day_trade; if (!db.setting('dt_tu')) { db.setSetting('dt_tu', String(now)); db.setSetting('dt_von', String(q.von_usd)); }
  const von = Number(db.setting('dt_von')), loi: string[] = []; let moi = 0;
  for (const coin of COIN) {
    const dang = db.all(`SELECT id, luat, xet_den, so_luong, rui_ro_usd, ${COT} FROM dt_lenh WHERE coin=? AND tt IN ('cho','mo')`, coin), trong = COIN.indexOf(coin) < q.so_coin; if (!dang.length && !trong) continue;
    try {
      const nho = await kho.lay(coin, 15, now), nen = new Map<number, Nen[]>([[15, nho]]);
      if (trong) for (const p of new Set(Object.values(LUAT_DT).flatMap(x => [x.L.khung, x.L.huong]))) nen.set(p, await kho.lay(coin, p, now));
      db.tx(() => {
        for (const d of dang) {
          const l = d as unknown as Lenh & Row, truoc = l.tt; let den = d.xet_den; for (const b of nho) if (b.t >= den) { buoc(l, b, 15); den = b.t + 15 * MIN; if (l.tt === 'dong' || l.tt === 'huy') break; }
          if (den === d.xet_den) continue; const u: Row = { tt: l.tt, mo_at: l.mo_at, dong_at: l.dong_at, gia_dong: l.gia_dong, ly_do_dong: l.ly_do_dong, xet_den: den };
          if (l.tt === 'dong') { u.lai_usd = laiPhan(l, GIA) * l.vao * d.so_luong; u.lai_r = u.lai_usd / d.rui_ro_usd; }
          db.update('dt_lenh', d.id, u); if (d.luat !== CHINH) continue; const ten = `${coin} ${l.chieu > 0 ? 'mua' : 'bán khống'}`;
          if (truoc === 'cho' && (l.tt === 'mo' || l.tt === 'dong')) bao(`dt:${d.id}:mo`, `<b>Quỹ Day Trade (ảo)</b>\nKhớp ${ten} ở ${so(l.vao)}, cắt lỗ ${so(l.sl)}, chốt lời ${so(l.tp)}`);
          if (l.tt === 'dong') bao(`dt:${d.id}:dong`, `<b>Quỹ Day Trade (ảo)</b>\n${LY[l.ly_do_dong!]} ${ten} ở ${so(l.gia_dong!)}: ${u.lai_usd >= 0 ? '+' : ''}${u.lai_usd.toFixed(2)} USD`);
        }
        if (trong) for (const [luat, { L }] of Object.entries(LUAT_DT)) {
          const s = tinHieu(nen.get(L.khung)!, nen.get(L.huong)!, L).at(-1);
          // Chỉ nhận tín hiệu của nến vừa đóng. Máy tắt lúc có tín hiệu thì bỏ qua, không vào bù theo giá đã biết.
          if (!s || now - s.t > 5 * MIN || now < s.t) continue;
          const mo = db.all("SELECT coin, vao*so_luong g FROM dt_lenh WHERE luat=? AND tt IN ('cho','mo')", luat); if (mo.length >= q.toi_da_lenh || mo.some(x => x.coin === coin)) continue;
          const du = soDu(db, luat, von), con = du * q.don_bay_toi_da - mo.reduce((a, x) => a + x.g, 0), rr = (du * q.rui_ro_phan_tram) / 100, sl = Math.min(rr / Math.abs(s.vao - s.sl), con / s.vao); if (!(sl * s.vao >= 10)) continue;
          const r = db.insert('dt_lenh', { luat, coin, chieu: s.chieu, kieu: s.kieu, ly_do: s.ly_do, tin_at: s.t, vao: s.vao, sl: s.sl, tp: s.tp, het_cho: s.t + L.cho * L.khung * MIN, giu: L.giu, tt: 'cho', so_luong: sl, rui_ro_usd: sl * Math.abs(s.vao - s.sl), xet_den: s.t }, 'OR IGNORE'); moi += r.changes;
        }
      });
    } catch (e) { loi.push(coin); if (loi.length === COIN.length || (e as Row).status === 418) throw e; }
  }
  const gia = await ng.gia(); db.tx(() => {
    for (const l of db.all("SELECT id, coin FROM dt_lenh WHERE tt IN ('cho','mo')")) if (gia[l.coin]) db.run('UPDATE dt_lenh SET gia_cuoi=?, cuoi_at=? WHERE id=?', gia[l.coin], now, l.id);
    const c = db.get('SELECT max(at) a FROM dt_gia_tri')!.a; if (!c || now - c >= 10 * MIN) db.insert('dt_gia_tri', { at: now, gia_tri: giaTri(db, von) }, 'OR IGNORE');
  });
  const d = (tt: string) => db.get('SELECT count(*) n FROM dt_lenh WHERE tt=? AND luat=?', tt, CHINH)!.n; return { moi, mo: d('mo'), cho: d('cho'), loi };
}
const tam = (l: Row): number => l.tt === 'mo' && l.gia_cuoi ? ((l.gia_cuoi - l.vao) * l.chieu - l.vao * (GIA.maker + GIA.taker)) * l.so_luong : 0;
function giaTri(db: DB, von: number, luat = CHINH): number { return soDu(db, luat, von) + db.all("SELECT * FROM dt_lenh WHERE luat=? AND tt='mo'", luat).reduce((s, l) => s + tam(l), 0); }

export function xemDay(db: DB, cfg: Config, now: number): Row {
  const q = cfg.quy_day_trade, tu = Number(db.setting('dt_tu')) || null, von = Number(db.setting('dt_von')) || q.von_usd, gon = (l: Row): Row => ({ ...l, lai_tam: tam(l) });
  const bang = Object.entries(LUAT_DT).map(([ma, x]) => {
    const r = db.all("SELECT lai_r r, lai_usd u FROM dt_lenh WHERE luat=? AND tt='dong' ORDER BY dong_at", ma), n = r.length, tb = n ? r.reduce((s, y) => s + y.r, 0) / n : null, sd = n > 1 ? Math.sqrt(r.reduce((s, y) => s + (y.r - tb!) ** 2, 0) / (n - 1)) : null; let v = von, dinh = von, sut = 0; for (const y of r) { v += y.u; dinh = Math.max(dinh, v); sut = Math.max(sut, 1 - v / dinh); }
    return { ma, ten: x.ten, mo_ta: x.mo_ta, thu: { lenh: x.lenh, hoc: x.hoc, kiem: x.kiem }, n, thang: r.filter(y => y.u > 0).length, tb, sai_so: sd === null ? null : (2 * sd) / Math.sqrt(n), sut, gia_tri: giaTri(db, von, ma) };
  });
  const mo = db.all("SELECT * FROM dt_lenh WHERE luat=? AND tt IN ('mo','cho') ORDER BY tt DESC, tin_at DESC", CHINH).map(gon), xong = db.all("SELECT * FROM dt_lenh WHERE luat=? AND tt='dong' ORDER BY dong_at DESC LIMIT 60", CHINH);
  const all = db.all('SELECT at, gia_tri FROM dt_gia_tri ORDER BY at'), b = Math.max(1, Math.ceil(all.length / 400));
  return { bat: q.bat, tu, von, now, cai_dat: { ...q, coin: COIN.slice(0, q.so_coin) }, chinh: bang.find(x => x.ma === CHINH), bang, mo, xong, huy: db.get("SELECT count(*) n FROM dt_lenh WHERE luat=? AND tt='huy'", CHINH)!.n, duong: all.filter((_, i) => i % b === 0 || i === all.length - 1), dem: db.get('SELECT count(*) n FROM dt_lenh')!.n, gio: HOUR };
}
