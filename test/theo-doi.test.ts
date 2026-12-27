import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { TMP } from './env.ts';
import { DAY, HOUR, MIN, T0, evm, make, marks, obs, sentMarks, sol, state, token } from './help.ts';
import { outcomes, research, statsTable } from '../src/stats.ts';
import { readOps, replay } from '../src/replay.ts';
import { simulate } from '../src/cli.ts';

test('trùng ticker trên hai mạng là hai token; một mint do hai feed báo có hai bằng chứng và một call', () => {
  const { db, radar } = make(), a = token(radar, 'solana', sol('A')), b = token(radar, 'base', evm(1));
  assert.notEqual(a, b);
  assert.equal(token(radar, 'solana', sol('A'), 'MEO', T0, 'feed-hai'), a);
  obs(radar, a, T0 + MIN, 20000); obs(radar, a, T0 + 2 * MIN, 21000, { source: 'feed-hai' }); obs(radar, a, T0 + 3 * MIN, 22000);
  assert.equal(db.get('SELECT count(*) n FROM tokens')!.n, 2);
  assert.equal(db.get('SELECT count(DISTINCT source) n FROM sightings WHERE token_id=?', a)!.n, 2);
  assert.equal(db.get('SELECT count(*) n FROM calls WHERE token_id=?', a)!.n, 1);
});
test('Solana phân biệt hoa thường, EVM thì không và hiển thị EIP-55', () => {
  const { db, radar } = make(), x = '0x52908400098527886e0f7030069857d2e4169ee7';
  assert.notEqual(token(radar, 'solana', sol('Ab')), token(radar, 'solana', sol('aB')));
  assert.equal(token(radar, 'bsc', x), token(radar, 'bsc', '0x52908400098527886E0F7030069857D2E4169EE7'));
  assert.equal(db.get('SELECT address a FROM tokens WHERE chain=?', 'bsc')!.a, '0x52908400098527886E0F7030069857D2E4169EE7');
});
test('Pump.fun sang PumpSwap rồi thêm pool Raydium: một token, ba pool, baseline giữ nguyên', () => {
  const { db, radar } = make(), t = token(radar, 'solana', sol('P')), P = (address: string, dex: string, kind: 'bonding' | 'amm') => radar.upsertPool({ tokenId: t, address, dex, kind, source: 'x', receivedAt: T0 });
  const curve = P(sol('Curve'), 'pumpfun', 'bonding'); obs(radar, t, T0 + MIN, 20000, { poolId: curve });
  const before = db.get('SELECT * FROM calls')!;
  // Pool Raydium xuất hiện trước khi có bằng chứng chuyển: không được suy ra migration.
  const ray = P(sol('Ray'), 'raydium-cpmm', 'amm'); obs(radar, t, T0 + 2 * MIN, 21000, { poolId: ray, liq: '5000' });
  assert.equal(db.get('SELECT stage s, migrated_at m FROM tokens WHERE id=?', t)!.s, 'moi'); assert.equal(db.get('SELECT migrated_at m FROM tokens WHERE id=?', t)!.m, null);
  radar.upsertToken({ chain: 'solana', address: sol('P'), stage: 'da_chuyen', migratedAt: T0 + 3 * MIN, migratedRef: 'tx:Chuyen#1', source: 'x', receivedAt: T0 + 3 * MIN });
  const swap = P(sol('Swap'), 'pumpswap', 'amm'); obs(radar, t, T0 + 4 * MIN, 60000, { poolId: swap, liq: '30000' });
  assert.equal(db.get('SELECT ref_pool_id r FROM tokens WHERE id=?', t)!.r, swap);
  assert.equal(db.get('SELECT count(*) n FROM tokens')!.n, 1); assert.equal(db.get('SELECT count(*) n FROM pools')!.n, 3);
  assert.deepEqual(db.get('SELECT * FROM calls'), before);
  assert.ok(db.all('SELECT reason FROM pool_ref_log').every(x => x.reason));
  assert.throws(() => db.run('UPDATE calls SET price_usd=1'), /bat bien/);
});
test('20.000 lên 240.000 rồi 1.100.000: x12, x55; gửi x10 rồi x50; khởi động lại và phát lại không nhân đôi', () => {
  const file = path.join(TMP, 'x55.db'); let m = make(undefined, file); const t = token(m.radar, 'solana', sol('X'));
  const steps: [number, number][] = [[1, 20000], [2, 240000], [3, 1100000]];
  obs(m.radar, t, T0 + MIN, 20000); obs(m.radar, t, T0 + 2 * MIN, 240000); assert.equal(Number(state(m.db, 1).x_mcap), 12);
  // Lỗi giữa lúc ghi mốc: cả giao dịch phải lùi lại.
  const q = m.radar.queue; m.radar.queue = () => { throw new Error('mất điện'); }; assert.throws(() => obs(m.radar, t, T0 + 3 * MIN, 1100000)); m.radar.queue = q;
  assert.deepEqual(marks(m.db, 1), [2, 5, 10]); m.db.close();
  m = make(undefined, file); for (const [k, v] of steps) obs(m.radar, t, T0 + k * MIN, v); for (const [k, v] of steps) obs(m.radar, t, T0 + k * MIN, v);
  assert.equal(Number(state(m.db, 1).x_mcap), 55); assert.deepEqual(marks(m.db, 1), [2, 5, 10, 25, 50]); assert.deepEqual(sentMarks(m.db), [10, 50]);
  assert.equal(m.db.get('SELECT count(*) n FROM calls')!.n, 1); obs(m.radar, t, T0 + 4 * MIN, 900000); obs(m.radar, t, T0 + 5 * MIN, 1150000); assert.deepEqual(sentMarks(m.db), [10, 50]); m.db.close();
});
test('4 triệu và 10 triệu ở ngày thứ ba: cửa sổ 7 ngày có x200, x500; cửa sổ 24 giờ giữ nguyên', () => {
  const { db, radar, cfg } = make(), t = token(radar, 'solana', sol('N')); obs(radar, t, T0, 20000); for (let h = 1; h <= 24; h++) obs(radar, t, T0 + h * HOUR, 30000);
  const f = { kind: 'live' }, w = () => db.get("SELECT peak_x_mcap p, samples s FROM call_windows WHERE win='24h'")!, before = w();
  obs(radar, t, T0 + 2.5 * DAY, 4e6); obs(radar, t, T0 + 2.6 * DAY, 1e7);
  assert.deepEqual(w(), before); assert.equal(Number(db.get("SELECT peak_x_mcap p FROM call_windows WHERE win='7d'")!.p), 500);
  assert.deepEqual(marks(db, 1), [2, 5, 10, 25, 50, 100, 200, 500]);
  for (const x of [200, 500]) { assert.equal(outcomes(db, cfg, 'mcap', x, '7d', f, T0 + 8 * DAY)[0]!.outcome, 'dat'); assert.notEqual(outcomes(db, cfg, 'mcap', x, '24h', f, T0 + 8 * DAY)[0]!.outcome, 'dat'); }
});
test('tăng cung làm x giá và x vốn hóa khác nhau, mốc vốn hóa chờ xác minh; chỉ còn FDV thì không báo x vốn hóa', () => {
  const { db, radar } = make(), a = token(radar, 'bsc', evm(5)); obs(radar, a, T0, 50000); obs(radar, a, T0 + MIN, 200000, { price: '0.0000525' });
  assert.equal(Number(state(db, 1).x_price), 1.05); assert.equal(Number(state(db, 1).x_mcap), 4); assert.deepEqual(marks(db, 1), []); assert.deepEqual(marks(db, 1, 'mcap', 'pending'), [2]);
  const b = token(radar, 'bsc', evm(6)); obs(radar, b, T0, 30000); obs(radar, b, T0 + MIN, null, { price: '0.00036', fdv: '360000' });
  assert.equal(Number(state(db, 2).x_price), 12); assert.deepEqual(marks(db, 2), []); assert.deepEqual(marks(db, 2, 'price'), [2, 5, 10]); assert.deepEqual(sentMarks(db), []);
});
test('20.000 lên 100.000 rồi 15.000: đỉnh x5, hiện tại x0,75, giảm 25% từ call và 85% từ đỉnh', () => {
  const { db, radar } = make(), t = token(radar, 'solana', sol('D')); obs(radar, t, T0, 20000); obs(radar, t, T0 + MIN, 100000); obs(radar, t, T0 + 2 * MIN, 15000); const s = state(db, 1);
  assert.deepEqual([s.peak_x_mcap, s.x_mcap, s.dd_mcap_call_pct, s.dd_mcap_peak_pct].map(Number), [5, 0.75, -25, -85]);
  const card = db.get("SELECT body b FROM outbox WHERE grp='sut_giam' ORDER BY id DESC LIMIT 1")!.b; assert.match(card, /giảm 85% so với đỉnh giá sau call/); assert.match(card, /So với call: -25%/);
});
test('feed mất 3 giờ: mốc ghi khoảng thời gian, thống kê tách chưa quan sát với không đạt', () => {
  const { db, radar, cfg } = make(), t = token(radar, 'solana', sol('G')); obs(radar, t, T0, 20000); obs(radar, t, T0 + 10 * MIN, 21000); obs(radar, t, T0 + 190 * MIN, 230000);
  const m = db.get("SELECT * FROM milestones WHERE metric='mcap' AND threshold=10")!; assert.equal(m.gap, 1); assert.equal(m.after_at, T0 + 10 * MIN); assert.equal(m.seen_at, T0 + 190 * MIN);
  assert.match(db.get("SELECT body b FROM outbox WHERE grp='moc_x'")!.b, /gián đoạn/);
  const u = token(radar, 'solana', sol('H')); obs(radar, u, T0, 20000); obs(radar, u, T0 + 5 * MIN, 21000);
  const v = token(radar, 'solana', sol('K')); obs(radar, v, T0, 20000); for (let k = 1; k <= 300; k++) obs(radar, v, T0 + k * 5 * MIN, 15000);
  const by = Object.fromEntries(outcomes(db, cfg, 'mcap', 10, '24h', { kind: 'live' }, T0 + 2 * DAY).map(r => [r.address, r.outcome]));
  assert.deepEqual(by, { [sol('G')]: 'dat', [sol('H')]: 'thieu_du_lieu', [sol('K')]: 'khong_dat' });
  const row = statsTable(db, cfg, 'mcap', { kind: 'live' }, T0 + 2 * DAY).find(r => r.cua_so === '24h' && r.moc === 10)!;
  assert.equal(row.du_tuoi, 3); assert.equal(row.thieu_du_lieu, 1); assert.ok(row.du_do_phu < row.du_tuoi);
  assert.equal(research(db, cfg, 'mcap', 10, 10, '24h', { kind: 'live' }, true, T0 + 2 * DAY).doi_chung.length, 1);
});
test('pool mỏng, thiếu thanh khoản, dữ liệu trễ, giá nhảy bất thường đều giữ mốc ở Chờ xác minh', () => {
  const { db, radar } = make(), t = token(radar, 'solana', sol('M')); obs(radar, t, T0, 20000); obs(radar, t, T0 + MIN, 300000, { liq: '900' });
  assert.deepEqual(marks(db, 1), []); assert.deepEqual(marks(db, 1, 'mcap', 'pending'), [2, 5, 10]); assert.deepEqual(sentMarks(db), []);
  obs(radar, t, T0 + 2 * MIN, 300000, { receivedAt: T0 + 2 * HOUR }); assert.deepEqual(marks(db, 1), []);
  obs(radar, t, T0 + 3 * MIN, 300000); assert.deepEqual(marks(db, 1), [2, 5, 10]); assert.deepEqual(sentMarks(db), [10]);
  obs(radar, t, T0 + 4 * MIN, 9e7); assert.deepEqual(marks(db, 1, 'mcap', 'pending'), [25, 50, 100, 200, 500]); obs(radar, t, T0 + 5 * MIN, 310000); assert.equal(Number(state(db, 1).peak_x_mcap), 15.5);
});
test('mất thanh khoản cần hai mẫu; token vẫn nằm trong tập thống kê', () => {
  const { db, radar, cfg } = make(), t = token(radar, 'solana', sol('R')); obs(radar, t, T0, 20000); obs(radar, t, T0 + MIN, 9000, { liq: '40' });
  assert.equal(db.get("SELECT status s FROM call_flags WHERE kind='mat_thanh_khoan'")!.s, 'pending'); obs(radar, t, T0 + 2 * MIN, 8000, { liq: '30' }); assert.equal(db.get("SELECT status s FROM call_flags WHERE kind='mat_thanh_khoan'")!.s, 'confirmed');
  const r = statsTable(db, cfg, 'mcap', { kind: 'live' }, T0 + 2 * DAY)[0]!; assert.equal(r.du_tuoi, 1); assert.equal(r.mat_thanh_khoan, 1);
});
test('ví dev: chỉ swap mới là đã bán, chuyển ví và số dư giảm có nhãn riêng', () => {
  const { db, radar } = make(), t = token(radar, 'solana', sol('V')); db.update('tokens', t, { creator: sol('Dev') }); obs(radar, t, T0, 20000);
  const e = (tx: string, type: string) => radar.addEvent({ chain: 'solana', tx, pos: '0', type, tokenId: t, wallet: sol('Dev'), eventAt: T0 + MIN, receivedAt: T0 + MIN, source: 'x' });
  e('B1', 'fee_claim'); e('B2', 'transfer'); e('B3', 'dev_balance_drop'); assert.deepEqual(db.all('SELECT kind k FROM call_flags ORDER BY k').map(x => x.k), ['dev_chuyen', 'dev_giam_so_du']);
  e('B4', 'sell'); assert.ok(db.get("SELECT 1 FROM call_flags WHERE kind='dev_ban'")); assert.equal(e('B4', 'sell').fresh, false);
});
test('giao dịch bị đảo: thu hồi quan sát, mốc, bằng chứng tạo token và call dựa vào nó', () => {
  const { db, radar } = make(), t = token(radar, 'solana', sol('Z')); obs(radar, t, T0, 20000);
  const e = radar.addEvent({ chain: 'solana', tx: 'Dao', pos: '1', type: 'buy', tokenId: t, eventAt: T0 + MIN, receivedAt: T0 + MIN, source: 'x' }); obs(radar, t, T0 + MIN, 240000, { eventId: e.id }); assert.deepEqual(marks(db, 1), [2, 5, 10]);
  radar.revertTx('solana', 'Dao', T0 + 5 * MIN); assert.deepEqual(marks(db, 1), []); assert.deepEqual(marks(db, 1, 'mcap', 'revoked'), [2, 5, 10]); assert.equal(Number(state(db, 1).x_mcap), 1); assert.equal(db.get('SELECT first_swap_at a FROM tokens WHERE id=?', t)!.a, null);
  const u = token(radar, 'solana', sol('Y')), g = radar.addEvent({ chain: 'solana', tx: 'Goc', pos: '0', type: 'buy', tokenId: u, eventAt: T0, receivedAt: T0, source: 'x' }); const c = obs(radar, u, T0, 20000, { eventId: g.id }).callId!;
  radar.revertTx('solana', 'Goc', T0 + MIN); assert.match(db.get('SELECT invalid_reason r FROM calls WHERE id=?', c)!.r, /bị đảo/);
});
test('sự kiện đến muộn được tính lại theo đúng thứ tự thời gian', () => {
  const { db, radar } = make(), t = token(radar, 'solana', sol('L')); obs(radar, t, T0, 20000); obs(radar, t, T0 + 3 * MIN, 30000); obs(radar, t, T0 + 2 * MIN, 110000, { receivedAt: T0 + 3 * MIN });
  assert.equal(Number(state(db, 1).x_mcap), 1.5); assert.equal(Number(state(db, 1).peak_x_mcap), 5.5); assert.deepEqual(marks(db, 1), [2, 5]);
});
test('cổng tạo call: lệch giá giữa hai nguồn và bonding curve đã hết hiệu lực không tạo call', () => {
  const { db, radar } = make(), t = token(radar, 'bsc', evm(9)); obs(radar, t, T0, 20000, { source: 'memerush', hold: true }); assert.equal(obs(radar, t, T0 + 1000, 60000).callId, null); assert.ok(obs(radar, t, T0 + 2000, 21000).callId);
  const u = token(radar, 'solana', sol('Q')); radar.upsertToken({ chain: 'solana', address: sol('Q'), stage: 'da_chuyen', source: 'a', receivedAt: T0 }); const p = radar.upsertPool({ tokenId: u, address: sol('QC'), dex: 'pumpfun', kind: 'bonding', source: 'a', receivedAt: T0 }); assert.equal(obs(radar, u, T0, 20000, { poolId: p }).callId, null); assert.equal(db.get('SELECT count(*) n FROM calls')!.n, 1);
});
test('mô phỏng tại T chỉ dùng dữ liệu nhận được trước T và cần đủ trường', () => {
  const { db, radar, cfg } = make(c => { c.phat_hien.holder_toi_thieu = 500; }), t = token(radar, 'solana', sol('S')); obs(radar, t, T0 + MIN, 20000); obs(radar, t, T0 + 10 * MIN, 240000);
  assert.equal(simulate(db, cfg, t, T0 + 30 * MIN).callId, null); assert.equal(simulate(db, cfg, t, T0 + 2 * MIN).callId, null); cfg.phat_hien.holder_toi_thieu = 100;
  const x = simulate(db, cfg, t, T0 + 2 * MIN); assert.ok(x.callId); const c = db.get('SELECT * FROM calls WHERE id=?', x.callId)!; assert.equal(c.kind, 'simulated'); assert.equal(c.called_at, T0 + MIN); assert.deepEqual(marks(db, x.callId!), [2, 5, 10]); assert.equal(db.get("SELECT count(*) n FROM outbox WHERE call_id=? AND status='pending'", x.callId)!.n, 0);
});
test('mô phỏng tại T dùng pool tham chiếu tại T, không dùng mẫu mới hơn của pool khác', () => {
  const { db, radar, cfg } = make(), t = token(radar, 'solana', sol('V'));
  const [a, b] = ['VA', 'VB'].map(x => radar.upsertPool({ tokenId: t, address: sol(x), dex: 'pumpswap', kind: 'amm', source: 'a', receivedAt: T0 })) as [number, number];
  obs(radar, t, T0, 20000, { poolId: a }); obs(radar, t, T0 + 1000, 90000, { poolId: b });
  db.run('DELETE FROM pool_ref_log'); db.insert('pool_ref_log', { token_id: t, from_pool: null, to_pool: a, at: T0, reason: 'x' }); db.insert('pool_ref_log', { token_id: t, from_pool: a, to_pool: b, at: T0 + MIN, reason: 'y' }); db.update('tokens', t, { ref_pool_id: b, stage: 'da_chuyen' });
  const x = simulate(db, cfg, t, T0 + 2000); assert.ok(x.callId, x.reason); assert.equal(db.get('SELECT pool_id p FROM calls WHERE id=?', x.callId)!.p, a);
  assert.match(simulate(db, cfg, t, T0 + 2000).reason, /đang mở/);
});
test('phát lại tệp mẫu hai lần cho cùng kết quả: tạo token, call, đổi pool, x10, x50, sụt giảm', () => {
  const { db, radar } = make(), ops = readOps(new URL('../fixtures/luong-dau-tien.jsonl', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1').replaceAll('%20', ' '));
  const dump = () => JSON.stringify([db.all('SELECT * FROM calls'), db.all('SELECT * FROM call_state'), db.all('SELECT * FROM milestones'), db.all('SELECT dedupe, body FROM outbox')]); replay(radar, ops, T0); const a = dump(); assert.ok(replay(radar, ops, T0).duplicates > 0); assert.equal(dump(), a);
  assert.deepEqual(marks(db, 1), [2, 5, 10, 25, 50]); assert.equal(Number(state(db, 1).x_mcap), 0.75); assert.equal(db.get('SELECT dex d FROM pools p JOIN tokens t ON t.ref_pool_id=p.id')!.d, 'pumpswap');
});
