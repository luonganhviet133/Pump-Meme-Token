import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { DB, type Row } from '../src/db.ts';
import { ROOT, MIN, clock } from '../src/util.ts';
import { datLaiMk } from '../src/online.ts';
import { taoCuaXa, VIEC_XA } from '../src/quan-tri-xa.ts';
// @ts-expect-error website là JavaScript thuần
import { GET, POST } from '../api/index.js';

const KEY = 'k'.repeat(43), MK = 'mat-khau-dung-1', GOC = 'https://web.test', src = readFileSync(path.join(ROOT, 'src/public/app.js'), 'utf8');
// Dùng đúng hàm mã hóa mà trình duyệt chạy, để hai đầu không lệch nhau.
const maHoa = new Function(`${/const maHoa = [\s\S]*?\n};/.exec(src)![0]} return maHoa;`)() as (k: string, id: string, o: Row) => Promise<Row>;
async function dung(f: (x: { kho: Map<string, any>; goi: (p: string, b?: Row, h?: Row) => Promise<Response>; vao: (mk: string) => Promise<string | null> }) => Promise<void>) {
  const kho = new Map<string, any>(), that = globalThis.fetch; Object.assign(process.env, { ONLINE_KEY: KEY, ONLINE_MAT_KHAU: MK, KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't' });
  const mo = (u: string, o: RequestInit = {}) => { const x = new URL(u); x.searchParams.set('p', x.pathname.split('/')[2]!); return (o.method === 'POST' ? POST : GET)(new Request(x, { method: o.method, headers: o.headers, body: o.body })) as Promise<Response>; };
  globalThis.fetch = (async (u: string, o: RequestInit) => {
    if (String(u).startsWith(GOC)) return mo(String(u), o); const [c, k, v] = JSON.parse(String(o.body)); let result: any = null;
    if (c === 'SET') kho.set(k, v); if (c === 'GET') result = kho.get(k) ?? null; if (c === 'DEL') kho.delete(k); if (c === 'INCR') kho.set(k, (result = (kho.get(k) ?? 0) + 1));
    if (c === 'RPUSH') { const a = kho.get(k) ?? []; a.push(v); kho.set(k, a); result = a.length; } if (c === 'LPOP') { const a = kho.get(k) ?? []; result = a.length ? a.splice(0, v) : null; } return Response.json({ result });
  }) as typeof fetch;
  const goi = (p: string, b?: Row, h: Row = {}) => mo(`${GOC}/api/${p}`, b ? { method: 'POST', headers: { 'content-type': 'application/json', origin: GOC, ...h }, body: JSON.stringify(b) } : { headers: h as Record<string, string> });
  const vao = async (mk: string) => (await goi('vao', { mat_khau: mk })).headers.get('set-cookie')?.split(';')[0] ?? null;
  try { await f({ kho, goi, vao }); } finally { globalThis.fetch = that; for (const k of ['ONLINE_KEY', 'ONLINE_MAT_KHAU', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']) delete process.env[k]; }
}

test('thiết lập từ website: khóa đi qua website ở dạng mã hóa, máy mở được, chỉ làm một lần', () => dung(async ({ kho, goi, vao }) => {
  const db = new DB(':memory:'), lam: Row[] = [], cua = await taoCuaXa({ goc: GOC, khoa: KEY, lam: async (_, b, o) => { lam.push(b); if (b.key === 'hong') throw new Error('Khóa AI không đúng dạng'); o?.nap?.(); return { ok: true, tin: 'xong' }; } });
  await assert.rejects((await taoCuaXa({ goc: GOC, khoa: 'x'.repeat(43) })).luot(db), /401/); await cua.luot(db);
  const cookie = (await vao(MK))!, h = { cookie }, may = (await (await goi('cai-dat', undefined, h)).json()).may; assert.equal(may.khoa, cua.khoa);
  const BI = 'sk-khoa-rat-bi-mat-123456', gui = async (id: string, o: Row, them: Row = {}, hh: Row = h) => goi('cai-dat', { id, mat_khau: MK, goi: await maHoa(may.khoa, id, { luc: clock(), ...o }), ...them }, hh), kq = async (id: string) => (await (await goi(`cai-dat?id=${id}`, undefined, h)).json()).kq;
  const id = 'yeu-cau-so-1-abcdef'; assert.equal((await gui(id, { viec: 'ai', key: BI }, {}, {})).status, 401); assert.equal((await gui(id, { viec: 'ai' }, { mat_khau: 'sai' })).status, 400); assert.equal((await gui(id, { viec: 'ai' }, {}, { ...h, origin: 'https://xau.test' })).status, 403); assert.equal(kho.get('mr:lenh'), undefined);
  assert.equal((await gui(id, { viec: 'ai', key: BI })).status, 200); assert.ok(!JSON.stringify([...kho]).includes(BI)); const cu = kho.get('mr:lenh')[0]; assert.equal(await kq(id), null);
  assert.deepEqual(await cua.luot(db), { lam: 1, nap: true }); assert.equal(lam[0]!.key, BI); assert.equal((await kq(id)).tin, 'xong'); assert.ok(!JSON.stringify([...kho]).includes(BI)); assert.equal(JSON.parse(kho.get('mr:may')).khoa, null, 'sắp chạy lại thì khóa cũ hết dùng');
  kho.set('mr:lenh', [cu]); assert.equal((await cua.luot(db)).lam, 0, 'gửi lại y nguyên thì không làm lại');
  // Việc ngoài danh sách, quá hạn, bị tráo mã yêu cầu, hoặc gửi cho khóa cũ đều bị từ chối.
  const thu = async (id2: string, o: Row, re: RegExp, sua?: (x: Row) => Row) => { await gui(id2, o); if (sua) kho.set('mr:lenh', kho.get('mr:lenh').map((x: string) => JSON.stringify(sua(JSON.parse(x))))); await cua.luot(db); assert.match((await kq(sua ? sua({ id: id2 }).id : id2)).loi, re); };
  await thu('yeu-cau-so-2-abcdef', { viec: 'khong_ngu' }, /trên máy/); await thu('yeu-cau-so-3-abcdef', { viec: 'ai', luc: clock() - 11 * MIN }, /10 phút/); await thu('yeu-cau-so-4-abcdef', { viec: 'ai' }, /khởi động lại/, x => ({ ...x, id: 'yeu-cau-bi-trao-9999' })); await thu('yeu-cau-so-5-abcdef', { viec: 'ai', key: 'hong' }, /đúng dạng/);
  assert.equal(lam.length, 2); const khac = await taoCuaXa({ goc: GOC, khoa: KEY }); await gui('yeu-cau-so-6-abcdef', { viec: 'ai' }); await khac.luot(db); assert.match((await kq('yeu-cau-so-6-abcdef')).loi, /khởi động lại/);
  for (const v of VIEC_XA) assert.match(readFileSync(path.join(ROOT, 'src/setup.ts'), 'utf8'), new RegExp(`case '${v}'`));
}));
test('đổi mật khẩu website: mật khẩu và phiên cũ hết dùng, chỉ lưu dạng băm, máy đặt lại được', () => dung(async ({ kho, goi, vao }) => {
  const cu = (await vao(MK))!, MOI = 'Mới@2027!x'; assert.equal((await goi('doi-mk', { mat_khau: MK, moi: MOI })).status, 401); assert.equal((await goi('doi-mk', { mat_khau: 'sai', moi: MOI }, { cookie: cu })).status, 400); assert.equal((await goi('doi-mk', { mat_khau: MK, moi: 'ngan' }, { cookie: cu })).status, 400);
  const r = await goi('doi-mk', { mat_khau: MK, moi: MOI }, { cookie: cu }); assert.equal(r.status, 200); assert.ok(!JSON.stringify([...kho]).includes(MOI)); assert.equal((await goi('meta', undefined, { cookie: cu })).status, 401); assert.equal((await goi('meta', undefined, { cookie: r.headers.get('set-cookie')!.split(';')[0]! })).status, 200);
  assert.equal(await vao(MK), null); assert.ok(await vao(MOI)); await assert.rejects(datLaiMk(GOC, 'x'.repeat(43)), /401/); await datLaiMk(GOC, KEY); assert.equal(await vao(MOI), null); assert.ok(await vao(MK));
}));
test('tệp .env.example trên GitHub không bao giờ chứa giá trị thật', () => {
  const f = path.join(ROOT, '.env.example'); assert.ok(existsSync(f)); for (const [k, v] of Object.entries(parseEnv(readFileSync(f, 'utf8')))) if (k !== 'RADAR_PORT') assert.equal(v, '', `${k} phải để trống. Khóa thật nhập ở trang Quản trị.`);
});
