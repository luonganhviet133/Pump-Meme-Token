import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { T0, evm, make, sol } from './help.ts';
import { HttpError, Limiter, Monitor, fetchJson, retryAfter } from '../src/adapters/http.ts';
import { ingestMemeRush, pollMemeRush, pollTopics } from '../src/adapters/binance.ts';
import { credibleLiquidity, ingestPair } from '../src/adapters/dex.ts';
import { FEEDS, Solana } from '../src/adapters/solana.ts';
import { cpmmInit, decodeEvent, parseLogs, txInstructions } from '../src/adapters/decode.ts';
import { clock, clockOffset, noteServerDate, redact, setClockOffset } from '../src/util.ts';
import { prune } from '../src/collector.ts';
import type { Row } from '../src/db.ts';

const fx = (n: string): Row => JSON.parse(readFileSync(new URL(`../fixtures/giao-dich/${n}.json`, import.meta.url), 'utf8'));
async function server(h: (req: IncomingMessage, res: ServerResponse, body: string) => void) { const s = createServer((q, r) => { let b = ''; q.on('data', d => (b += d)); q.on('end', () => h(q, r, b)); }); await new Promise<void>(ok => s.listen(0, '127.0.0.1', ok)); return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, close: () => { s.closeAllConnections(); s.close(); } }; }

test('429: chờ đúng Retry-After rồi thử lại; hết hạn khóa thì báo ngay, không lặp', async () => {
  let n = 0; const s = await server((q, r) => { n++; if (q.url === '/key') { r.writeHead(401).end('expired'); return; } if (n === 1) r.writeHead(429, { 'retry-after': '1' }).end(); else r.end('{"ok":1}'); });
  const l = new Limiter(0), t = Date.now(); assert.deepEqual(await fetchJson(s.url, { limiter: l }), { ok: 1 }); assert.ok(Date.now() - t >= 950); n = 0;
  await assert.rejects(fetchJson(`${s.url}/key`), (e: HttpError) => e.status === 401 && /khóa hết hạn/.test(e.message)); assert.equal(n, 1); s.close();
  assert.equal(retryAfter('7'), 7000); assert.equal(retryAfter('Mon, 01 Jun 2026 00:00:10 GMT', T0), 10000); assert.equal(retryAfter(null), null);
});
test('phân biệt không có kết quả, nguồn lỗi, chờ hạn mức và không hỗ trợ trên mạng này', async () => {
  const { db, radar } = make(c => { c.nguon.topicrush = false; }), m = new Monitor(db), st = (s: string) => db.get('SELECT * FROM source_status WHERE source=?', s)!;
  m.ok('a', 0); m.fail('b', new Error('hỏng')); m.fail('c', new HttpError(429, 'HTTP 429', 90000)); await pollTopics(radar, m, new AbortController().signal);
  assert.deepEqual(['a', 'b', 'c', 'topicrush:base', 'topicrush:solana'].map(x => st(x).state), ['rong', 'loi', 'cho', 'khong_ho_tro', 'tat']); assert.ok(st('c').retry_at - clock() > 80000);
});
test('nguồn quay lại sau khi gián đoạn thì ghi khoảng thiếu và lý do', () => {
  const { db } = make(), m = new Monitor(db); m.ok('a', 3); db.run('UPDATE source_status SET last_ok_at=last_ok_at-10800000'); m.fail('a', new Error('mất mạng')); m.ok('a', 3, { expectMs: 60000 });
  const g = db.get('SELECT * FROM source_gaps')!; assert.ok(g.to_at - g.from_at >= 10800000); assert.match(g.reason, /mất mạng/); assert.equal(db.get('SELECT failures f FROM source_status')!.f, 0);
});
test('một nguồn lỗi không chặn nguồn khác; Meme Rush lưu null kèm lý do', async t => {
  const { db, radar } = make(), m = new Monitor(db), row = { chainId: 'CT_501', contractAddress: sol('B'), symbol: '<img src=x>', name: 'n', price: '0.00001', marketCap: null, liquidity: '9000', holders: 5, protocol: 1001, createTime: T0, volume: '' };
  t.mock.method(globalThis, 'fetch', async (_u: string, o: { body: string }) => { const b = JSON.parse(o.body); return b.chainId === '56' ? new Response('x', { status: 403 }) : Response.json({ code: '000000', data: b.chainId === 'CT_501' ? [row, { ...row, contractAddress: 'hỏng' }] : [] }); });
  t.mock.method(globalThis, 'setTimeout', ((f: () => void) => { queueMicrotask(f); return 0; }) as never);
  await pollMemeRush(radar, m, new AbortController().signal, async () => {});
  assert.equal(db.get("SELECT state s FROM source_status WHERE source='memerush:bsc:moi'")!.s, 'loi'); assert.equal(db.get("SELECT state s FROM source_status WHERE source='memerush:base:moi'")!.s, 'rong'); assert.equal(db.get("SELECT state s FROM source_status WHERE source='memerush:solana:moi'")!.s, 'ok');
  const o = db.get('SELECT * FROM observations')!; assert.equal(o.mcap_usd, null); assert.equal(o.volume_usd, null); assert.match(JSON.parse(o.missing).fdv_usd, /FDV/); assert.ok(db.get("SELECT 1 FROM source_gaps WHERE reason LIKE '%Bỏ một bản ghi%'"));
});
test('Meme Rush không gộp hai mạng; nhãn ví dev từ nguồn không thành "đã bán"', () => {
  const { db, radar } = make(), r = { chainId: '56', contractAddress: evm(7), symbol: 'A', price: '1', marketCap: '1', liquidity: '1', devSellPercent: 40, protocol: 2001 }; ingestMemeRush(radar, 'bsc', 'moi', [r, { ...r, chainId: '8453' }], T0);
  assert.equal(db.get('SELECT count(*) n FROM tokens')!.n, 1); assert.equal(db.get('SELECT dev_state d FROM observations')!.d, 'nguồn báo ví dev đã giảm 40.0%');
});
test('DEX Screener: bỏ cặp sai mạng hoặc token chỉ là quote; thanh khoản một phía bị cắt; thiếu vốn hóa không thay bằng FDV', () => {
  const { db, radar } = make(), id = radar.upsertToken({ chain: 'base', address: evm(3), source: 'a', receivedAt: T0 }), p = { chainId: 'base', dexId: 'uniswap', labels: ['v4'], pairAddress: '0x' + 'ab'.repeat(32), baseToken: { address: evm(3), symbol: 'Q' }, quoteToken: { symbol: 'WETH' }, priceUsd: '0.001', priceNative: '0.0000005', fdv: 1e6, liquidity: { usd: 900000, quote: 1.5 }, volume: { h24: 5 } };
  assert.equal(ingestPair(radar, 'base', id, { ...p, chainId: 'bsc' }, T0), null); assert.equal(ingestPair(radar, 'base', id, { ...p, baseToken: { address: evm(4) } }, T0), null); assert.equal(Number(credibleLiquidity(p)), 6000);
  ingestPair(radar, 'base', id, p, T0); const o = db.get('SELECT * FROM observations')!; assert.equal(o.mcap_usd, null); assert.equal(o.fdv_usd, '1000000'); assert.match(JSON.parse(o.missing).mcap_usd, /không thay bằng FDV/); assert.equal(db.get('SELECT dex d FROM pools')!.d, 'uniswap-v4');
});

const rig = (rpc: (m: string, p: any[]) => unknown = () => null) => { const x = make(), s = new Solana(x.radar, new Monitor(x.db), new AbortController().signal, () => {}, { gapMs: 0 }); s.rpc = async (m, p) => rpc(m, p); x.db.setSetting('sol_usd', `60@${clock()}`); return { ...x, s }; };
test('giao dịch Pump.fun thật: tạo token, swap đầu và giá đúng; phát lại không thêm bản ghi', () => {
  const { db, s } = rig(), t = fx('pump-create'), tx = { sig: t.transaction.signatures[0], slot: t.slot, logs: t.meta.logMessages, source: 'pumpfun' }, sold = clock; void sold;
  db.setSetting('sol_usd', `60@${t.blockTime * 1000}`); s.ingest(tx); const k = db.get('SELECT * FROM tokens')!, n = db.get('SELECT count(*) n FROM chain_events')!.n;
  assert.equal(k.address, '61XLGFrT9nAHnNJK2T3mqX4jjjnBz26DEHvHvsAEncFH'); assert.match(k.created_ref, /^tx:451uC3.*#log\d+$/); assert.equal(k.created_at, t.blockTime * 1000); assert.equal(db.get("SELECT verified v FROM pools WHERE kind='bonding'")!.v, 1);
  const e = parseLogs(t.meta.logMessages).events.find(x => x.name === 'trade'); if (e) { assert.ok(k.first_swap_at); const o = db.get('SELECT * FROM observations')!, d = e.data; assert.ok(Math.abs(Number(o.price_usd) - (Number(d.virtual_sol_reserves) / 1e9 / (Number(d.virtual_token_reserves) / 1e6)) * 60) < 1e-12); assert.equal(o.mcap_usd, null); assert.ok(Number(o.fdv_usd) > 0); }
  s.ingest(tx); assert.equal(db.get('SELECT count(*) n FROM chain_events')!.n, n); assert.equal(db.get('SELECT count(*) n FROM tokens')!.n, 1);
});
test('giao dịch chuyển PumpSwap thật: pool đã xác minh gắn đúng token, kèm chữ ký và vị trí', () => {
  const { db, s } = rig(), t = fx('pump-migrate'); s.ingest({ sig: t.transaction.signatures[0], slot: t.slot, logs: t.meta.logMessages, source: 'pumpfun' });
  const p = db.get("SELECT p.*, k.stage, k.migrated_ref FROM pools p JOIN tokens k ON k.id=p.token_id WHERE p.dex='pumpswap'")!; assert.equal(p.address, '9RaPc73nvPMvPhYdruBSqVcUDucCwCuAEvVMKfbbr4Hg'); assert.equal(p.verified, 1); assert.equal(p.stage, 'da_chuyen'); assert.equal(p.migrated_ref, p.evidence);
});
test('pool PumpSwap đặt SOL ở phía base vẫn cho giá và chiều mua bán đúng; chưa biết phía nào thì không tính', async () => {
  // Giao dịch thật của một pool có base là SOL: giá token đúng khoảng 0,00004 USD, đọc ngược sẽ ra khoảng 88 USD.
  const t = fx('pumpswap-sol-phia-base'), logs = t.meta.logMessages as string[], e = parseLogs(logs).events.find(x => x.name === 'amm_buy')!; const run = (side: 'base' | 'quote' | null) => {
    const { db, radar, s } = rig(); db.setSetting('sol_usd', `60@${t.blockTime * 1000}`); const id = radar.upsertToken({ chain: 'solana', address: sol('M'), decimals: 6, source: 'a', receivedAt: T0 }); radar.upsertPool({ tokenId: id, address: e.data.pool, dex: 'pumpswap', kind: 'amm', quote: 'SOL', source: 'a', receivedAt: T0, tokenSide: side });
    s.ingest({ sig: 'X', slot: 1, logs, source: 'pumpfun' }); return { ev: db.get('SELECT * FROM chain_events'), o: db.get('SELECT * FROM observations') }; };
  const b = run('quote'); assert.equal(b.ev!.type, 'sell'); const p = Number(b.o!.price_usd); assert.ok(p > 0.00002 && p < 0.00008, String(p)); assert.ok(Number(b.ev!.usd) < 100); assert.equal(run('base').ev!.type, 'buy'); assert.equal(run(null).ev, undefined);
});
test('sự kiện giả từ chương trình khác bị bỏ qua; bản ghi ngắn vẫn đọc được phần đầu', () => {
  const l = fx('pump-create').meta.logMessages as string[], data = l.find(x => x.startsWith('Program data: '))!; assert.equal(parseLogs(['Program Gia11111111111111111111111111111111111111 invoke [1]', data]).events.length, 0);
  const P = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', full = parseLogs(l).events[0]!; assert.equal(full.program, P); const raw = Buffer.from(l.filter(x => x.startsWith('Program data: ')).map(x => x.slice(14)).find(x => decodeEvent(P, Buffer.from(x, 'base64')))!, 'base64'); const cut = decodeEvent(P, raw.subarray(0, 60))!; assert.ok(cut && Object.keys(cut.data).length < Object.keys(full.data).length);
});
test('giao dịch tạo pool Raydium CPMM thật: đúng pool và token cơ sở; sai chương trình thì từ chối', () => {
  const { db, s } = rig(), t = fx('raydium-cpmm'); assert.equal(s.ingestCpmm(t, t.transaction.signatures[0]).length, 1); const p = db.get('SELECT p.*, k.address token, k.migrated_at m, k.stage FROM pools p JOIN tokens k ON k.id=p.token_id')!;
  assert.equal(p.dex, 'raydium-cpmm'); assert.equal(p.verified, 1); assert.notEqual(p.token, 'So11111111111111111111111111111111111111112'); assert.equal(p.m, null); assert.equal(p.stage, null);
  assert.equal(cpmmInit({ program: 'khac', accounts: Array(20).fill('x'), data: Buffer.from([175, 175, 109, 31, 13, 152, 155, 237]) }), null); assert.ok(txInstructions(t).length);
});
test('kết nối lại: đọc từ checkpoint, bù phần lỡ, vượt trần thì ghi rõ còn thiếu', async () => {
  const t = fx('pump-create'), sig = t.transaction.signatures[0], now = Math.floor(clock() / 1000); let until: string | undefined;
  const { db, s } = rig((m, p) => { if (m === 'getSignaturesForAddress') { until = p[1].until; return Array.from({ length: 6 }, (_, i) => ({ signature: i ? `${sig}${i}` : sig, slot: 9 - i, blockTime: now - i, err: null })); } return { ...t, slot: 1 }; });
  db.setCheckpoint('pumpfun:create', { sig: 'cu', at: clock() - 3600000 }, 1); await s.catchUp('create', 3); assert.equal(until, 'cu'); assert.equal(db.checkpoint<Row>('pumpfun:create')!.sig, sig);
  const g = db.get("SELECT * FROM source_gaps WHERE source='pumpfun:create'")!; assert.match(g.filled, /còn thiếu/); assert.equal(db.get('SELECT count(*) n FROM tokens')!.n, 1); void FEEDS;
});
test('thông báo có chữ ký rỗng không tạo sự kiện và không ghi đè mốc nối lại', () => {
  const { db, s } = rig(), t = fx('pump-create'), x = s as unknown as { want: Map<string, string>; onLog(a: string, r: Row): void }; x.want.set(FEEDS.create, 'create');
  const say = (signature: string) => x.onLog(FEEDS.create, { context: { slot: t.slot }, value: { signature, err: null, logs: t.meta.logMessages } }), n = () => db.get('SELECT count(*) n FROM chain_events')!.n;
  say('1'.repeat(64)); assert.equal(n(), 0); assert.equal(db.checkpoint('pumpfun:create') ?? null, null); say(t.transaction.signatures[0]); assert.ok(n() > 0);
});
test('mức xác nhận: chốt giao dịch finalized, chỉ thu hồi khi vắng mặt nhiều lần và RPC không còn trả giao dịch', async () => {
  let status: unknown = { confirmationStatus: 'confirmed', err: null }; const { db, radar, s } = rig(m => (m === 'getSignatureStatuses' ? { value: [status] } : null)), old = clock() - 600000, id = radar.upsertToken({ chain: 'solana', address: sol('F'), source: 'a', receivedAt: old });
  radar.addEvent({ chain: 'solana', tx: 'S1', pos: '0', type: 'buy', tokenId: id, eventAt: old, receivedAt: old, source: 'a' }); const c = () => db.get('SELECT commitment c FROM chain_events')!.c; await s.finality(); assert.equal(c(), 'confirmed'); status = null; await s.finality(); await s.finality(); assert.equal(c(), 'confirmed'); await s.finality(); assert.equal(c(), 'reverted');
});
test('số dư dev giảm: giao dịch chỉ chuyển token được gọi là chuyển ví, không rõ thì giữ nhãn chưa rõ', async () => {
  let amount = '100', txs: Row[] = []; const D = sol('Dev'), M = sol('Mint'), bal = (o: string, a: string) => ({ mint: M, owner: o, uiTokenAmount: { amount: a } });
  const { db, radar, s } = rig((m) => (m === 'getTokenAccountsByOwner' ? { value: [{ pubkey: 'ATA', account: { data: { parsed: { info: { tokenAmount: { amount } } } } } }] } : m === 'getSignaturesForAddress' ? txs.map(x => ({ signature: x.sig, err: null, blockTime: Math.floor(clock() / 1000) + 1 })) : txs[0]));
  const id = radar.upsertToken({ chain: 'solana', address: M, creator: D, createdAt: clock(), source: 'a', receivedAt: clock() }); radar.addObservation({ tokenId: id, source: 'dex', observedAt: clock(), receivedAt: clock(), price: '0.00002', mcap: '20000', liq: '20000', holders: 90 }); await s.devBalances();
  amount = '60'; txs = [{ sig: 'TX1', slot: 1, blockTime: Math.floor(clock() / 1000), transaction: { message: { accountKeys: ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'], instructions: [{ programIdIndex: 0, accounts: [], data: '' }] } }, meta: { logMessages: [], preTokenBalances: [bal(D, '100')], postTokenBalances: [bal(D, '60'), bal(sol('Khac'), '40')] } }]; await s.devBalances(); assert.ok(db.get("SELECT 1 FROM chain_events WHERE type='transfer'"));
  amount = '10'; txs = []; await s.devBalances(); assert.equal(db.get("SELECT commitment c FROM chain_events WHERE type='dev_balance_drop'")!.c, 'observed'); assert.equal(db.get("SELECT count(*) n FROM chain_events WHERE type='sell'")!.n, 0);
});
test('đồng hồ máy lệch được bù bằng giờ của nguồn', () => { const n = Date.now(); for (let i = 0; i < 15; i++) noteServerDate(new Date(n - 82000).toUTCString(), n, n); assert.ok(Math.abs(clockOffset() + 82000) < 1500); setClockOffset(0); });
test('dọn dẹp chỉ xóa dữ liệu thô của token không có call và không theo dõi', () => {
  const { db, radar } = make(), a = radar.upsertToken({ chain: 'solana', address: sol('C1'), createdAt: T0, source: 'x', receivedAt: T0 }), b = radar.upsertToken({ chain: 'solana', address: sol('C2'), createdAt: T0, source: 'x', receivedAt: T0 });
  radar.addObservation({ tokenId: a, source: 'x', observedAt: T0, receivedAt: T0, price: '0.00002', mcap: '20000', liq: '20000', holders: 90 }); radar.addObservation({ tokenId: b, source: 'x', observedAt: T0, receivedAt: T0, price: '1' }); prune(db, T0 + 8 * 86400000); assert.deepEqual(db.all('SELECT token_id t FROM observations').map(x => x.t), [a]); assert.equal(db.get('SELECT count(*) n FROM tokens')!.n, 2);
});
test('bí mật bị che trong log', () => { process.env.SOLANA_RPC_URL = 'https://rpc.example/?api-key=abcdef123456'; const s = redact('lỗi https://rpc.example/?api-key=abcdef123456 bot123456:AAAAAAAAAAAAAAAAAAAAAAAAAA'); delete process.env.SOLANA_RPC_URL; assert.doesNotMatch(s, /abcdef|AAAAAA/); });
