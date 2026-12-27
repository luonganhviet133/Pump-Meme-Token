import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { HOUR, MIN, T0, make, obs, sol, token } from './help.ts';
import { TMP } from './env.ts';
import { Telegram } from '../src/telegram.ts';
import { loadConfig } from '../src/config.ts';
import type { Row } from '../src/db.ts';

async function bot(reply: (m: string, b: Row) => { status?: number; j?: Row; hang?: boolean }) {
  const got: { m: string; b: Row }[] = [], s = createServer((q, r) => { let t = ''; q.on('data', d => (t += d)); q.on('end', () => { const m = q.url!.split('/').at(-1)!, b = JSON.parse(t); got.push({ m, b }); const x = reply(m, b); if (x.hang) return; r.writeHead(x.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(x.j)); }); });
  await new Promise<void>(ok => s.listen(0, '127.0.0.1', ok)); return { got, base: `http://127.0.0.1:${(s.address() as { port: number }).port}`, close: () => { s.closeAllConnections(); s.close(); } };
}
const drain = async (t: Telegram, now: number) => { while (await t.sendNext(now)); };

test('thẻ đầu có đủ thông tin và hai thời điểm; mốc trả lời thẻ đầu; khởi động lại không gửi lại', async () => {
  let id = 100; const b = await bot(() => ({ j: { ok: true, result: { message_id: ++id } } })), { db, cfg, radar } = make(), t = token(radar, 'solana', sol('T'), '<b>X</b>&'), now = T0 + 2 * HOUR;
  obs(radar, t, T0 + MIN, 20000); obs(radar, t, T0 + 2 * MIN, 240000); const tg = new Telegram(db, () => cfg, { token: 'x', chat: '5', base: b.base }); await drain(tg, now);
  assert.equal(b.got.length, 3); const [card, m] = b.got as unknown as [Row, Row]; for (const x of ['Call lúc', 'Gửi lúc', sol('T'), 'Vốn hóa', 'Thanh khoản', 'Lý do', 'solscan.io']) assert.ok(card.b.text.includes(x), x); assert.ok(!card.b.text.includes('<b>X</b>')); assert.match(card.b.text, /&#60;b&#62;X/); assert.equal(m.b.reply_parameters.message_id, 101);
  const c = db.get('SELECT * FROM calls')!; assert.equal(c.tg_message_id, 101); assert.equal(c.tg_sent_at, now); assert.equal(c.called_at, T0 + MIN); await drain(new Telegram(db, () => cfg, { token: 'x', chat: '5', base: b.base }), now); assert.equal(b.got.length, 3); b.close();
});
test('timeout thành không xác định và không tự gửi lại; 429 chờ retry_after; lỗi 400 dừng', async () => {
  let mode = 'hang'; const b = await bot(() => (mode === 'hang' ? { hang: true } : mode === '429' ? { status: 429, j: { ok: false, parameters: { retry_after: 9 } } } : mode === '400' ? { status: 400, j: { ok: false, description: 'chat not found' } } : { j: { ok: true, result: { message_id: 1 } } }));
  const { db, cfg, radar } = make(), tg = new Telegram(db, () => cfg, { token: 'x', chat: '5', base: b.base, timeoutMs: 150 }), st = (k: string) => db.get('SELECT status s FROM outbox WHERE dedupe=?', k)!.s, put = (k: string) => radar.queue(k, 'call_moi', null, 'x', T0);
  put('a'); await tg.sendNext(T0); assert.equal(st('a'), 'unknown'); assert.equal(await tg.sendNext(T0 + HOUR), false);
  mode = '429'; put('b'); await tg.sendNext(T0 + HOUR); assert.equal(st('b'), 'pending'); assert.equal(await tg.sendNext(T0 + HOUR + 5000), false); mode = 'ok'; await tg.sendNext(T0 + HOUR + 10000); assert.equal(st('b'), 'sent');
  mode = '400'; put('c'); await tg.sendNext(T0 + 2 * HOUR); assert.equal(st('c'), 'error'); put('d'); db.run("UPDATE outbox SET status='sending' WHERE dedupe='d'"); assert.equal(tg.recover(), 1); assert.equal(st('d'), 'unknown'); b.close();
});
test('Telegram tắt: call và mốc vẫn lưu, bật lại không bung tin cũ; giới hạn tin mỗi phút', async () => {
  const { db, cfg, radar } = make(c => { c.canh_bao.toi_da_moi_phut = 2; }); radar.telegramOn = false; const t = token(radar, 'solana', sol('oo')); obs(radar, t, T0, 20000); obs(radar, t, T0 + MIN, 240000); assert.equal(db.get("SELECT count(*) n FROM outbox WHERE status<>'off'")!.n, 0); assert.ok(db.get('SELECT 1 FROM milestones'));
  const b = await bot(() => ({ j: { ok: true, result: { message_id: 1 } } })), tg = new Telegram(db, () => cfg, { token: 'x', chat: '5', base: b.base }); await drain(tg, T0 + HOUR); assert.equal(b.got.length, 0); radar.telegramOn = true; for (const k of ['1', '2', '3']) radar.queue(k, 'call_moi', null, 'x', T0); await drain(tg, T0 + HOUR); assert.equal(b.got.length, 2); b.close();
});
test('chế độ ít tin chỉ giữ x10 trở lên và tin quan trọng', () => {
  const { db, radar } = make(c => { c.canh_bao.che_do_it_tin = true; }), t = token(radar, 'solana', sol('ii')); obs(radar, t, T0, 20000); obs(radar, t, T0 + MIN, 100000); obs(radar, t, T0 + 2 * MIN, 240000); assert.deepEqual(db.all("SELECT dedupe d FROM outbox WHERE status='pending' ORDER BY id").map(x => x.d), ['ms:1:price:10', 'ms:1:mcap:10']);
});
test('lệnh chỉ nhận từ chat được phép; bật tắt nhóm ghi vào tệp cấu hình', async () => {
  const up = (id: number, chat: number, text: string) => ({ update_id: id, message: { chat: { id: chat }, text } }), b = await bot(m => ({ j: m === 'getUpdates' ? { ok: true, result: [up(1, 999, '/tat call'), up(2, 5, '/bat cavoi'), up(3, 5, '/trangthai'), up(4, 5, '/theodoi'), up(5, 5, '/xephang'), up(6, 5, '/giup')] } : { ok: true, result: { message_id: 1 } } }));
  const { db } = make(), file = `${TMP}/tg.jsonc`; loadConfig(file); const tg = new Telegram(db, () => loadConfig(file), { token: 'x', chat: '5', base: b.base, configFile: file }); assert.equal(await tg.poll(new AbortController().signal, 0), 5);
  const c = loadConfig(file).canh_bao; assert.equal(c.ca_voi, true); assert.equal(c.call_moi, true); assert.ok(b.got.filter(x => x.m === 'sendMessage').every(x => x.b.chat_id === '5')); assert.equal(db.checkpoint('telegram'), 7); b.close();
});
