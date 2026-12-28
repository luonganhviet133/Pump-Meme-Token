import { BO_LOC_GOC, chupGiaTri, ghiGia, ngayCua, nhanTim, toiUu, ungVien } from './quy.ts';
import { existsSync, rmSync } from 'node:fs';
import { DB, dbPath } from './db.ts';
import { Radar } from './core.ts';
import { replay, type Op } from './replay.ts';
import { lastClosedDay, rankDay } from './history.ts';
import { DEFAULTS } from './config.ts';
import { DAY } from './util.ts';

const DAYS = 35, M = 1440;
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
const sol = (n: string) => ('DEMo' + n.replace(/[^1-9A-HJ-NP-Za-km-z]/g, 'x')).padEnd(43, '1');
const evm = (n: number) => '0xde30' + n.toString(16).padStart(36, '0');
const tx = (n: string) => ('MAU' + n.replace(/[^1-9A-HJ-NP-Za-km-z]/g, 'x')).padEnd(64, '2');
const f = (x: number) => Number(x.toPrecision(10)).toString();

/** Đường giá nội suy theo log giữa các điểm [phút, hệ số]; đúng tuyệt đối tại các điểm đó. */
function path(pts: [number, number][], r: () => number, noise = 0.03) {
  return (m: number) => {
    const i = pts.findIndex(p => p[0] >= m); if (i < 0) return pts.at(-1)![1] * (1 + (r() - 0.5) * noise); if (pts[i]![0] === m || i === 0) return pts[i]![1];
    const [a, x] = pts[i - 1]!, [b, y] = pts[i]!, k = (m - a) / (b - a);
    return Math.exp(Math.log(x) + (Math.log(y) - Math.log(x)) * k) * (1 + (r() - 0.5) * noise);
  };
}
const step = (m: number) => (m < 60 ? 2 : m < M ? 10 : m < 7 * M ? 60 : 240);

export function demoOps(): Op[] {
  const ops: Op[] = [], end = DAYS * M, r = rng(20261227);
  type S = { sym: string; name: string; chain: string; addr: string; pad: string; start: number; mcap: number; pts: [number, number][]; liq?: number; liqEnd?: number; dex?: string; quiet?: [number, number]; supply?: (m: number) => number; fdvOnly?: number; holders?: number; noise?: number; devSell?: number };
  const add = (s: S) => {
    const creator = s.chain === 'solana' ? sol('Dev' + s.sym.replace(/\d/g, '')) : evm(900 + s.start % 50), bond = s.chain === 'solana' ? sol('Curve' + s.sym) : null, supply = 1e9, p = path(s.pts, r, s.noise), createTx = tx('Create' + s.sym);
    const b = { chain: s.chain, token: s.addr };
    ops.push({ t: s.start - 20, op: 'token', ...b, symbol: s.sym, name: s.name, launchpad: s.pad, creator, created: true, tx: s.chain === 'solana' ? createTx : undefined, stage: 'moi', source: s.chain === 'solana' ? 'mau-pumpfun' : 'mau-memerush', progress: 4 });
    if (bond) {
      ops.push({ t: s.start - 20, op: 'pool', ...b, pool: bond, dex: 'pumpfun', kind: 'bonding', quote: 'SOL', tx: createTx }, { t: s.start - 20, op: 'event', ...b, pool: bond, tx: createTx, pos: 0, type: 'create', wallet: creator }, { t: s.start - 19.9, op: 'event', ...b, pool: bond, tx: tx('Buy' + s.sym), pos: 0, type: 'buy', wallet: sol('Buyer' + s.sym), usd: 120 });
      ops.push({ t: s.start - 10, op: 'token', ...b, stage: 'sap_chuyen', source: 'mau-memerush', progress: 92 });
    }
    const main = s.chain === 'solana' ? sol('Swap' + s.sym) : evm(5000 + s.start), migTx = tx('Migrate' + s.sym);
    if (s.chain === 'solana') ops.push({ t: s.start - 5, op: 'token', ...b, stage: 'da_chuyen', migrated: true, tx: migTx, pos: 1, source: 'mau-pumpfun', progress: 100 }, { t: s.start - 5, op: 'pool', ...b, pool: main, dex: 'pumpswap', kind: 'amm', quote: 'SOL', tx: migTx, pos: 1 }, { t: s.start - 5, op: 'event', ...b, pool: main, tx: migTx, pos: 1, type: 'migrate' });
    else ops.push({ t: s.start - 5, op: 'token', ...b, stage: 'da_chuyen', migrated: true, source: 'mau-memerush' }, { t: s.start - 5, op: 'pool', ...b, pool: main, dex: s.dex ?? (s.chain === 'bsc' ? 'pancakeswap' : 'uniswap'), kind: 'amm', quote: s.chain === 'bsc' ? 'WBNB' : 'WETH' });
    const times = new Set(s.pts.map(x => x[0])); for (let m = 0; s.start + m <= end && m <= 30 * M; m += step(m)) times.add(m);
    for (const m of [...times].sort((a, c) => a - c)) {
      if (s.start + m > end || (s.quiet && m > s.quiet[0] && m < s.quiet[1])) continue;
      const x = p(m), sup = supply * (s.supply?.(m) ?? 1), price = (s.mcap / supply) * x, mc = price * sup, liq = s.liqEnd != null && m >= s.pts.at(-1)![0] ? s.liqEnd : Math.min(400000, (s.liq ?? 14000) * Math.sqrt(x));
      ops.push({ t: s.start + m, op: 'obs', ...b, pool: main, source: 'mau-dex', price: f(price), mcap: s.fdvOnly != null && m >= s.fdvOnly ? null : f(mc), fdv: f(price * sup), liq: f(liq), vol: f(liq * (0.4 + r())), holders: Math.round((s.holders ?? 140) * Math.sqrt(x) + m / 60), top10: f(18 + (s.start % 17)), dev: f(s.devSell != null && m >= s.devSell ? 0 : 2.4), net: f(300 + 900 * r()) });
    }
    if (s.devSell != null) ops.push({ t: s.start + s.devSell, op: 'event', ...b, pool: main, tx: tx('DevSell' + s.sym), pos: 2, type: 'sell', wallet: creator, usd: 1840 });
    return main;
  };

  // Token chính: Pump.fun, PumpSwap, thêm pool Raydium; x12, x55, x200, x500 theo vốn hóa.
  const meo = sol('Meo'), s0 = 14 * M;
  const meoPool = add({ sym: 'DEMOMEO', name: 'Mèo mẫu', chain: 'solana', addr: meo, pad: 'Pump.fun', start: s0, mcap: 20000, pts: [[0, 1], [40, 12], [300, 55], [3 * M, 200], [3 * M + 240, 500], [6 * M, 180], [12 * M, 90], [21 * M, 60]], holders: 210 });
  const ray = sol('RayMeo');
  ops.push({ t: s0 + 400, op: 'pool', chain: 'solana', token: meo, pool: ray, dex: 'raydium-cpmm', kind: 'amm', quote: 'SOL', tx: tx('RayInit'), pos: 0 }, { t: s0 + 410, op: 'obs', chain: 'solana', token: meo, pool: ray, source: 'mau-dex', price: '0.0011', mcap: '1100000', fdv: '1100000', liq: '2400', vol: '900' });
  ops.push({ t: s0 - 6, op: 'token', chain: 'solana', token: meo, source: 'mau-memerush', stage: 'sap_chuyen' }, { t: s0 + 250, op: 'event', chain: 'solana', token: meo, pool: meoPool, tx: tx('Whale1'), pos: 3, type: 'buy', wallet: sol('CaVoi'), usd: 8200 }, { t: s0 + 600, op: 'event', chain: 'solana', token: meo, pool: meoPool, tx: tx('FeeMeo'), pos: 0, type: 'fee_claim', wallet: sol('DevDEMOMEO'), usd: 640 }, { t: s0 + 700, op: 'watch', chain: 'solana', token: meo, note: 'Token mẫu chính' });
  // Trùng ticker trên mạng khác.
  add({ sym: 'DEMOMEO', name: 'Mèo mẫu (Base)', chain: 'base', addr: evm(1), pad: 'Clanker', start: 15 * M, mcap: 60000, pts: [[0, 1], [200, 1.8], [2 * M, 0.7], [20 * M, 0.4]] });
  add({ sym: 'DEMOSUP', name: 'Nguồn tăng cung', chain: 'bsc', addr: evm(2), pad: 'Four.meme', start: 20 * M, mcap: 50000, pts: [[0, 1], [15 * M, 1.05]], supply: m => (m > 600 ? 4 : 1), noise: 0.01 });
  add({ sym: 'DEMOFDV', name: 'Chỉ còn FDV', chain: 'bsc', addr: evm(3), pad: 'Flap', start: 21 * M, mcap: 30000, pts: [[0, 1], [500, 6], [14 * M, 3]], fdvOnly: 60 });
  add({ sym: 'DEMOCAO', name: 'Đỉnh x5 rồi giảm', chain: 'solana', addr: sol('Cao'), pad: 'Pump.fun', start: 26 * M, mcap: 20000, pts: [[0, 1], [180, 5], [3 * M, 0.75], [9 * M, 0.75]], noise: 0, devSell: 400 });
  add({ sym: 'DEMORUT', name: 'Rút thanh khoản', chain: 'solana', addr: sol('Rut'), pad: 'Pump.fun', start: 24 * M, mcap: 40000, pts: [[0, 1], [90, 3.2], [240, 0.02]], liqEnd: 60, devSell: 230 });
  add({ sym: 'DEMOGAP', name: 'Nguồn mất 3 giờ', chain: 'solana', addr: sol('Gap'), pad: 'Pump.fun', start: 28 * M, mcap: 35000, pts: [[0, 1], [120, 1.4], [320, 11], [6 * M, 6]], quiet: [120, 320] });
  ops.push({ t: 28 * M + 120, op: 'gap', source: 'mau-dex', minutes: 200, reason: 'Mất kết nối (mẫu)' });
  // Nhóm nền để so sánh đạt và không đạt.
  const shapes: [number, number][][] = [[[0, 1], [100, 1.6], [2 * M, 0.5], [30 * M, 0.2]], [[0, 1], [300, 0.4], [30 * M, 0.1]], [[0, 1], [500, 12], [4 * M, 7], [30 * M, 3]], [[0, 1], [200, 2.6], [5 * M, 1.1], [30 * M, 0.6]], [[0, 1], [900, 28], [3 * M, 110], [30 * M, 35]], [[0, 1], [60, 0.7], [M, 0.3], [30 * M, 0.05]]];
  for (let i = 0; i < 18; i++) {
    const c = (['solana', 'solana', 'bsc'] as const)[i % 3]!, start = (1 + Math.floor(i / 6) * 6) * M + i * 97;
    add({ sym: `DEMO${String.fromCharCode(65 + i)}`, name: `Token nền ${i + 1}`, chain: c, addr: c === 'solana' ? sol('Nen' + String.fromCharCode(65 + (i < 8 ? i : i + (i > 13 ? 2 : 1)))) : evm(100 + i), pad: c === 'solana' ? 'Pump.fun' : i % 2 ? 'Four.meme' : 'Flap', start, mcap: 15000 + ((i * 7919) % 60000), pts: shapes[(i * 5 + Math.floor(i / 6)) % 6]!, holders: 70 + ((i * 53) % 260), liq: 9000 + ((i * 3301) % 14000) });
  }
  // Token quá trẻ hoặc chưa đạt điều kiện.
  for (let i = 0; i < 6; i++) {
    const a = sol('Moi' + 'ABCDEF'[i]), t = end - 12 - i * 9, cr = tx('CreateMoi' + 'ABCDEF'[i]);
    ops.push({ t, op: 'token', chain: 'solana', token: a, symbol: `DEMOMOI${i + 1}`, name: `Vừa tạo ${i + 1}`, launchpad: 'Pump.fun', creator: sol(i < 3 ? 'DevNhieu' : 'DevRieng' + 'ABCDEF'[i]), created: true, tx: cr, stage: i > 3 ? 'sap_chuyen' : 'moi', source: 'mau-pumpfun', progress: 5 + i * 17 }, { t, op: 'pool', chain: 'solana', token: a, pool: sol('CurveMoi' + 'ABCDEF'[i]), dex: 'pumpfun', kind: 'bonding', tx: cr }, { t, op: 'event', chain: 'solana', token: a, tx: cr, type: 'create' });
    if (i !== 2) ops.push({ t: t + 3, op: 'obs', chain: 'solana', token: a, source: 'mau-memerush', price: f(4e-6 * (i + 1)), mcap: f(4000 * (i + 1)), liq: f(1500 + 900 * i), vol: f(800 * (i + 1)), holders: 9 + i * 8, buyers: 6 + i * 5, top10: f(22 + i * 6), net: f(120 * i - 100) });
  }
  // Sự kiện bị đảo trên chuỗi.
  const bad = sol('Dao'), badTx = tx('Dao');
  ops.push({ t: end - 400, op: 'token', chain: 'solana', token: bad, symbol: 'DEMODAO', name: 'Giao dịch bị đảo', launchpad: 'Pump.fun', created: true, tx: badTx, stage: 'moi', source: 'mau-pumpfun' }, { t: end - 400, op: 'event', chain: 'solana', token: bad, tx: badTx, type: 'create', commitment: 'confirmed' }, { t: end - 395, op: 'revert', chain: 'solana', tx: badTx });
  // Nến ngày cho bảng xếp hạng: tăng có volume, đi ngang, biến động.
  const rank = (sym: string, addr: string, g: (d: number) => [number, number], range: number) => {
    const start = 4, pool = sol('Pool' + sym);
    ops.push({ t: start * M, op: 'token', chain: 'solana', token: addr, symbol: sym, name: 'Có lịch sử nến', launchpad: 'Pump.fun', stage: 'da_chuyen', source: 'mau-dex', creator: sol('DevNen') }, { t: start * M, op: 'pool', chain: 'solana', token: addr, pool, dex: 'pumpswap', kind: 'amm' });
    const rows: unknown[] = []; let prev = g(start)[0];
    for (let d = start; d < DAYS; d++) { const [c, v] = g(d); rows.push([d, f(prev), f(Math.max(prev, c) * (1 + range)), f(Math.min(prev, c) * (1 - range)), f(c), f(v)]); prev = c; }
    ops.push({ t: end - 1, op: 'candles', chain: 'solana', token: addr, pool, source: 'mau-nen', rows }, { t: end - 2, op: 'obs', chain: 'solana', token: addr, pool, source: 'mau-dex', price: f(prev), mcap: f(prev * 1e9), liq: '95000', vol: f(g(DAYS - 1)[1]), holders: 40 });
  };
  rank('DEMOTANG', sol('Tang'), d => [0.001 * 1.035 ** d, d === DAYS - 1 ? 190000 : 60000 + 900 * d], 0.01);
  rank('DEMONGANG', sol('Ngang'), d => [0.002 * (1 + 0.012 * Math.sin(d)), 42000 + 800 * Math.cos(d)], 0.01);
  rank('DEMOSOC', sol('Soc'), d => [0.003 * (1 + 0.24 * Math.sin(d * 1.7)), 50000 + 45000 * Math.abs(Math.sin(d * 1.7))], 0.05);
  ops.push({ t: end - 30, op: 'topic', chain: 'solana', id: 'mau-1', list: 'moi_nhat', name: 'Mèo trên chuỗi (mẫu)', type: 'Culture', summary: 'Chủ đề tổng hợp để minh họa bảng chủ đề.', inflow: '18250.4', tokens: [{ chain: 'solana', address: meo, symbol: 'DEMOMEO', inflow: '15200', mcap: '1200000' }] }, { t: end - 30, op: 'topic', chain: 'bsc', id: 'mau-2', list: 'dang_len', name: 'Linh vật mùa đông (mẫu)', type: 'Seasonal', summary: 'Chủ đề tổng hợp để minh họa bảng chủ đề.', inflow: '4310', tokens: [{ chain: 'bsc', address: evm(2), symbol: 'DEMOSUP', inflow: '2100', mcap: '52000' }] });
  ops.push({ t: end, op: 'source', name: 'mau-pumpfun', state: 'ok', count: 6 }, { t: end, op: 'source', name: 'mau-dex', state: 'ok', count: 30 }, { t: end, op: 'source', name: 'mau-memerush', state: 'loi', ok: false, failures: 4, error: 'HTTP 429 (giả lập), chờ theo Retry-After' }, { t: end, op: 'source', name: 'mau-raydium', state: 'rong', count: 0, note: 'Nguồn trả lời đúng nhưng không có kết quả' }, { t: end, op: 'source', name: 'mau-topicrush:base', state: 'khong_ho_tro', note: 'Topic Rush không hỗ trợ Base' });
  return ops;
}

/** Chạy đúng bộ máy quỹ ảo trên giá của token mẫu, theo thứ tự thời gian. */
function quyMau(db: DB, end: number): void {
  const cfg = structuredClone(DEFAULTS); let chup = 0; cfg.quy_ao.vao_smc = false; // giá mẫu quá thưa để có tín hiệu phá đỉnh
  // Ví dev mẫu giữ nhiều hơn ngưỡng của bộ lọc thật, nên dữ liệu mẫu dùng ngưỡng riêng để có lệnh minh họa.
  const dau = db.get('SELECT min(observed_at) a FROM observations')!.a; db.insert('bo_loc', { tu_at: dau, tham_so: JSON.stringify({ ...BO_LOC_GOC, dev_max: 100 }), ly_do: 'Bộ lọc của dữ liệu mẫu' });
  db.tx(() => { for (const o of db.all('SELECT id, token_id, observed_at a, price_usd p, liq_ok_usd l FROM observations WHERE price_usd IS NOT NULL AND reverted=0 ORDER BY observed_at, id')) {
    const gia = Number(o.p), tk = o.l == null ? null : Number(o.l), u = ungVien(db, [o.id]);
    ghiGia(db, cfg, o.token_id, gia, tk, o.a); if (u.length) nhanTim(db, cfg, u, new Map([[o.token_id, { gia, tk }]]), o.a); if (o.a - chup >= 30 * 60000) { chup = o.a; chupGiaTri(db, cfg, o.a); }
  } });
  chupGiaTri(db, cfg, end); toiUu(db, cfg, ngayCua(end, cfg.hien_thi.mui_gio), end);
}

export function seedDemo(file = dbPath('demo'), now = Date.now()): { calls: number; applied: number } {
  for (const s of ['', '-wal', '-shm']) if (file !== ':memory:' && existsSync(file + s)) rmSync(file + s);
  const db = new DB(file), base = (Math.floor(now / DAY) - DAYS) * DAY, radar = new Radar(db, structuredClone(DEFAULTS), { kind: 'demo' });
  const r = replay(radar, demoOps(), base), end = base + DAYS * DAY;
  radar.expire(end);
  for (let d = lastClosedDay(end) - 6 * DAY; d < end; d += DAY) rankDay(db, radar.cfg, d, end);
  quyMau(db, end); db.setSetting('demo_now', String(end)); db.setSetting('demo_base', String(base));
  const calls = db.get('SELECT count(*) n FROM calls')!.n; db.close();
  return { calls, applied: r.applied };
}
