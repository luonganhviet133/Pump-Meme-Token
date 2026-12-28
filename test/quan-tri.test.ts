import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DB } from '../src/db.ts';
import { DEFAULTS } from '../src/config.ts';
import { seedDemo } from '../src/demo.ts';
import { dbPath } from '../src/db.ts';
import { exportRows } from '../src/stats.ts';
import { CHIEN_LUOC, DAI_HAN, SAN_X, SMC_MEME } from '../src/dau-loai.ts';
import { STATES } from '../src/history.ts';
import { COT_CSV, NANG_CAP, NHAN, THONG_SO, TINH_NANG, chuaGiaiThich, cotDb, dauVanTay, quanTri } from '../src/guide.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8'), app = read('../src/public/app.js');
const ma = (l: string) => TINH_NANG.filter(x => x.loai === l).map(x => x.ma).sort(), nhan = (g: string) => NHAN.find(x => x.ma === g)!.muc.map(m => m[0]).sort();
const keys = (name: string) => Object.keys(new Function(`return ({${new RegExp(`${name} = \\{(.*?)\\}(?:;|, [A-Z]+ =)`).exec(app)![1]}})`)()).sort();
const HD = 'Sửa src/guide.ts';

test('mọi cột dữ liệu và cài đặt đều có giải thích trong trang Quản trị; không có mục thừa', () => {
  const db = new DB(':memory:'), co = new Set(cotDb(db)), all = THONG_SO.flatMap(x => x.cot);
  assert.deepEqual(chuaGiaiThich(db), [], HD); assert.deepEqual(all.filter(c => !co.has(c)), []); assert.equal(new Set(all).size, all.length);
});
test('mọi trang, lệnh, nhóm tin, cờ, sự kiện và trạng thái đều có hướng dẫn', () => {
  const nav = [...app.matchAll(/^P(?:\.([\w-]+)|\['([\w-]+)'\]) = async/gm)].map(m => m[1] ?? m[2]!).sort(); assert.ok(nav.length > 7); assert.deepEqual(ma('trang'), nav, HD);
  assert.deepEqual(ma('lenh'), Object.keys(JSON.parse(read('../package.json')).scripts).sort(), HD);
  assert.deepEqual(ma('tin'), Object.keys(DEFAULTS.canh_bao).filter(k => !['che_do_it_tin', 'toi_da_moi_phut'].includes(k)).sort(), HD);
  assert.deepEqual(nhan('co'), keys('FLAG'), HD); assert.deepEqual(nhan('su_kien'), keys('EV'), HD); assert.deepEqual(nhan('nguon'), keys('SRC'), HD); assert.deepEqual(nhan('quyet_dinh'), keys('QD'), HD); assert.deepEqual(nhan('chien_luoc'), keys('CL'), HD); assert.deepEqual([...CHIEN_LUOC, ...SMC_MEME, ...DAI_HAN, ...SAN_X].map(c => c.ma).sort(), keys('CL'), HD); assert.deepEqual(nhan('kiem_dinh'), keys('KD'), HD); assert.deepEqual(nhan('tac_tu'), keys('TT'), HD); assert.deepEqual(nhan('trang_thai_tac_tu'), keys('TS_TT'), HD); assert.deepEqual(nhan('ly_do_ban'), keys('LB'), HD); assert.deepEqual(nhan('ket_qua_tim'), keys('KT'), HD); assert.deepEqual(nhan('ket_qua'), keys('OUT'), HD); assert.deepEqual(nhan('trang_thai_gia'), Object.keys(STATES).sort(), HD);
});
test('mọi cột trong tệp CSV đều tra được', () => {
  seedDemo(); const db = new DB(dbPath('demo')), thay = new Set<string>(), ten = new Set([...THONG_SO.flatMap(x => x.cot.map(c => c.split('.')[1]!)), ...Object.keys(COT_CSV)]);
  for (const k of ['token', 'call', 'quan-sat', 'moc', 'thong-ke', 'quy-ao', 'tim-token', 'chien-luoc']) { const r = exportRows(db, DEFAULTS, k, Number(db.setting('demo_now')), 'demo'); assert.ok(r.length, k); Object.keys(r[0]!).forEach(c => thay.add(c)); assert.deepEqual(Object.keys(r[0]!).filter(c => !ten.has(c)), [], `${k}: ${HD}`); }
  assert.deepEqual(Object.keys(COT_CSV).filter(c => !thay.has(c)), []); assert.deepEqual(chuaGiaiThich(db), []); db.close();
});
test('thêm thông số hoặc tính năng thì phải ghi một bản nâng cấp mới', () => {
  const db = new DB(':memory:'), v = NANG_CAP[0]!;
  assert.equal(v.dau, dauVanTay(db), `Thông số hoặc tính năng đã đổi. Thêm một mục đầu NANG_CAP trong src/guide.ts, tăng version trong package.json, đặt dau='${dauVanTay(db)}'`);
  assert.equal(v.ban, JSON.parse(read('../package.json')).version); assert.ok(v.muc.length); assert.equal(new Set(NANG_CAP.map(x => x.ban)).size, NANG_CAP.length);
  const ban = new Set(NANG_CAP.map(x => x.ban)); for (const x of [...THONG_SO, ...TINH_NANG]) assert.ok(ban.has(x.tu));
});
test('cột mới chưa giải thích hiện ngay trên trang; trạng thái thiết lập không lộ bí mật', () => {
  const db = new DB(':memory:'); db.sql.exec('ALTER TABLE tokens ADD COLUMN thu_moi TEXT'); process.env.TELEGRAM_BOT_TOKEN = '123:BIMATBIMAT'; process.env.TELEGRAM_CHAT_ID = '998877'; process.env.SOLANA_RPC_URL = 'https://rpc.example/?api-key=BIMATBIMAT';
  try { const d = quanTri(db, DEFAULTS, Date.now()), s = JSON.stringify(d); assert.deepEqual(d.thieu, ['Thông số: tokens.thu_moi']); assert.ok(!/BIMAT|998877/.test(s)); const m = (k: string) => d.thiet_lap.find((x: { ma: string }) => x.ma === k).muc; assert.equal(m('telegram'), 'ok'); assert.equal(m('rpc'), 'ok'); assert.equal(m('thu_thap'), 'can'); }
  finally { delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID; delete process.env.SOLANA_RPC_URL; }
});
