import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB, MIGRATIONS, type Row } from '../src/db.ts';
import { DEFAULTS, validate } from '../src/config.ts';
import { Radar } from '../src/core.ts';
import { DAY, HOUR, MIN } from '../src/util.ts';
import { dotQuy, ghiGia, giaTriNgan, mua, nhanTim, xemQuy } from '../src/quy.ts';
import { chamDiem, docXuHuong, hangMuc, LUAT, sanDai, thuNgan, type Ngan, type XuHuong } from '../src/ngan.ts';
import { TMP } from './env.ts';

const T0 = Date.UTC(2026, 11, 28), cfg = structuredClone(DEFAULTS), gan = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} khác ${b}`); cfg.mang.bsc = cfg.mang.base = false;
const ng = (db: DB, m: Ngan) => db.get('SELECT * FROM quy_ngan WHERE ma=?', m)!; let so = 0;
const tk = (db: DB) => { const a = `Ng${++so}`; return db.insert('tokens', { chain: 'solana', address: a, addr_key: a, symbol: a, first_seen_at: T0 }).id; };
const khop = (db: DB) => { const d = db.get('SELECT * FROM quy_dot')!; gan(d.tien_mat, db.get('SELECT sum(tien_mat) s FROM quy_ngan')!.s); };
const DC = (i: number) => `${'A'.repeat(42)}${'BCDEFGH'[i]}`;
const pool = (i: number, at: number, o: Row = {}, tuoi = 20): Row => ({ attributes: { base_token_price_usd: '1', reserve_in_usd: '200000', market_cap_usd: null, fdv_usd: '1500000', pool_created_at: new Date(at - tuoi * DAY).toISOString(), volume_usd: { h6: '150000', h24: '500000' }, transactions: { h24: { buyers: 900, sellers: 700 } }, price_change_percentage: { h24: '20' }, ...o }, relationships: { base_token: { data: { id: `solana_${DC(i)}` } } } });
const trang = (ps: Row[]) => ({ data: ps, included: ps.map(p => ({ type: 'token', id: p.relationships.base_token.data.id, attributes: { symbol: 'S', name: 'N' } })) });

cfg.quy_ao.vao_smc = false; // các bài dưới đây kiểm cách mua ngay theo bộ lọc
test('chia vốn 500, 300, 200; tổng ba ngăn luôn bằng tiền mặt của quỹ', () => {
  const db = new DB(':memory:'), d = dotQuy(db, cfg, T0)!; assert.deepEqual((['ngay', 'tuan', 'thang'] as Ngan[]).map(m => ng(db, m).tien_mat), [500, 300, 200]); khop(db);
  const sai = structuredClone(DEFAULTS); sai.quy_ao.chia_von.ngay = 60; assert.ok(validate(sai).errors.some((e: string) => /chia_von/.test(e)));
  const x = xemQuy(db, cfg, {}, T0); assert.deepEqual(x.ngan.map((n: Row) => n.ma), ['ngay', 'tuan', 'thang']); assert.equal(d.id, 1);
});
test('lấy ngắn nuôi dài: chỉ lãi ròng vượt đỉnh cũ được chuyển; đang gỡ lỗ thì giữ lại', () => {
  const db = new DB(':memory:'); dotQuy(db, cfg, T0); const t = (ma: Ngan, usd: number, l: number) => { thuNgan(db, cfg, 1, ma, usd, l, T0); db.run('UPDATE quy_dot SET tien_mat=tien_mat+?', usd); khop(db); };
  t('ngay', 0, -50); t('ngay', 0, 40); assert.equal(ng(db, 'tuan').nhan, 0); t('ngay', 0, 110); gan(ng(db, 'tuan').nhan, 30); gan(ng(db, 'thang').nhan, 20); gan(ng(db, 'ngay').tien_mat, 450);
  t('ngay', 0, -30); t('ngay', 0, 30); gan(ng(db, 'tuan').nhan, 30); t('tuan', 0, 100); gan(ng(db, 'thang').nhan, 50); t('thang', 0, 100); gan(ng(db, 'thang').tien_mat, 250); assert.equal(db.get('SELECT count(*) n FROM quy_chuyen')!.n, 3);
});
test('lệnh ngày chốt x2 rồi x3: lãi nuôi hai ngăn dài, tổng lãi ghi nhận đúng bằng lãi của lệnh', () => {
  const db = new DB(':memory:'), id = tk(db); nhanTim(db, cfg, [{ token_id: id, chain: 'solana', giai_doan: 'da_chuyen', gia: 1, von_hoa: 30000, thanh_khoan: 15000, volume: 6e4, holder: 200, top10: 10, dev_pct: 0, tuoi_phut: 10, bac: 2 }], new Map([[id, { gia: 1, tk: 15000 }]]), T0); khop(db); gan(ng(db, 'ngay').tien_mat, 460);
  for (const [i, x] of [1.5, 2.2, 3.5, 6, 2].entries()) { ghiGia(db, cfg, id, x, 15000, T0 + (i + 1) * MIN); khop(db); } const v = db.get('SELECT * FROM quy_vi_the')!; assert.equal(v.ly_do_ban, 'giam_tu_dinh'); gan(ng(db, 'ngay').lai_chot, v.lai); assert.ok(v.lai > 0); gan(ng(db, 'tuan').nhan, v.lai * 0.3, 1e-6); assert.equal(v.muc_tieu_x, 2); assert.ok(v.dat_at);
});
test('ngăn lỗ nặng trong 24 giờ thì tạm nghỉ, ngăn khác vẫn mua; token đang giữ không mua chồng', () => {
  const db = new DB(':memory:'), d = dotQuy(db, cfg, T0)!, a = tk(db), b = tk(db), tim = db.insert('tim_token', { token_id: a, bo_loc_id: 0, tim_at: T0, bac: 0, gia: 1, dat: 1, ly_do: '[]', muc_tieu_x: 5, quyet_dinh: 'mua', x_nay: 1, dinh_x: 1, day_x: 1, mau: 1 }).id;
  assert.equal(mua(db, cfg, d, 'tuan', tim, a, 1, 1e5, T0), 'mua'); gan(ng(db, 'tuan').tien_mat, 270); khop(db); assert.equal(mua(db, cfg, d, 'ngay', tim, a, 1, 1e5, T0), 'da_mua_trong_dot'); const v = db.get('SELECT * FROM quy_vi_the')!; assert.deepEqual(JSON.parse(v.luat), LUAT.tuan);
  db.run('UPDATE quy_vi_the SET dong_at=?, lai=-90', T0 + MIN); assert.equal(mua(db, cfg, d, 'tuan', null, b, 1, 1e5, T0 + HOUR), 'ngan_tam_nghi'); assert.equal(mua(db, cfg, d, 'ngay', null, b, 1, 1e5, T0 + HOUR), 'mua'); assert.equal(mua(db, cfg, d, 'tuan', null, b, 1, 1e5, T0 + 2 * DAY), 'mua');
});
test('lệnh dài hạn chịu được dao động mà lệnh ngày phải bán', () => {
  const db = new DB(':memory:'), d = dotQuy(db, cfg, T0)!, a = tk(db), tim = db.insert('tim_token', { token_id: a, bo_loc_id: 0, ngan: 'thang', tim_at: T0, bac: 0, gia: 1, dat: 1, ly_do: '[]', muc_tieu_x: 10, quyet_dinh: 'mua', x_nay: 1, dinh_x: 1, day_x: 1, mau: 1 }).id;
  mua(db, cfg, d, 'thang', tim, a, 1, 2e5, T0); db.insert('gia_theo_doi', { token_id: a, tu_at: T0, den_at: T0 + 30 * DAY, cuoi_at: T0, gia: 1, thanh_khoan: 2e5, luu_at: T0, luu_gia: 1 }); let t = T0; const di = (x: number, ms: number) => { t += ms; ghiGia(db, cfg, a, x, 2e5, t); return db.get('SELECT * FROM quy_vi_the')!; };
  assert.equal(di(0.6, DAY).dong_at, null); assert.equal(di(1.5, 8 * DAY).dong_at, null); assert.equal(di(3.2, DAY).buoc, 1); assert.equal(di(1.6, DAY).dong_at, null); assert.equal(di(4, 25 * DAY).dong_at, null, 'đã chốt thì không bị bán vì hết giờ'); assert.equal(db.get('SELECT ket_qua k FROM tim_token')!.k, 'x2'); assert.equal(di(1.5, DAY).ly_do_ban, 'giam_tu_dinh');
});
test('đọc danh sách, xếp hạng mục, bỏ số liệu hỏng và token giá đứng yên', () => {
  const p = (o: Row, t?: number) => docXuHuong('solana', trang([pool(1, T0, o, t)]), T0)[0]; assert.equal(hangMuc(p({})!), 'thang'); assert.equal(hangMuc(p({}, 3)!), 'tuan'); assert.equal(hangMuc(p({}, 0.5)!), null); assert.equal(hangMuc(p({ fdv_usd: '900000000' })!), null); assert.equal(hangMuc(p({ price_change_percentage: { h24: '0.1' } })!), null);
  assert.equal(p({ base_token_price_usd: null }), undefined); assert.equal(p({ pool_created_at: 'x' }), undefined); assert.deepEqual(docXuHuong('solana', {}, T0), []);
  const x = p({})!, cao = chamDiem(x, { lan_dau: T0 - 3 * DAY }, 'thang', T0).diem; assert.ok(cao > 80 && cao <= 100, `${cao}`); assert.ok(chamDiem({ ...x, nguoi_mua: 100, vol6: 1e4, doi24: 400 } as XuHuong, { lan_dau: T0 }, 'thang', T0).diem < 25);
});
test('theo dấu: mua sau khi quan sát đủ, một lần duy nhất; rủi ro bị chặn; giá sụp bị bỏ', async () => {
  for (const kieu of ['mua', 'rui_ro', 'sup'] as const) {
    const db = new DB(':memory:'), r = new Radar(db, cfg); let t = T0, k = 0;
    for (; k < 10; k++, t += 30 * MIN) { const g = kieu === 'sup' && k > 1 ? 0.5 : 1; await sanDai(db, cfg, x => r.upsertToken(x), async (_, tr) => trang(tr === 1 ? [pool(1, t, { base_token_price_usd: String(g) }, 5)] : []), async (_, ids) => new Map(ids.map(i => [i, { gia: g, tk: 200000 }])), () => t, async () => ({ chan: kieu === 'rui_ro' ? ['Không bán hết được'] : [], luu_y: [] })); }
    const v = db.all('SELECT * FROM quy_vi_the'), m = db.all('SELECT * FROM tim_token'); assert.equal(v.length, kieu === 'mua' ? 1 : 0, kieu); assert.equal(db.get("SELECT count(*) n FROM cl_vi_the WHERE ma='dai_tat_ca'")!.n, kieu === 'rui_ro' ? 0 : 1, kieu); assert.equal(m.length, kieu === 'sup' ? 0 : 1, kieu);
    if (kieu === 'mua') { assert.equal(v[0]!.ngan, 'tuan'); assert.ok(v[0]!.mua_at >= T0 + 2 * HOUR); assert.ok(m[0]!.diem >= 60); gan(v[0]!.von, 30); khop(db); assert.equal(xemQuy(db, cfg, { tab: 'san' }, t).san.length, 1); }
  }
});
test('nâng cấp dữ liệu cũ: lệnh cũ thành ngăn ngày, sổ lệnh còn nguyên, liên kết không lệch', () => {
  const f = path.join(TMP, 'cu.db'), o = new DatabaseSync(f); for (const m of MIGRATIONS.slice(0, 5)) o.exec(m); o.exec('PRAGMA user_version=5');
  o.exec(`INSERT INTO tokens(id,chain,address,addr_key,first_seen_at,extra) VALUES(1,'bsc','a','a',1,'{}'); INSERT INTO bo_loc VALUES(1,1,NULL,'{"giu_gio":12,"chot2_x":5}',NULL,'x'); INSERT INTO quy_dot VALUES(1,1000,${1000 + 7 * DAY},1000,760,1000,NULL);
    INSERT INTO tim_token(id,token_id,bo_loc_id,tim_at,bac,gia,dat,ly_do,muc_tieu_x,quyet_dinh,x_nay,dinh_x,day_x,mau) VALUES(1,1,1,1000,1,1,1,'[]',5,'mua',1,1,1,1); INSERT INTO quy_vi_the(id,dot_id,tim_id,token_id,bo_loc_id,mua_at,gia_mua,von,so_luong,con_lai,muc_tieu_x,dinh_x,buoc,thu_ve) VALUES(7,1,1,1,1,1000,1,240,240,240,5,1,0,0); INSERT INTO quy_khop VALUES(1,7,1000,'mua',1,1,240,240,2,'x')`); o.close();
  const db = new DB(f); assert.equal(db.get('SELECT ngan FROM quy_vi_the WHERE id=7')!.ngan, 'ngay'); assert.equal(db.get('SELECT vi_the_id v FROM quy_khop')!.v, 7); assert.equal(db.get('PRAGMA foreign_keys')!.foreign_keys, 1); assert.equal(db.get('PRAGMA foreign_key_check'), undefined);
  const P = JSON.parse(db.get('SELECT tham_so t FROM bo_loc WHERE den_at IS NULL')!.t); assert.equal(P.chot2_x, 3); assert.equal(P.giu_gio, 12); const d = dotQuy(db, cfg, 2000)!; assert.equal(d.ket_thuc, 1000 + 15 * DAY); assert.equal(db.get('SELECT count(*) n FROM quy_ky')!.n, 1); khop(db); gan(ng(db, 'ngay').tien_mat, 260); gan(giaTriNgan(db, cfg, 1).tuan.gia_tri, 300); db.close();
});
test('một mạng lỗi không làm mất cả lượt; mọi mạng lỗi thì báo lỗi', async () => {
  const db = new DB(':memory:'), c = structuredClone(DEFAULTS), r = new Radar(db, c); c.mang.base = false; const chay = (hong: string[]) => sanDai(db, c, x => r.upsertToken(x), async m => { if (hong.includes(m)) throw new Error('HTTP 429'); return trang([pool(1, T0)]); }, async () => new Map(), () => T0);
  const k = await chay(['bsc']); assert.deepEqual(k.loi, ['bsc']); assert.equal(k.giu, 1); await assert.rejects(chay(['bsc', 'solana']), /429/);
});
