import { DB, type Row } from './db.ts';
import { D, DAY, HOUR, pos, type Num } from './util.ts';
import { WINDOWS } from './core.ts';
import type { Config } from './config.ts';

export type Metric = 'price' | 'mcap';
export type Outcome = 'dat' | 'khong_dat' | 'chua_ket_thuc' | 'thieu_du_lieu' | 'khong_xet';
export type CallRow = Row & { outcome: Outcome; coverage: number; peak: Num; tuan: string; dai_von_hoa: string };
const winMs = Object.fromEntries(WINDOWS);
const BANDS: [number, string][] = [[10_000, '< 10K'], [50_000, '10K đến 50K'], [250_000, '50K đến 250K'], [1_000_000, '250K đến 1M'], [Infinity, '>= 1M']];
export const band = (v: Num) => (v === null ? 'không rõ' : BANDS.find(b => D(v).lt(b[0]))?.[1] ?? '>= 1M');
/** Tuần phát hiện bắt đầu thứ Hai, theo UTC. */
export const weekOf = (t: number) => { const d = Math.floor(t / DAY), m = d - ((d + 3) % 7); return new Date(m * DAY).toISOString().slice(0, 10); };

export type Filter = { chain?: string; launchpad?: string; week?: string; band?: string; kind: string };

export function outcomes(db: DB, cfg: Config, metric: Metric, threshold: number, win: string, f: Filter, now: number): CallRow[] {
  if (!(win in winMs)) throw new Error('Cửa sổ không hợp lệ');
  const rows = db.all(`SELECT c.*, t.chain, t.address, t.symbol, t.launchpad, w.covered_ms, w.samples win_samples, w.peak_x_price wp, w.peak_x_mcap wm, w.low_x_price wl, w.max_gap_ms, p.dex, p.address pool_address,
      s.x_price, s.x_mcap, s.last_at,
      (SELECT min(at) FROM call_flags g WHERE g.call_id=c.id AND g.kind='mat_thanh_khoan' AND g.status='confirmed') lp_at,
      (SELECT confirmed_at FROM milestones m WHERE m.call_id=c.id AND m.metric=? AND m.threshold=? AND m.status='confirmed') hit_at,
      (SELECT after_at FROM milestones m WHERE m.call_id=c.id AND m.metric=? AND m.threshold=? AND m.status='confirmed' AND m.gap=1) hit_after,
      (SELECT count(*) FROM milestones m WHERE m.call_id=c.id AND m.metric=? AND m.threshold=? AND m.status='pending') cho
    FROM calls c JOIN tokens t ON t.id=c.token_id JOIN call_windows w ON w.call_id=c.id AND w.win=? LEFT JOIN pools p ON p.id=c.pool_id LEFT JOIN call_state s ON s.call_id=c.id
    WHERE c.kind=? AND c.invalid_reason IS NULL ORDER BY c.called_at DESC`, metric, threshold, metric, threshold, metric, threshold, win, f.kind);
  return rows.map(r => {
    const len = winMs[win]!, ended = now >= r.called_at + len;
    const coverage = Math.min(1, r.covered_ms / Math.max(1, Math.min(len, now - r.called_at)));
    const peak = metric === 'price' ? r.wp : r.wm;
    const na = metric === 'price' ? !pos(r.price_usd) : !pos(r.mcap_usd) || D(r.mcap_usd).lt(cfg.moc.von_hoa_goc_toi_thieu);
    const outcome: Outcome = na ? 'khong_xet' : peak !== null && D(peak).gte(threshold) ? 'dat' : !ended ? 'chua_ket_thuc' : coverage >= cfg.theo_doi.do_phu_toi_thieu ? 'khong_dat' : 'thieu_du_lieu';
    const inWin = r.hit_at && r.hit_at <= r.called_at + len;
    return { ...r, outcome, coverage, ended, peak, hit_at: inWin ? r.hit_at : null, hit_ms: inWin ? r.hit_at - r.called_at : null, lp_lost: !!(r.lp_at && r.lp_at <= r.called_at + len), tuan: weekOf(r.called_at), dai_von_hoa: band(r.mcap_usd) } as unknown as CallRow;
  }).filter(r => (!f.chain || r.chain === f.chain) && (!f.launchpad || r.launchpad === f.launchpad) && (!f.week || r.tuan === f.week) && (!f.band || r.dai_von_hoa === f.band));
}

export function statsTable(db: DB, cfg: Config, metric: Metric, f: Filter, now: number, thresholds = [10, 50, 100, 200, 500]): Row[] {
  const out: Row[] = [];
  for (const [win] of WINDOWS) for (const x of thresholds) {
    const rs = outcomes(db, cfg, metric, x, win, f, now), use = rs.filter(r => r.outcome !== 'khong_xet'), old = use.filter(r => r.ended), cov = old.filter(r => r.coverage >= cfg.theo_doi.do_phu_toi_thieu);
    const hit = (a: CallRow[]) => a.filter(r => r.outcome === 'dat').length;
    out.push({ cua_so: win, moc: x, tong_call: rs.length, khong_xet: rs.length - use.length, du_tuoi: old.length, dat_du_tuoi: hit(old), ty_le_du_tuoi: old.length ? hit(old) / old.length : null, du_do_phu: cov.length, dat_du_do_phu: hit(cov), ty_le_du_do_phu: cov.length ? hit(cov) / cov.length : null,
      chua_ket_thuc: use.length - old.length, da_dat_chua_ket_thuc: hit(use) - hit(old), thieu_du_lieu: old.filter(r => r.outcome === 'thieu_du_lieu').length, sup_giam_80: old.filter(r => r.wl != null && D(r.wl).lte('0.2')).length, mat_thanh_khoan: old.filter(r => r.lp_lost).length });
  }
  return out;
}

const FEATURES: [string, string, (r: CallRow) => Num][] = [
  ['Tuổi khi báo', 'phút', r => (r.age_ms == null ? null : D(r.age_ms).div(60000).toFixed())], ['Thanh khoản', 'USD', r => r.liq_usd], ['Vốn hóa', 'USD', r => r.mcap_usd],
  ['Volume (theo khung của nguồn)', 'USD', r => r.volume_usd], ['Holder', '', r => (r.holders == null ? null : String(r.holders))],
  ['Top 10 nắm giữ', '%', r => JSON.parse(r.features).top10 ?? null], ['Mua ròng', 'USD', r => JSON.parse(r.features).mua_rong ?? null], ['Ví dev nắm giữ', '%', r => JSON.parse(r.features).dev_pct ?? null],
];
function summary(a: CallRow[], get: (r: CallRow) => Num) {
  const v = a.map(get).filter((x): x is string => x !== null).map(D).sort((x, y) => x.cmp(y)), q = (p: number) => { if (!v.length) return null; const i = (v.length - 1) * p, lo = v[Math.floor(i)]!, hi = v[Math.ceil(i)]!; return lo.plus(hi.minus(lo).times(i % 1)).toFixed(); };
  return { n: v.length, thieu: a.length ? 1 - v.length / a.length : null, trung_vi: q(0.5), q1: q(0.25), q3: q(0.75) };
}

/** Nhóm đạt mốc so với nhóm đã xác nhận không đạt mốc đối chứng, trong cùng tầng mạng/launchpad/tuần/dải vốn hóa. */
export function research(db: DB, cfg: Config, metric: Metric, threshold: number, control: number, win: string, f: Filter, matched: boolean, now: number) {
  const hits = outcomes(db, cfg, metric, threshold, win, f, now), base = outcomes(db, cfg, metric, Math.min(control, threshold), win, f, now);
  const A = hits.filter(r => r.outcome === 'dat'); let B = base.filter(r => r.outcome === 'khong_dat');
  const key = (r: CallRow) => [r.chain, r.launchpad, r.tuan, r.dai_von_hoa].join('|'), strata = new Set(A.map(key)), before = B.length;
  if (matched) B = B.filter(r => strata.has(key(r)));
  return {
    dat: A, doi_chung: B, loai_do_khac_tang: before - B.length, so_tang: strata.size, tang_co_doi_chung: new Set(B.map(key).filter(k => strata.has(k))).size,
    dem: { chua_ket_thuc: hits.filter(r => r.outcome === 'chua_ket_thuc').length, thieu_du_lieu: hits.filter(r => r.outcome === 'thieu_du_lieu').length, cho_xac_minh: hits.filter(r => r.cho > 0 && r.outcome !== 'dat').length, tong: hits.length },
    so_sanh: FEATURES.map(([ten, don_vi, g]) => ({ ten, don_vi, dat: summary(A, g), doi_chung: summary(B, g) })),
  };
}

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(s)) s = "'" + s; // chặn công thức Excel từ tên token
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export function csv(rows: Row[], tz: string): string {
  if (!rows.length) return '\uFEFFKhông có dữ liệu\r\n';
  const isTime = (k: string) => /(_at|^at|^day)$/.test(k);
  const cols = Object.keys(rows[0]!), f = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const head = cols.flatMap(c => (isTime(c) ? [`${c} (UTC)`, `${c} (${tz})`] : [c]));
  const body = rows.map(r => cols.flatMap(c => (isTime(c) ? (r[c] == null ? ['', ''] : [new Date(r[c]).toISOString(), f.format(r[c])]) : [cell(r[c])])).join(','));
  return '\uFEFF' + [head.map(cell).join(','), ...body].join('\r\n') + '\r\n';
}
export function exportRows(db: DB, cfg: Config, what: string, now: number, kind: string): Row[] {
  switch (what) {
    case 'token': return db.all(`SELECT t.id, t.chain, t.address, t.symbol, t.name, t.launchpad, t.creator, t.stage, t.created_at, t.created_ref, t.first_seen_at, t.first_swap_at, t.first_swap_ref, t.migrated_at, t.migrated_ref, t.reverted, (SELECT count(*) FROM calls c WHERE c.token_id=t.id) so_call FROM tokens t ORDER BY t.id`);
    case 'call': return db.all(`SELECT c.id, t.chain, t.address, t.symbol, t.launchpad, c.strategy, s.version phien_ban, c.episode, c.kind, c.source, p.address pool, c.called_at, c.decided_at, c.tg_sent_at, c.price_usd, c.mcap_usd, c.mcap_def, c.fdv_usd, c.liq_usd, c.volume_usd, c.volume_window, c.holders, c.age_ms, c.age_basis, c.quality, c.invalid_reason, c.closed_at,
      x.x_price, x.x_mcap, x.peak_x_price, x.peak_price_at, x.peak_x_mcap, x.peak_mcap_at, x.low_x_price, x.dd_call_pct, x.dd_peak_pct, x.last_at, x.last_quality, x.samples, (SELECT group_concat(kind||':'||level||':'||status,' ') FROM call_flags g WHERE g.call_id=c.id) co, c.reasons
      FROM calls c JOIN tokens t ON t.id=c.token_id JOIN strategies s ON s.id=c.strategy_id LEFT JOIN pools p ON p.id=c.pool_id LEFT JOIN call_state x ON x.call_id=c.id ORDER BY c.id`);
    case 'quan-sat': return db.all(`SELECT o.id, t.chain, t.address, t.symbol, p.address pool, o.source, o.source_ref, o.observed_at, o.received_at, o.price_usd, o.mcap_usd, o.mcap_def, o.fdv_usd, o.liq_usd, o.liq_ok_usd, o.volume_usd, o.volume_window, o.txns, o.buys, o.sells, o.buyers, o.holders, o.top10_pct, o.dev_pct, o.net_buy_usd, o.fx_rate, o.fx_pair, o.missing, o.reverted FROM observations o JOIN tokens t ON t.id=o.token_id LEFT JOIN pools p ON p.id=o.pool_id WHERE EXISTS(SELECT 1 FROM calls c WHERE c.token_id=o.token_id) ORDER BY o.id DESC LIMIT 200000`);
    case 'moc': return db.all(`SELECT m.id, m.call_id, t.chain, t.address, t.symbol, m.metric, m.threshold, m.status, m.reason, c.called_at, m.after_at, m.seen_at, m.confirmed_at, m.x_value, m.gap FROM milestones m JOIN calls c ON c.id=m.call_id JOIN tokens t ON t.id=c.token_id ORDER BY m.id`);
    case 'quy-ao': return db.all('SELECT v.*, t.chain, t.address, t.symbol FROM quy_vi_the v JOIN tokens t ON t.id=v.token_id ORDER BY v.id');
    case 'tim-token': return db.all('SELECT m.*, t.chain, t.address, t.symbol FROM tim_token m JOIN tokens t ON t.id=m.token_id ORDER BY m.id');
    case 'chien-luoc': return db.all('SELECT v.*, t.chain, t.address, t.symbol FROM cl_vi_the v JOIN tokens t ON t.id=v.token_id ORDER BY v.id');
    case 'thong-ke': return (['price', 'mcap'] as const).flatMap(m => statsTable(db, cfg, m, { kind }, now).map(r => ({ he_so: m === 'price' ? 'x_gia' : 'x_von_hoa', ...r })));
    default: throw new Error('Loại xuất không tồn tại');
  }
}
export { HOUR };
