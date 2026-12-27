import { TMP } from './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DB, dbPath, type Row } from '../src/db.ts';
import { DEFAULTS, loadConfig, saveConfig, validate } from '../src/config.ts';
import { backup, cacBan, donBan } from '../src/backup.ts';
import { startWeb } from '../src/web.ts';
import { BO, LOI_TAT, boCauHinh, lamViec, luuEnv, patched, rpc, type Chay } from '../src/setup.ts';

const ENV = process.env.RADAR_ENV!, TOKEN = '123456789:' + 'A'.repeat(35), db = new DB(dbPath('live')), win = process.platform === 'win32';

test('mỗi bộ cấu hình hợp lệ, đúng một bộ được gợi ý, chỉ đổi khóa đã nêu; quay lại được', async () => {
  assert.equal(BO.filter(b => b.goi_y).length, 1); for (const b of BO) assert.deepEqual(validate(patched(DEFAULTS, b.doi)).errors, []);
  const mine = structuredClone(DEFAULTS); mine.vi.ca_voi_usd = 777; mine.phat_hien.holder_toi_thieu = 61; saveConfig(mine);
  assert.equal((await lamViec(db, { viec: 'cau_hinh' })).ok, true); let c = loadConfig(); assert.equal(c.phat_hien.holder_toi_thieu, 150); assert.equal(c.vi.ca_voi_usd, 777);
  await lamViec(db, { viec: 'cau_hinh' }); saveConfig(patched(loadConfig(), { 'vi.ca_voi_usd': 888 })); await lamViec(db, { viec: 'hoan_tac' }); c = loadConfig(); assert.equal(c.phat_hien.holder_toi_thieu, 61); assert.equal(c.vi.ca_voi_usd, 888); assert.equal(boCauHinh(db, c).some(b => b.dang_dung), false);
  await assert.rejects(lamViec(db, { viec: 'cau_hinh', bo: 'la' })); await assert.rejects(lamViec(db, { viec: 'xoa_het' }));
});
test('.env: giữ chú thích và khóa khác, chặn xuống dòng và khóa lạ', () => {
  writeFileSync(ENV, '# ghi chú\nRADAR_PORT=9\nTELEGRAM_CHAT_ID=\n'); luuEnv({ TELEGRAM_CHAT_ID: '12345' }); assert.equal(readFileSync(ENV, 'utf8'), '# ghi chú\nRADAR_PORT=9\nTELEGRAM_CHAT_ID=12345\n');
  assert.throws(() => luuEnv({ TELEGRAM_CHAT_ID: '1234\nRADAR_PORT=1' })); assert.throws(() => luuEnv({ PATH: 'x' })); luuEnv({ TELEGRAM_CHAT_ID: '' }); assert.equal(process.env.TELEGRAM_CHAT_ID, undefined); assert.match(readFileSync(ENV, 'utf8'), /RADAR_PORT=9\nTELEGRAM_CHAT_ID=\n/);
});
test('Telegram: kiểm token, tìm người nhắn, gửi tin thử rồi mới lưu; lỗi không lộ token', async () => {
  const got: string[] = []; let ups: Row[] = [];
  const s = createServer((q, r) => { let b = ''; q.on('data', d => (b += d)); q.on('end', () => { const m = q.url!.split('/').pop()!; got.push(m); const bad = !q.url!.includes(TOKEN), chan = m === 'sendMessage' && JSON.parse(b).chat_id === '999'; r.end(JSON.stringify(bad ? { ok: false, error_code: 401, description: 'Unauthorized' } : chan ? { ok: false, error_code: 400, description: `chat not found ${TOKEN}` } : { ok: true, result: m === 'getMe' ? { username: 'thu_bot' } : m === 'getUpdates' ? ups : {} })); }); });
  await new Promise<void>(ok => s.listen(0, '127.0.0.1', ok)); const o = { tgBase: `http://127.0.0.1:${(s.address() as { port: number }).port}`, nap: () => true };
  try {
    luuEnv({ TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' }); assert.deepEqual((await lamViec(db, { viec: 'telegram', token: TOKEN }, o)).nguoi, []);
    ups = [{ message: { chat: { id: 4567, type: 'private', first_name: 'An' } } }, { message: { chat: { id: -100, type: 'group', title: 'x' } } }]; assert.deepEqual((await lamViec(db, { viec: 'telegram', token: TOKEN }, o)).nguoi, [{ id: '4567', ten: 'An', user: null }]); assert.ok(!got.includes('sendMessage'));
    await assert.rejects(lamViec(db, { viec: 'telegram', token: TOKEN, chat: '999' }, o), (e: Error) => /chat not found/.test(e.message) && !e.message.includes(TOKEN)); assert.ok(!readFileSync(ENV, 'utf8').includes(TOKEN));
    await assert.rejects(lamViec(db, { viec: 'telegram', token: TOKEN.replace('9:A', '9:B') }, o), /không nhận token/); await assert.rejects(lamViec(db, { viec: 'telegram', token: 'abc' }, o), /không đúng dạng/);
    const r = await lamViec(db, { viec: 'telegram', token: TOKEN, chat: '4567' }, o); assert.ok(!JSON.stringify(r).includes(TOKEN)); assert.match(readFileSync(ENV, 'utf8'), new RegExp(`TELEGRAM_BOT_TOKEN=${TOKEN}`)); await lamViec(db, { viec: 'tat_telegram' }, o); assert.ok(!readFileSync(ENV, 'utf8').includes(TOKEN));
  } finally { s.close(); }
});
test('RPC: chỉ lưu khi đúng mainnet và WebSocket chạy; lỗi không lộ khóa', async () => {
  saveConfig(DEFAULTS); const url = 'https://rpc.example/BIMATBIMAT', ok = async () => ({ result: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' }), ws = async () => {};
  await assert.rejects(rpc({ url: 'http://x.y' }, ws, ok)); await assert.rejects(rpc({ url }, ws, async () => ({ result: 'khac' })), /mainnet/);
  await assert.rejects(rpc({ url }, async u => { throw new Error('hỏng ' + u); }, ok), (e: Error) => /WebSocket/.test(e.message) && !/BIMAT/.test(e.message)); await assert.rejects(rpc({ url }, ws, async u => { throw new Error('hỏng ' + u); }), (e: Error) => !/BIMAT/.test(e.message)); assert.equal(process.env.SOLANA_RPC_URL, undefined);
  await rpc({ url }, ws, ok); assert.equal(process.env.SOLANA_WS_URL, 'wss://rpc.example/BIMATBIMAT'); assert.equal(loadConfig().vi.so_pool_nghe_truc_tiep, 25); await lamViec(db, { viec: 'tat_rpc' }); assert.equal(process.env.SOLANA_RPC_URL, undefined);
});
test('sao lưu tự động chỉ dọn bản tự động', async () => {
  const root = path.join(TMP, 'bks'); await backup(db, 'live', root); for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 5)); await backup(db, 'live', root, true); }
  assert.equal(donBan(1, root), 2); assert.deepEqual(cacBan(root).map(x => x.tu_dong), [true, false]);
  saveConfig(DEFAULTS); await lamViec(db, { viec: 'sao_luu' }); assert.equal(loadConfig().sao_luu.tu_dong, true); assert.equal(cacBan().length, 1);
});
test('Windows: tạo và gỡ đúng lối tắt; giờ và chế độ ngủ gọi đúng lệnh, báo rõ khi bị từ chối', { skip: !win }, async () => {
  const startup = path.join(TMP, 'Start up'); mkdirSync(startup); writeFileSync(path.join(startup, 'khac.txt'), 'x'); await lamViec(db, { viec: 'tu_chay' }, { startup }); assert.ok(existsSync(path.join(startup, LOI_TAT)));
  await lamViec(db, { viec: 'tat_tu_chay' }, { startup }); assert.ok(!existsSync(path.join(startup, LOI_TAT))); assert.ok(existsSync(path.join(startup, 'khac.txt')));
  const calls: string[][] = []; let ngu = 1800; const chay: Chay = async (f, a) => { calls.push([f, ...a]); if (a[0] === '/change') ngu = Number(a[2]) * 60; return `Index: 0x${ngu.toString(16).padStart(8, '0')}\nIndex: 0x00000000`; };
  await lamViec(db, { viec: 'khong_ngu' }, { chay }); assert.equal(ngu, 0); await lamViec(db, { viec: 'tra_ngu' }, { chay }); assert.equal(ngu, 1800);
  let nap = 0; const r = await lamViec(db, { viec: 'dong_ho' }, { chay, nap: () => !!++nap }); assert.equal(nap, 1); assert.ok(!/Khởi động lại/.test(r.tin)); assert.equal(db.setting('dong_ho_moi'), '1'); assert.match(calls.at(-1)!.join(' '), /-Verb RunAs/);
  await assert.rejects(lamViec(db, { viec: 'dong_ho' }, { chay: async () => { throw new Error('The operation was canceled by the user.'); } }), /chọn Yes/);
});
test('API thiết lập: chỉ POST, chỉ dữ liệu thật, không trả khóa', async () => {
  const w = await startWeb(0, () => db, 'live', { chay: async () => '' }), U = `http://127.0.0.1:${w.port}/api/thiet-lap?mode=`, post = async (m: string, b: Row) => (await fetch(U + m, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }));
  try { assert.equal((await fetch(U + 'live')).status, 404); assert.equal((await post('demo', { viec: 'cau_hinh' })).status, 400); const j = (await (await post('live', { viec: 'cau_hinh', bo: 'it_tin' })).json()) as Row; assert.equal(j.ok, true); assert.equal(loadConfig().canh_bao.che_do_it_tin, true); assert.equal(((await (await post('live', { viec: 'khong_co' })).json()) as Row).ok, false); } finally { w.close(); }
});
