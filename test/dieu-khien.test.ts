import { TMP } from './env.ts';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DB, type Row } from '../src/db.ts';
import { bangDieuKhien, docNhatKy, thuMa } from '../src/dieu-khien.ts';
import { dauWeb, dungTrang } from '../src/dung-web.ts';
import { capNhatWeb } from '../src/online.ts';
import { startWeb } from '../src/web.ts';

test('khởi động lại: mã hỏng thì giữ bản đang chạy, mã tốt thì gửi lệnh', async () => {
  const db = new DB(':memory:'), gui: string[] = []; let dau = 'a', hong = true; const b = bangDieuKhien({ gui: m => (gui.push(m), true), dau: () => dau, thu: async () => { if (hong) throw new Error('hỏng'); } });
  assert.equal(b.maMoi(), false); dau = 'b'; assert.equal(b.maMoi(), true); await assert.rejects(b.lam(db, 'khoi_dong_lai')); assert.deepEqual(gui, []); hong = false; await b.lam(db, 'khoi_dong_lai'); await b.lam(db, 'tam_dung'); assert.equal((await b.xem(db)).tam_dung, true); await b.lam(db, 'chay_tiep'); assert.equal((await b.xem(db)).tam_dung, false); await b.lam(db, 'tat');
  assert.deepEqual(gui, ['khoi-dong-lai', 'dung-thu-thap', 'chay-thu-thap', 'tat']); await assert.rejects(b.lam(db, 'xoa_het')); await assert.rejects(bangDieuKhien().lam(db, 'tat'), /biểu tượng/);
});
test('thử mã thật: đủ mô-đun thì qua, sai cú pháp thì báo', async () => {
  const d = path.join(TMP, 'ma'); mkdirSync(d); writeFileSync(path.join(d, 'a.ts'), 'export const x: number = 1;'); await thuMa(d); writeFileSync(path.join(d, 'b.ts'), 'export const = ;'); await assert.rejects(thuMa(d), /Mã mới có lỗi/); await thuMa();
});
test('nhật ký chỉ đọc phần cuối', () => { const f = path.join(TMP, 'nk.log'); assert.deepEqual(docNhatKy(f), []); writeFileSync(f, Array.from({ length: 5000 }, (_, i) => `dòng số ${i}`).join('\n') + '\n'); const x = docNhatKy(f, 3); assert.deepEqual(x, ['dòng số 4997', 'dòng số 4998', 'dòng số 4999']); });
test('cập nhật website: so với bản website công bố, không hỏi gì; mật khẩu chỉ trả khi bấm', async () => {
  const db = new DB(':memory:'), goi: string[][] = []; process.env.ONLINE_URL = 'https://x.vercel.app'; process.env.ONLINE_MAT_KHAU = 'mat-khau-rieng'; process.env.ONLINE_KEY = 'khoa-khong-duoc-lo';
  try {
    let ban: string | null = 'cu'; const b = bangDieuKhien({ banWeb: async () => ban, web: () => capNhatWeb(async a => { goi.push(a); return { ma: 0, ra: '' }; }) }); assert.equal((await b.xem(db)).web.cu, true); const w2 = path.join(TMP, 'w2'); dungTrang(w2); ban = readFileSync(path.join(w2, 'ban.txt'), 'utf8'); assert.equal(ban, dauWeb()); await b.lam(db, 'web_online'); assert.equal((await b.xem(db)).web.cu, false); assert.deepEqual(goi.map(a => a[0]), ['whoami', 'deploy']);
    assert.ok(!/mat-khau-rieng|khoa-khong/.test(JSON.stringify(await b.xem(db)))); assert.equal((await b.lam(db, 'mat_khau')).chep, 'mat-khau-rieng'); await assert.rejects(capNhatWeb(async () => ({ ma: 1, ra: '' })), /đăng nhập/);
  } finally { for (const k of ['ONLINE_URL', 'ONLINE_MAT_KHAU', 'ONLINE_KEY']) delete process.env[k]; }
});
const db = new DB(':memory:'), gui: string[] = [], w = await startWeb(0, () => db, 'live', {}, { gui: m => (gui.push(m), true) }); after(() => w.close());
test('trang khác không gọi được lệnh điều khiển', async () => {
  const U = `http://127.0.0.1:${w.port}/api/dieu-khien`, post = (h: Row) => fetch(U, { method: 'POST', headers: h, body: '{"viec":"tat"}' }); assert.equal((await post({ 'content-type': 'application/json', origin: 'https://xau.test' })).status, 403); assert.equal((await post({ 'content-type': 'text/plain' })).status, 403); assert.deepEqual(gui, []);
  assert.equal((await (await post({ 'content-type': 'application/json' })).json() as Row).ok, true); assert.deepEqual(gui, ['tat']); assert.equal((await (await fetch(U)).json() as Row).dieu_khien_duoc, true);
});
