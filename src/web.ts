import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DB, dbPath, type Row } from './db.ts';
import { CONFIG_PATH, DEFAULTS, NOTES, loadConfig, render, saveConfig, validate, type Config } from './config.ts';
import { candleCrossings, candlesOf, lastClosedDay, momentumTest, parseCandleCsv, rankDay, saveCandles, STATES } from './history.ts';
import { csv, exportRows, outcomes, research, statsTable, weekOf, type Filter, type Metric } from './stats.ts';
import { explorer } from './core.ts';
import { backup } from './backup.ts';
import { D, DAY, ROOT, clock, errText, isChain, loadEnv, log, napEnv, num, setClockOffset, type Num } from './util.ts';
import { hashOf } from './config.ts';
import { quanTri } from './guide.ts';
import { xemQuy } from './quy.ts';
import { xemDay } from './day-trade.ts';
import { xemBtc } from './btc.ts';
import { xemTacTu } from './tac-tu.ts';
import { bangDieuKhien, loiDk, type DieuKhien } from './dieu-khien.ts';
import { giayNgu, lamViec, type Viec } from './setup.ts';

type Mode = 'live' | 'demo';
const PUB = path.join(ROOT, 'src', 'public');
class Bad extends Error { code: number; constructor(m: string, code = 400) { super(m); this.code = code; } }

const FIELDS = ['price_usd', 'mcap_usd', 'fdv_usd', 'liq_ok_usd', 'liq_usd', 'volume_usd', 'volume_window', 'holders', 'buyers', 'buys', 'sells', 'top10_pct', 'dev_pct', 'net_buy_usd', 'dev_state'];
/** Gộp trường mới nhất từ vài quan sát cuối; mỗi trường giữ thời điểm riêng để giao diện báo dữ liệu cũ. */
function snapshot(db: DB, id: number): Row {
  const obs = db.all('SELECT * FROM observations WHERE token_id=? AND reverted=0 ORDER BY observed_at DESC LIMIT 8', id), out: Row = { at: obs[0]?.observed_at ?? null, nguon: {} };
  for (const f of FIELDS) { const o = obs.find(x => x[f] != null); out[f] = o?.[f] ?? null; if (o) out.nguon[f] = { source: o.source, at: o.observed_at }; }
  out.thieu = obs[0] ? JSON.parse(obs[0].missing) : { tat_ca: 'chưa có quan sát thị trường' };
  return out;
}

function tokens(db: DB, q: URLSearchParams, now: number): Row {
  const where = ['1=1'], p: unknown[] = [], s = (k: string) => q.get(k)?.trim() || null, n = (k: string) => { const v = num(s(k)); return v === null ? null : Number(v); };
  const view = s('view');
  if (view === 'watch') where.push('t.id IN (SELECT token_id FROM watchlist)');
  if (s('chain')) { where.push('t.chain=?'); p.push(s('chain')); }
  if (s('pad')) { where.push('t.launchpad=?'); p.push(s('pad')); }
  if (s('dex')) { where.push('EXISTS(SELECT 1 FROM pools p WHERE p.token_id=t.id AND p.dex=? AND p.reverted=0)'); p.push(s('dex')); }
  if (s('stage')) { where.push('t.stage=?'); p.push(s('stage')); }
  if (n('gio') !== null) { where.push('t.first_seen_at>=?'); p.push(now - n('gio')! * 3600000); }
  if (n('tuoi') !== null) { where.push('coalesce(t.created_at,t.first_seen_at)>=?'); p.push(now - n('tuoi')! * 60000); }
  const text = s('q');
  if (text) {
    where.push('(t.symbol LIKE ? ESCAPE \'\\\' OR t.name LIKE ? ESCAPE \'\\\' OR t.addr_key=? OR t.addr_key=? OR t.id IN (SELECT token_id FROM pools WHERE addr_key=? OR addr_key=?))');
    const like = `%${text.replace(/[\\%_]/g, c => '\\' + c)}%`; p.push(like, like, text, text.toLowerCase(), text, text.toLowerCase());
  }
  const scan = 2000, total = db.get(`SELECT count(*) n FROM tokens t WHERE ${where.join(' AND ')}`, ...p)!.n;
  // Nhiều hơn mức quét: loại trước token chưa từng đạt ngưỡng tối thiểu, để token đáng xem không bị token vừa tạo đẩy ra ngoài.
  if (total > scan) for (const [k, col] of [['liq', 'liq_ok_usd'], ['mc_min', 'mcap_usd'], ['buys', 'buys'], ['buyers', 'buyers']] as const) if (n(k) !== null) { where.push(`EXISTS(SELECT 1 FROM observations o WHERE o.token_id=t.id AND o.reverted=0 AND CAST(o.${col} AS REAL)>=?)`); p.push(n(k)); }
  let rows: Row[] = db.all(`SELECT t.*, p.dex, p.address pool, p.verified, (w.token_id IS NOT NULL) theo_doi, c.id call_id, c.called_at, s.x_price, s.x_mcap, s.peak_x_price, s.peak_x_mcap,
      (SELECT count(*) FROM tokens d WHERE d.chain=t.chain AND d.creator=t.creator) so_token_vi, (SELECT group_concat(DISTINCT source) FROM sightings g WHERE g.token_id=t.id) nguon_thay,
      (SELECT group_concat(kind||':'||status) FROM call_flags f WHERE f.call_id=c.id) co
    FROM tokens t LEFT JOIN pools p ON p.id=t.ref_pool_id LEFT JOIN watchlist w ON w.token_id=t.id LEFT JOIN calls c ON c.id=(SELECT id FROM calls WHERE token_id=t.id AND kind<>'simulated' ORDER BY called_at DESC LIMIT 1) LEFT JOIN call_state s ON s.call_id=c.id
    WHERE ${where.join(' AND ')} ORDER BY t.first_seen_at DESC LIMIT ${scan}`, ...p).map(t => ({ ...t, extra: undefined, so_lieu: snapshot(db, t.id) }));
  const hidden: Record<string, number> = {};
  const range = (key: string, f: string, op: 'min' | 'max') => { const lim = n(key); if (lim === null) return; rows = rows.filter(r => { const v = r.so_lieu[f] as Num; if (v == null) { hidden[f] = (hidden[f] ?? 0) + 1; return false; } return op === 'min' ? D(v).gte(lim) : D(v).lte(lim); }); };
  range('liq', 'liq_ok_usd', 'min'); range('mc_min', 'mcap_usd', 'min'); range('mc_max', 'mcap_usd', 'max'); range('buyers', 'buyers', 'min'); range('buys', 'buys', 'min'); range('top10', 'top10_pct', 'max'); range('holders', 'holders', 'min');
  const num0 = (v: unknown) => (v == null ? -Infinity : Number(v)), sort = s('sort') ?? 'moi';
  if (sort === 'rong') rows.sort((a, b) => num0(b.so_lieu.net_buy_usd) - num0(a.so_lieu.net_buy_usd));
  if (sort === 'liq') rows.sort((a, b) => num0(b.so_lieu.liq_ok_usd) - num0(a.so_lieu.liq_ok_usd));
  if (sort === 'x') rows.sort((a, b) => num0(b.peak_x_price) - num0(a.peak_x_price));
  const cover = Object.fromEntries(FIELDS.map(f => [f, rows.filter(r => r.so_lieu[f] != null).length]));
  return { tong: total, khop: rows.length, quet: Math.min(scan, total), an_vi_thieu: hidden, do_phu: cover, rows: rows.slice(0, 150) };
}

function tokenDetail(db: DB, cfg: Config, id: number): Row {
  const t = db.get('SELECT * FROM tokens WHERE id=?', id); if (!t) throw new Bad('Không có token này', 404);
  const calls = db.all('SELECT c.*, st.version phien_ban FROM calls c JOIN strategies st ON st.id=c.strategy_id WHERE c.token_id=? ORDER BY c.called_at', id).map(c => ({
    ...c, reasons: JSON.parse(c.reasons), features: JSON.parse(c.features), state: db.get('SELECT * FROM call_state WHERE call_id=?', c.id), windows: db.all('SELECT * FROM call_windows WHERE call_id=? ORDER BY ends_at', c.id),
    milestones: db.all('SELECT * FROM milestones WHERE call_id=? ORDER BY metric, threshold', c.id), flags: db.all('SELECT * FROM call_flags WHERE call_id=? ORDER BY at', c.id), messages: db.all('SELECT id, grp, status, created_at, sent_at, last_error FROM outbox WHERE call_id=? ORDER BY id', c.id) }));
  const pools = db.all('SELECT * FROM pools WHERE token_id=? ORDER BY coalesce(created_at, first_seen_at)', id);
  // Tối đa ~1200 điểm: mỗi ô thời gian giữ quan sát cuối cùng để đồ thị không phình theo thời gian theo dõi.
  const span = db.get('SELECT min(observed_at) a, max(observed_at) b FROM observations WHERE token_id=? AND reverted=0', id)!, bucket = Math.max(1, Math.floor(((span.b ?? 0) - (span.a ?? 0)) / 1200));
  const series = db.all(`SELECT max(observed_at) t, price_usd p, mcap_usd m, volume_usd v, liq_ok_usd l, source s, pool_id FROM observations WHERE token_id=? AND reverted=0 AND price_usd IS NOT NULL AND (pool_id IS NULL OR pool_id=? OR ? IS NULL OR pool_id IN (SELECT to_pool FROM pool_ref_log WHERE token_id=?)) GROUP BY observed_at/${bucket} ORDER BY t`, id, t.ref_pool_id, t.ref_pool_id, id);
  const candles = pools.flatMap(p => { const k = candlesOf(db, p.id); return k.length ? [{ pool_id: p.id, dex: p.dex, rows: k }] : []; });
  const refC = candles.find(c => c.pool_id === t.ref_pool_id) ?? candles[0], c0: Row | undefined = calls[0];
  return {
    token: { ...t, extra: JSON.parse(t.extra), link: explorer(t.chain, 'token', t.address) }, so_lieu: snapshot(db, id), pools: pools.map(p => ({ ...p, link: `https://dexscreener.com/${t.chain}/${p.address}` })), calls, series, candles,
    crossings: c0 && refC ? candleCrossings(refC.rows, c0.price_usd, c0.called_at - (c0.called_at % DAY) + DAY, cfg.moc.danh_sach, 50) : [],
    events: db.all('SELECT * FROM chain_events WHERE token_id=? ORDER BY event_at DESC LIMIT 200', id).map(e => ({ ...e, data: JSON.parse(e.data), la_dev: !!e.wallet && e.wallet === t.creator, link: e.tx.startsWith('balance:') ? null : explorer(t.chain, 'tx', e.tx) })),
    pool_log: db.all('SELECT * FROM pool_ref_log WHERE token_id=? ORDER BY at, id', id), sightings: db.all('SELECT * FROM sightings WHERE token_id=? ORDER BY received_at', id),
    cung_vi: t.creator ? db.all('SELECT id, symbol, address, created_at, first_seen_at, stage FROM tokens WHERE chain=? AND creator=? AND id<>? ORDER BY first_seen_at DESC LIMIT 50', t.chain, t.creator, id) : [],
    scores: db.all('SELECT * FROM scores WHERE token_id=? AND config_hash=? ORDER BY day DESC LIMIT 14', id, hashOf(cfg.xep_hang)).map(s => ({ ...s, components: JSON.parse(s.components) })), theo_doi: !!db.get('SELECT 1 FROM watchlist WHERE token_id=?', id),
  };
}

export function startWeb(port: number, openDb: (m: Mode) => DB, defaultMode: Mode = 'live', viec: Viec = {}, dk: DieuKhien = {}): Promise<{ close: () => void; port: number }> {
  let cfg = loadConfig(); const bang = bangDieuKhien({ chay: viec.chay, ...dk });
  const api = async (req: IncomingMessage, url: URL, body: Row): Promise<unknown> => {
    const q = url.searchParams, mode: Mode = q.get('mode') === 'demo' ? 'demo' : q.get('mode') === 'live' ? 'live' : defaultMode, db = openDb(mode), p = url.pathname.slice(5), post = req.method === 'POST';
    if (existsSync(CONFIG_PATH)) try { cfg = loadConfig(); } catch { /* giữ cấu hình hợp lệ gần nhất; trang Cấu hình báo lỗi */ }
    if (mode === 'live') setClockOffset(Number(db.setting('clock_offset') ?? 0));
    const use = mode === 'demo' ? structuredClone(DEFAULTS) : cfg, now = mode === 'demo' ? Number(db.setting('demo_now') ?? clock()) : clock(), kind = q.get('kind') === 'simulated' ? 'simulated' : mode;
    const metric: Metric = q.get('he_so') === 'price' ? 'price' : 'mcap', win = q.get('cua_so') ?? '7d';
    const f: Filter = { kind, chain: q.get('chain') || undefined, launchpad: q.get('pad') || undefined, week: q.get('tuan') || undefined, band: q.get('dai') || undefined };
    const pos1 = (k: string, d: number) => { const v = Number(q.get(k) ?? d); if (!(v > 1)) throw new Bad('Mốc phải lớn hơn 1'); return v; };
    if (post && !['config', 'config/check', 'watch', 'candles', 'outbox', 'backup', 'thiet-lap', 'dieu-khien'].includes(p)) throw new Bad('Không có thao tác này', 404);
    switch (p) {
      case 'meta': {
        const hb = Number(db.setting('collector_heartbeat') ?? 0);
        return { mode, now, phien: bang.luc, ma_moi: bang.maMoi(), tz: use.hien_thi.mui_gio, moc: use.moc.danh_sach, thu_thap: { chay: mode === 'live' && Date.now() - hb < 30000, luc: hb || null }, telegram: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID), launchpads: db.all('SELECT DISTINCT launchpad v FROM tokens WHERE launchpad IS NOT NULL ORDER BY 1').map(x => x.v), dexes: db.all('SELECT DISTINCT dex v FROM pools ORDER BY 1').map(x => x.v),
          tuan: [...new Set(db.all('SELECT called_at a FROM calls').map(x => weekOf(x.a)))].sort().reverse(), dem: { token: db.get('SELECT count(*) n FROM tokens')!.n, call: db.get('SELECT count(*) n FROM calls WHERE kind=?', mode)!.n, theo_doi: db.get('SELECT count(*) n FROM calls WHERE closed_at IS NULL AND kind=?', mode)!.n }, states: STATES, ngay_diem: lastClosedDay(now) };
      }
      case 'tokens': return tokens(db, q, now);
      case 'token': return tokenDetail(db, use, Number(q.get('id')));
      case 'calls': {
        const kq = outcomes(db, use, metric, pos1('moc', 10), win, f, now).slice(0, 500);
        return kq.map(({ reasons, features, ...r }: Row) => ({ ...r, reasons: JSON.parse(reasons) }));
      }
      case 'alerts': return db.all(`SELECT g.*, c.token_id, t.symbol, t.chain, t.address FROM (SELECT id, call_id, 'co' loai, kind, level, status, at, detail FROM call_flags UNION ALL SELECT id, call_id, 'moc', metric, threshold, status, seen_at, reason FROM milestones m WHERE NOT EXISTS(SELECT 1 FROM milestones n WHERE n.call_id=m.call_id AND n.metric=m.metric AND n.seen_at=m.seen_at AND n.status=m.status AND n.threshold>m.threshold)) g JOIN calls c ON c.id=g.call_id JOIN tokens t ON t.id=c.token_id WHERE (g.status='pending' OR g.loai='moc' OR g.kind IN('mat_thanh_khoan','dev_ban','dev_chuyen','dev_giam_so_du','giam_tu_dinh')) ORDER BY g.at DESC LIMIT 60`);
      case 'ranking': {
        const day = Number(q.get('ngay')) || lastClosedDay(now), prof = ({ dong_luong: 'momentum', di_ngang: 'sideways', bien_dong: 'volatility' } as Row)[q.get('ho_so') ?? 'dong_luong'] ?? 'momentum', hash = hashOf(use.xep_hang);
        const have = db.get('SELECT count(*) n FROM scores WHERE day=? AND config_hash=?', day, hash)!.n; if (!have) rankDay(db, use, day, now);
        const rows = db.all(`SELECT s.*, t.symbol, t.name, t.chain, t.address, t.launchpad, p.dex, p.last_liq, p.address pool FROM scores s JOIN tokens t ON t.id=s.token_id JOIN pools p ON p.id=s.pool_id WHERE s.day=? AND s.config_hash=? ORDER BY s.${prof} IS NULL, s.${prof} DESC, t.symbol LIMIT 300`, day, hash);
        return { ngay: day, trong_so: use.xep_hang, phien_ban: hash, cac_ngay: db.all('SELECT DISTINCT t FROM candles WHERE tf=? ORDER BY t DESC LIMIT 60', '1d').map(x => x.t).filter((t: number) => t <= lastClosedDay(now)), rows: rows.filter(r => !f.chain || r.chain === f.chain).map(r => ({ ...r, components: JSON.parse(r.components), thanh_khoan_cao_rui_ro: r.last_liq != null && isChain(r.chain) && D(r.last_liq).lt(use.chat_luong.thanh_khoan_xac_nhan[r.chain]) })) };
      }
      case 'day': return xemDay(db, use, now);
      case 'btc': return xemBtc(db, use, now);
      case 'quy': if (q.get('tab') === 'tac-tu') return { ...xemQuy(db, use, { tab: 'tac-tu' }, now), tac_tu: xemTacTu(db, use, now) }; return xemQuy(db, use, { tab: q.get('tab'), loc: q.get('loc'), dot: Number(q.get('dot')) || undefined }, now);
      case 'dieu-khien': { const live = openDb('live'); if (!post) return bang.xem(live); try { return await bang.lam(live, body.viec); } catch (e) { return loiDk(e); } }
      case 'quan-tri': return quanTri(db, use, now, await giayNgu(viec.chay));
      case 'thiet-lap': {
        if (!post) throw new Bad('Không có thao tác này', 404); if (mode !== 'live') throw new Bad('Chuyển sang Dữ liệu thật rồi thiết lập');
        try {
          const pid = db.setting('collector_pid'); let doi = false;
          const r = await lamViec(db, body, { ...viec, nap: () => (doi = viec.nap?.() ?? false) }); cfg = loadConfig();
          // Chờ bộ thu thập chạy lại rồi mới trả lời, để trang không báo nhầm là nó đang dừng.
          for (let i = 0; doi && i < 48 && db.setting('collector_pid') === pid; i++) await new Promise(ok => setTimeout(ok, 250));
          return r;
        } catch (e) { return { ok: false, loi: errText(e) }; }
      }
      case 'momentum': return momentumTest(db, use);
      case 'topics': {
        const chain = q.get('chain') || 'solana', list = q.get('list') || 'moi_nhat';
        const st = db.get('SELECT * FROM source_status WHERE source LIKE ? ORDER BY last_try_at DESC LIMIT 1', `%topicrush:${chain}%`);
        const last = db.get('SELECT max(snap_at) a FROM topics WHERE chain=? AND list=?', chain, list)!.a;
        const rows = last ? db.all('SELECT * FROM topics WHERE chain=? AND list=? AND snap_at=? ORDER BY CAST(inflow AS REAL) DESC', chain, list, last).map(r => ({ ...r, tokens: (JSON.parse(r.tokens) as Row[]).map(x => ({ ...x, id: db.get('SELECT id FROM tokens WHERE chain=? AND addr_key=?', chain, chain === 'solana' ? x.address : String(x.address).toLowerCase())?.id ?? null })) })) : [];
        return { trang_thai: chain === 'base' ? 'khong_ho_tro' : st?.state === 'loi' ? 'loi' : !st && !rows.length ? 'chua_chay' : rows.length ? 'ok' : 'rong', loi: st?.last_error ?? null, chup_luc: last, so_lan_chup: db.get('SELECT count(DISTINCT snap_at) n FROM topics WHERE chain=? AND list=?', chain, list)!.n, rows };
      }
      case 'research': {
        const r = research(db, use, metric, pos1('moc', 100), pos1('doi_chung', 10), win, f, q.get('ghep') !== '0', now), slim = (a: Row[]) => a.map(({ reasons, features, ...x }) => x);
        return { ...r, dat: slim(r.dat), doi_chung: slim(r.doi_chung) };
      }
      case 'stats': return statsTable(db, use, metric, f, now);
      case 'sources': return { nguon: db.all('SELECT * FROM source_status ORDER BY source'), khoang_thieu: db.all('SELECT * FROM source_gaps ORDER BY from_at DESC LIMIT 100'), checkpoint: db.all('SELECT * FROM checkpoints'), smoke: db.all('SELECT * FROM smoke WHERE id IN (SELECT max(id) FROM smoke GROUP BY adapter) ORDER BY adapter'), outbox: db.all('SELECT status, count(*) n FROM outbox GROUP BY status'), tin_can_xu_ly: db.all("SELECT id, grp, status, attempts, created_at, last_error, substr(body,1,120) body FROM outbox WHERE status IN('unknown','error') ORDER BY id DESC LIMIT 50"), bi_dao: db.get("SELECT count(*) n FROM chain_events WHERE commitment='reverted'")!.n };
      case 'config': {
        if (!post) { let loi: string | null = null; try { loadConfig(); } catch (e) { loi = errText(e); } return { cfg, notes: NOTES, defaults: DEFAULTS, tep: CONFIG_PATH, loi }; }
        const v = validate(body.cfg); if (v.errors.length) return { ok: false, errors: v.errors };
        saveConfig(v.cfg); cfg = v.cfg; return { ok: true };
      }
      case 'watch': {
        const id = Number(body.id); if (!db.get('SELECT 1 FROM tokens WHERE id=?', id)) throw new Bad('Không có token này', 404);
        if (body.on) db.insert('watchlist', { token_id: id, added_at: clock() }, 'OR IGNORE'); else db.run('DELETE FROM watchlist WHERE token_id=?', id);
        return { ok: true };
      }
      case 'candles': {
        const pl = db.get('SELECT id FROM pools WHERE id=?', Number(body.pool_id)); if (!pl) throw new Bad('Không có pool này', 404);
        if (!['USD', 'token', 'quote'].includes(body.unit)) throw new Bad('Chọn đơn vị volume');
        const r = saveCandles(db, pl.id, '1d', body.unit, 'csv', parseCandleCsv(String(body.csv)), clock()); for (let i = 0; i < 7; i++) rankDay(db, use, lastClosedDay(now) - i * DAY, now); return { ok: true, ...r };
      }
      case 'outbox': {
        const r = db.run("UPDATE outbox SET status=?, next_at=?, attempts=0 WHERE id=? AND status IN('unknown','error')", body.action === 'gui_lai' ? 'pending' : 'dismissed', clock(), Number(body.id)); return { ok: r.changes === 1 };
      }
      case 'backup': return { ok: true, thu_muc: await backup(db, mode) };
      default: throw new Bad('Không có đường dẫn này', 404);
    }
  };
  const send = (res: ServerResponse, code: number, type: string, data: string | Buffer, extra: Row = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'", ...extra }); res.end(data); };
  const FILES: Row = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'] };
  let real = port;
  const server = createServer(async (req, res) => {
    try {
      // Chặn DNS rebinding và gọi chéo trang: web chỉ nhận tên máy cục bộ.
      const hosts = [`127.0.0.1:${real}`, `localhost:${real}`];
      if (!hosts.includes(req.headers.host ?? '')) return send(res, 403, 'text/plain; charset=utf-8', 'Chỉ truy cập qua 127.0.0.1');
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${real}`);
      if (!['GET', 'POST'].includes(req.method ?? '')) return send(res, 405, 'text/plain', '');
      let body: Row = {};
      if (req.method === 'POST') {
        if ((req.headers.origin && !hosts.some(h => req.headers.origin === `http://${h}`)) || !req.headers['content-type']?.startsWith('application/json')) return send(res, 403, 'text/plain; charset=utf-8', 'Yêu cầu không hợp lệ');
        const parts: Buffer[] = []; let size = 0;
        for await (const c of req) { size += c.length; if (size > 10_000_000) throw new Bad('Tệp lớn hơn 10 MB', 413); parts.push(c as Buffer); }
        try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new Bad('JSON không hợp lệ'); }
      }
      if (url.pathname === '/export') {
        const m: Mode = url.searchParams.get('mode') === 'demo' ? 'demo' : 'live', db = openDb(m), what = url.searchParams.get('loai') ?? '';
        if (what === 'cau-hinh') return send(res, 200, 'application/json; charset=utf-8', render(m === 'demo' ? DEFAULTS : cfg), { 'content-disposition': 'attachment; filename="cau-hinh.jsonc"' });
        const now = m === 'demo' ? Number(db.setting('demo_now')) : clock();
        return send(res, 200, 'text/csv; charset=utf-8', csv(exportRows(db, cfg, what, now, m), cfg.hien_thi.mui_gio), { 'content-disposition': `attachment; filename="${m}-${what}.csv"` });
      }
      if (url.pathname.startsWith('/api/')) return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(await api(req, url, body)));
      const f = FILES[url.pathname]; if (!f) return send(res, 404, 'text/plain; charset=utf-8', 'Không tìm thấy');
      send(res, 200, f[1], readFileSync(path.join(PUB, f[0])));
    } catch (e) { const code = e instanceof Bad ? e.code : 500; if (code === 500) log('web', errText(e)); send(res, code, 'application/json; charset=utf-8', JSON.stringify({ error: errText(e) })); }
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => { real = (server.address() as { port: number }).port; ok({ close: () => { server.closeAllConnections(); server.close(); }, port: real }); }); });
}

if (import.meta.main) {
  loadEnv();
  const dbs = new Map<Mode, DB>(), open = (m: Mode) => { let d = dbs.get(m); if (!d) { d = new DB(dbPath(m)); dbs.set(m, d); } return d; };
  const port = Number(process.env.RADAR_PORT || 8877), mode: Mode = process.argv.includes('--demo') ? 'demo' : 'live';
  startWeb(port, open, mode, { nap: () => !!process.send && process.send('nap-env') !== false }, process.send ? { gui: m => process.send!(m) !== false } : {}).then(w => log('web', `Mở http://127.0.0.1:${w.port}${mode === 'demo' ? '/?mode=demo' : ''}`), e => { log('web', (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Cổng ${port} đang được dùng. Đặt RADAR_PORT khác trong .env.` : errText(e)); process.exit(1); });
}
if (import.meta.main) { process.on('message', m => { if (m === 'stop') process.exit(0); if (m === 'nap-env') napEnv(); }); process.on('disconnect', () => process.exit(0)); process.on('SIGINT', () => { if (!process.connected) process.exit(0); }); }
