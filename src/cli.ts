import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { DB, dbPath, type Row } from './db.ts';
import { loadConfig } from './config.ts';
import { Radar } from './core.ts';
import { seedDemo } from './demo.ts';
import { readOps, replay } from './replay.ts';
import { ngayCua, toiUu, toiUuDai } from './quy.ts';
import { backup, donBan, restore } from './backup.ts';
import { lastClosedDay, parseCandleCsv, poolAt, rankDay, saveCandles } from './history.ts';
import { Monitor, fetchJson } from './adapters/http.ts';
import { BINANCE_CHAIN, MEME_URL, PROTOCOL, RANK, TOPIC_URL, fetchMemeRush, fetchTopics } from './adapters/binance.ts';
import { DEX_URL, GECKO_URL, backfillDaily, fetchDaily, fetchNewRaydium, fetchPairs, fetchTokens, solPrice } from './adapters/dex.ts';
import { FEEDS, Solana } from './adapters/solana.ts';
import { parseLogs } from './adapters/decode.ts';
import { DAY, clock, errText, fmtTime, fmtUsd, fmtX, isChain, loadEnv, normAddr, setClockOffset, sleep, type Chain } from './util.ts';

const HELP = `Lệnh:
  seed-demo                                   Nạp lại dữ liệu mẫu vào data/demo.db
  replay --file fixtures/x.jsonl [--db tệp]   Phát lại sự kiện vào một cơ sở dữ liệu riêng (mặc định data/replay.db)
  backfill --token <địa chỉ> [--mang solana] [--nguon nen|chuoi]   Nến ngày từ GeckoTerminal, hoặc giao dịch đầu tiên từ RPC Solana
  nhap-nen --pool <địa chỉ> --file nen.csv --don-vi USD|token|quote [--mang solana]
  mo-phong --token <địa chỉ> --luc 2026-12-27T10:00:00Z [--mang solana]   Tạo call "mô phỏng tại T" từ dữ liệu đã lưu
  smoke [--chi tên]                           Thử trực tiếp từng nguồn và lưu kết quả
  toi-uu                                      Chạy bước tối ưu bộ lọc quỹ ảo của hôm nay
  backup [--demo]                             Sao lưu cơ sở dữ liệu và cấu hình
  restore --thu-muc data/backups/...          Khôi phục (dừng ứng dụng trước)`;

const need = (v: unknown, k: string): string => { if (typeof v !== 'string' || !v) throw new Error(`Thiếu --${k}\n\n${HELP}`); return v; };
const token = (r: Radar, chain: string, a: string): Row => { if (!isChain(chain)) throw new Error('Mạng phải là solana, bsc hoặc base'); const t = r.token(chain, a); if (!t) throw new Error('Token chưa có trong cơ sở dữ liệu. Để ứng dụng thấy token này trước.'); return t; };

/** Tái hiện quy tắc tại T bằng đúng những gì đã nhận được đến T. */
export function simulate(db: DB, cfg: ReturnType<typeof loadConfig>, tokenId: number, at: number): { callId: number | null; reason: string } {
  const r = new Radar(db, cfg, { kind: 'simulated' }), pool = poolAt(db, tokenId, at), o = db.get('SELECT * FROM observations WHERE token_id=? AND (pool_id IS NULL OR ? IS NULL OR pool_id=?) AND reverted=0 AND received_at<=? AND observed_at>=? AND price_usd IS NOT NULL AND mcap_usd IS NOT NULL ORDER BY observed_at DESC LIMIT 1', tokenId, pool, pool, at, at - cfg.chat_luong.du_lieu_cu_giay * 1000);
  if (!o) return { callId: null, reason: `Không đủ dữ liệu tại T: cần một quan sát có giá và vốn hóa nhận được trong ${cfg.chat_luong.du_lieu_cu_giay} giây trước T` };
  const c = r.criteria(tokenId, o); if (!c.ok) return { callId: null, reason: 'Token không qua điều kiện tại T: ' + c.reasons.filter(x => !x.dat).map(x => `${x.ten} ${x.gia_tri ?? 'thiếu'} (cần ${x.dieu_kien} ${x.nguong})`).join('; ') };
  if (db.get("SELECT 1 FROM calls WHERE token_id=? AND kind='simulated' AND closed_at IS NULL", tokenId)) return { callId: null, reason: 'Đã có call mô phỏng đang mở cho token này' };
  const id = r.evaluateObs(o.id); if (id === null) return { callId: null, reason: 'Token đã bị thu hồi hoặc quan sát tại T không dùng được' };
  r.recompute(id); return { callId: id, reason: 'Đã tạo call mô phỏng tại T' };
}

type Probe = { endpoint: string; entity: string; url: string; fields: Row; detail: string };
const first = <T>(a: T[], what: string): T => { if (!a.length) throw new Error(`Kết nối được nhưng ${what} đang rỗng`); return a[0]!; };
const pick = (o: Row, ks: string[]) => Object.fromEntries(ks.map(k => [k, k.split('.').reduce<any>((x, p) => x?.[p], o) ?? null]));

export function probes(sol: Solana): Record<string, () => Promise<Probe>> {
  const meme = (chain: Chain) => async (): Promise<Probe> => {
    const cfg = loadConfig(); for (const [stage, rank] of [RANK[2]!, RANK[1]!, RANK[0]!]) { const rows = await fetchMemeRush(chain, rank, cfg.meme_rush[`protocol_${chain}`]); const r = rows.find(x => x.marketCap != null) ?? rows[0]; if (r) return { endpoint: `POST ${MEME_URL} chainId=${BINANCE_CHAIN[chain]} rankType=${rank}`, entity: r.contractAddress, url: `https://dexscreener.com/${chain}/${r.contractAddress}`, fields: pick(r, ['symbol', 'price', 'marketCap', 'liquidity', 'volume', 'holders', 'holdersTop10Percent', 'progress', 'createTime', 'migrateStatus']), detail: `${rows.length} dòng ở giai đoạn ${stage}, launchpad ${PROTOCOL[r.protocol] ?? r.protocol}` }; }
    throw new Error('Kết nối được nhưng cả ba danh sách đang rỗng');
  };
  const topic = (chain: Chain) => async (): Promise<Probe> => { const rows = await fetchTopics(chain, 10), r = first(rows, 'danh sách chủ đề'), t = r.tokenList?.[0]; return { endpoint: `GET ${TOPIC_URL}?chainId=${BINANCE_CHAIN[chain]}&rankType=10`, entity: t?.contractAddress ?? String(r.topicId), url: r.topicLink ?? '', fields: { ten: r.name?.topicNameEn, ...pick(r, ['type', 'topicNetInflow', 'topicNetInflow1h', 'tokenSize', 'createTime']) }, detail: `${rows.length} chủ đề` }; };
  const chainEvent = (feed: 'create' | 'migrate') => async (): Promise<Probe> => {
    for (const s of ((await sol.rpc('getSignaturesForAddress', [FEEDS[feed], { limit: 25 }])) as Row[]).filter(x => !x.err)) { const tx = await sol.getTx(s.signature); if (!tx) continue; const e = parseLogs(tx.meta?.logMessages ?? []).events.find(x => x.name === feed); if (e) return { endpoint: `RPC getSignaturesForAddress(${FEEDS[feed]}) + getTransaction, chương trình ${e.program}`, entity: feed === 'create' ? e.data.mint : e.data.pool, url: `https://solscan.io/tx/${s.signature}`, fields: { ...e.data, uri: undefined, vi_tri: e.pos }, detail: `Sự kiện ${feed} lúc ${new Date((s.blockTime ?? 0) * 1000).toISOString()}` }; }
    throw new Error('Không thấy sự kiện trong 25 giao dịch gần nhất');
  };
  return {
    'pumpfun-tao-token': chainEvent('create'), 'pumpswap-chuyen-pool': chainEvent('migrate'),
    'solana-websocket': () => new Promise((ok, no) => { const ws = new WebSocket(sol.wsUrl), t = setTimeout(() => { ws.close(); no(new Error('Không có tin trong 25 giây')); }, 25000); ws.onopen = () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'logsSubscribe', params: [{ mentions: [FEEDS.create] }, { commitment: 'confirmed' }] })); ws.onerror = () => { clearTimeout(t); no(new Error('Không kết nối được WebSocket')); }; ws.onmessage = m => { const j = JSON.parse(String(m.data)), v = j.params?.result?.value; if (!v || v.err) return; const e = parseLogs(v.logs).events.find(x => x.name === 'create'); if (!e) return; clearTimeout(t); ws.close(); ok({ endpoint: `WS logsSubscribe mentions=${FEEDS.create}`, entity: e.data.mint, url: `https://solscan.io/tx/${v.signature}`, fields: pick(e.data, ['symbol', 'mint', 'bonding_curve', 'creator', 'timestamp']), detail: `Nhận trực tiếp, trễ ${Math.round((clock() - e.data.timestamp * 1000) / 1000)} giây` }); }; }),
    'raydium-cpmm': async () => { for (const s of ((await sol.rpc('getSignaturesForAddress', [FEEDS.cpmm, { limit: 15 }])) as Row[]).filter(x => !x.err)) { const tx = await sol.getTx(s.signature); if (!tx) continue; const mem = new DB(':memory:'), a = new Solana(new Radar(mem, loadConfig()), new Monitor(mem), new AbortController().signal); if (!a.ingestCpmm(tx, s.signature).length) continue; const p = mem.get('SELECT p.*, t.address token, e.data FROM pools p JOIN tokens t ON t.id=p.token_id JOIN chain_events e ON e.pool_id=p.id')!; return { endpoint: `RPC getSignaturesForAddress(${FEEDS.cpmm}) + getTransaction`, entity: p.address, url: `https://solscan.io/tx/${s.signature}`, fields: { pool: p.address, token: p.token, quote: p.quote, ...JSON.parse(p.data) }, detail: `Pool tạo lúc ${new Date((s.blockTime ?? 0) * 1000).toISOString()}` }; } throw new Error('Không thấy lệnh tạo pool trong 15 giao dịch gần nhất'); },
    'raydium-clmm': async () => { const all = await fetchNewRaydium(), cl = all.find(p => p.dex === 'raydium-clmm') ?? null; if (cl) { const o = (await sol.rpc('getAccountInfo', [cl.pool, { encoding: 'base64', dataSlice: { offset: 0, length: 8 } }])).value?.owner; return { endpoint: `GET ${GECKO_URL}/networks/solana/new_pools + RPC getAccountInfo`, entity: cl.pool, url: `https://solscan.io/account/${cl.pool}`, fields: { ...cl, chu_so_huu: o }, detail: 'Pool mới và chủ sở hữu trên chuỗi' }; }
      // Danh sách mới không có CLMM: xác minh bằng một pool CLMM đã biết qua cùng hai nguồn.
      const j = await fetchJson(`${GECKO_URL}/networks/solana/dexes/raydium-clmm/pools?page=1`, { headers: { accept: 'application/json;version=20230203' } }), p = first(j.data as Row[], 'danh sách CLMM').attributes, o = (await sol.rpc('getAccountInfo', [p.address, { encoding: 'base64', dataSlice: { offset: 0, length: 8 } }])).value?.owner; if (o !== 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK') throw new Error('Chủ sở hữu tài khoản không phải chương trình CLMM'); return { endpoint: `GET ${GECKO_URL}/networks/solana/dexes/raydium-clmm/pools + RPC getAccountInfo`, entity: p.address, url: `https://solscan.io/account/${p.address}`, fields: { ten: p.name, tao_luc: p.pool_created_at, chu_so_huu: o }, detail: `Lúc thử không có pool CLMM mới trong danh sách; đã kiểm tra bằng một pool CLMM đang hoạt động` }; },
    'dexscreener': async () => { const m = first((await fetchMemeRush('solana', 30, [1001])).filter(x => x.liquidity), 'Meme Rush'), p = first(await fetchTokens('solana', [m.contractAddress]), 'DEX Screener'); const all = await fetchPairs('solana', m.contractAddress); return { endpoint: `GET ${DEX_URL}/tokens/v1/solana/{token} và /token-pairs/v1/solana/{token}`, entity: p.pairAddress, url: p.url, fields: pick(p, ['baseToken.symbol', 'dexId', 'priceUsd', 'marketCap', 'fdv', 'liquidity.usd', 'volume.h24', 'pairCreatedAt']), detail: `${all.length} cặp; Meme Rush cùng lúc báo giá ${m.price}` }; },
    'gia-sol': async () => { const p = await solPrice(); return { endpoint: `GET ${DEX_URL}/tokens/v1/solana/So111…112`, entity: 'SOL/USD', url: 'https://dexscreener.com/solana/So11111111111111111111111111111111111111112', fields: { gia: p }, detail: `SOL = ${p} USD` }; },
    'memerush-solana': meme('solana'), 'memerush-bsc': meme('bsc'), 'memerush-base': meme('base'), 'topicrush-solana': topic('solana'), 'topicrush-bsc': topic('bsc'),
    'geckoterminal-nen': async () => { const j = await fetchJson(`${GECKO_URL}/networks/solana/dexes/pumpswap/pools?page=1`, { headers: { accept: 'application/json;version=20230203' } }), p = first(j.data as Row[], 'danh sách pool'), tk = String(p.relationships.base_token.data.id).replace('solana_', ''); await sleep(1500); const ks = await fetchDaily('solana', p.attributes.address, tk); const k = first(ks.slice(-1), 'chuỗi nến'); return { endpoint: `GET ${GECKO_URL}/networks/solana/pools/{pool}/ohlcv/day`, entity: p.attributes.address, url: `https://www.geckoterminal.com/solana/pools/${p.attributes.address}`, fields: { ten: p.attributes.name, ...k, t: new Date(k.t).toISOString() }, detail: `${ks.length} nến đã đóng, sớm nhất ${new Date(ks[0]!.t).toISOString().slice(0, 10)}` }; },
  };
}

export async function smoke(db: DB, only?: string): Promise<Row[]> {
  const sol = new Solana(new Radar(db, loadConfig()), new Monitor(db), new AbortController().signal), all = Object.entries(probes(sol)).filter(([k]) => !only || k.includes(only)); if (!all.length) throw new Error('Không có nguồn tên này');
  // Mỗi dịch vụ một hàng tuần tự; các dịch vụ khác nhau chạy song song.
  const lane = (k: string) => (/gecko|clmm/.test(k) ? 'gecko' : /rush/.test(k) ? 'binance' : /dexscreener|gia-sol/.test(k) ? 'dex' : 'rpc'), lanes = Map.groupBy(all, ([k]) => lane(k));
  const res = await Promise.all([...lanes.values()].map(async l => { const out: Row[] = []; for (const [k, f] of l) { const at = clock(); let r: Row; try { const p = await f(); r = { adapter: k, at, ok: 1, endpoint: p.endpoint, entity: p.entity, url: p.url, fields: JSON.stringify(p.fields), detail: p.detail }; } catch (e) { r = { adapter: k, at, ok: 0, endpoint: '', detail: errText(e) }; } db.insert('smoke', r); out.push(r); } return out; }));
  if (!only || 'telegram'.includes(only)) { if (!process.env.TELEGRAM_BOT_TOKEN) { const r = { adapter: 'telegram', at: clock(), ok: 0, endpoint: '', detail: 'Chưa thử trực tiếp: chưa có TELEGRAM_BOT_TOKEN. Mới qua test với máy chủ giả lập' }; db.insert('smoke', r); res.push([r]); } }
  return res.flat();
}

async function main(): Promise<void> {
  loadEnv();
  const { values: v, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['file', 'db', 'token', 'mang', 'nguon', 'pool', 'don-vi', 'luc', 'chi', 'thu-muc'].map(k => [k, { type: 'string' as const }]).concat([['demo', { type: 'boolean' as const }], ['tu-dong', { type: 'boolean' as const }]] as any)) }) as { values: Row; positionals: string[] };
  const open = () => new DB(v.db ? path.resolve(v.db) : dbPath(v.demo ? 'demo' : 'live')), chain = (v.mang ?? 'solana') as string;
  switch (positionals[0]) {
    case 'seed-demo': { const r = seedDemo(); console.log(`Đã nạp ${r.applied} thao tác mẫu, ${r.calls} call vào ${dbPath('demo')}`); break; }
    case 'replay': {
      const file = path.resolve(need(v.file, 'file')), out = v.db ? path.resolve(v.db) : path.join(path.dirname(dbPath('live')), 'replay.db'); if (out === dbPath('live')) throw new Error('Không phát lại vào cơ sở dữ liệu thật');
      const db = new DB(out), r = new Radar(db, loadConfig(), { kind: 'demo' }), base = Number(db.setting('demo_base') ?? Date.UTC(2026, 0, 1)); db.setSetting('demo_base', String(base)); const x = replay(r, readOps(file), base);
      console.log(`Đã phát lại ${x.applied} thao tác, ${x.duplicates} trùng, vào ${out}`);
      for (const c of db.all('SELECT c.id, t.symbol, c.mcap_usd m, s.x_price xp, s.x_mcap xm, s.peak_x_mcap pm, s.dd_mcap_call_pct d1, s.dd_mcap_peak_pct d2, (SELECT group_concat(metric||\' x\'||CAST(threshold AS INT), \', \') FROM milestones WHERE call_id=c.id AND status=\'confirmed\') ms FROM calls c JOIN tokens t ON t.id=c.token_id JOIN call_state s ON s.call_id=c.id')) console.log(`Call #${c.id} ${c.symbol}: vốn hóa gốc ${fmtUsd(c.m)}, x giá ${fmtX(c.xp)}, x vốn hóa ${fmtX(c.xm)}, đỉnh ${fmtX(c.pm)}, từ call ${Number(c.d1).toFixed(0)}%, từ đỉnh ${Number(c.d2).toFixed(0)}%. Mốc: ${c.ms ?? 'chưa có'}`);
      db.close(); break;
    }
    case 'backfill': {
      const db = open(), r = new Radar(db, loadConfig()), t = token(r, chain, need(v.token, 'token'));
      if (v.nguon === 'chuoi') { const x = await new Solana(r, new Monitor(db), new AbortController().signal).backfillToken(t.id, { onPage: n => console.log(`Đã duyệt ${n} chữ ký`) }); console.log(`Đọc ${x.scanned} giao dịch, thêm ${x.events} sự kiện. Sớm nhất: ${fmtTime(x.earliest)}. ${x.reachedStart ? 'Đã tới giao dịch đầu tiên của token.' : `Chưa tới giao dịch đầu tiên sau ${x.signatures} chữ ký nên không lưu gì. Chạy lại hoặc dùng RPC riêng.`}`); }
      else { const ps = db.all("SELECT * FROM pools WHERE token_id=? AND kind<>'bonding' AND reverted=0", t.id); if (!ps.length) throw new Error('Token chưa có pool DEX để lấy nến'); for (const p of ps) try { const x = await backfillDaily(r, p.id); console.log(`${p.dex} ${p.address}: lưu ${x.saved} nến, bỏ ${x.rejected}. Sớm nhất ${x.earliest ? new Date(x.earliest).toISOString().slice(0, 10) : 'không có'}`); } catch (e) { console.log(`${p.dex} ${p.address}: ${errText(e)}`); } const d = lastClosedDay(clock()); for (let i = 0; i < 7; i++) rankDay(db, r.cfg, d - i * DAY, clock()); }
      db.close(); break;
    }
    case 'nhap-nen': { const db = open(), r = new Radar(db, loadConfig()); if (!isChain(chain)) throw new Error('Mạng không hợp lệ'); const p = db.get('SELECT id FROM pools WHERE chain=? AND addr_key=?', chain, normAddr(chain, need(v.pool, 'pool')).key); if (!p) throw new Error('Pool chưa có trong cơ sở dữ liệu'); const u = need(v['don-vi'], 'don-vi'); if (!['USD', 'token', 'quote'].includes(u)) throw new Error('Đơn vị phải là USD, token hoặc quote'); const x = saveCandles(db, p.id, '1d', u, 'csv', parseCandleCsv(readFileSync(path.resolve(need(v.file, 'file')), 'utf8')), clock()); const d = lastClosedDay(clock()); for (let i = 0; i < 7; i++) rankDay(db, r.cfg, d - i * DAY, clock()); console.log(`Lưu ${x.saved} nến, bỏ ${x.rejected}`); db.close(); break; }
    case 'mo-phong': { const db = open(), cfg = loadConfig(), t = token(new Radar(db, cfg), chain, need(v.token, 'token')), at = Date.parse(need(v.luc, 'luc')); if (Number.isNaN(at)) throw new Error('--luc phải là thời gian ISO có múi giờ'); const x = simulate(db, cfg, t.id, at); console.log(x.reason + (x.callId ? ` (#${x.callId})` : '')); db.close(); break; }
    case 'smoke': { const db = open(), rs = await smoke(db, v.chi); for (const r of rs) console.log(`${r.ok ? 'ĐẠT ' : 'KHÔNG'} ${r.adapter.padEnd(22)} ${r.detail}${r.ok ? `\n      ${r.entity}  ${r.url}` : ''}`); console.log(`\n${rs.filter(r => r.ok).length}/${rs.length} đạt. Kết quả lưu trong trang Nguồn.`); db.close(); process.exitCode = rs.every(r => r.ok || r.adapter === 'telegram') ? 0 : 1; break; }
    case 'backup': { const db = open(), tu = v['tu-dong'] === true; console.log(`Đã sao lưu vào ${await backup(db, v.demo ? 'demo' : 'live', undefined, tu)}`); if (tu) donBan(loadConfig().sao_luu.giu_ban); db.close(); break; }
    case 'toi-uu': { const db = open(), cfg = loadConfig(); setClockOffset(Number(db.setting('clock_offset') ?? 0)); console.log([toiUu(db, cfg, ngayCua(clock(), cfg.hien_thi.mui_gio), clock(), 600).ket_luan, ...(['tuan', 'thang'] as const).map(n => toiUuDai(db, cfg, n, clock()).ket_luan)].join(' ')); db.close(); break; }
    case 'restore': { const d = path.resolve(need(v['thu-muc'], 'thu-muc')); if (!existsSync(path.join(d, 'radar.db'))) throw new Error('Thư mục này không phải bản sao lưu'); const r = restore(d); console.log(`Đã khôi phục.${r.kept ? ` Bản trước đó giữ tại ${r.kept}` : ''}`); break; }
    default: console.log(HELP);
  }
}
if (import.meta.main) main().then(() => setTimeout(() => process.exit(), 50), e => { console.error(errText(e)); process.exit(1); });
