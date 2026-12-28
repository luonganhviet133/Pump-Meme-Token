import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB } from '../src/db.ts';
import { DEFAULTS } from '../src/config.ts';
import { LUAT } from '../src/ngan.ts';
import { DAY, HOUR, MIN } from '../src/util.ts';
import { BO_LOC_GOC, chupGiaTri, docMau, dotQuy, ghiGia, khopBan, khopMua, nhanTim, quaLoc, theoDoi, thuLai, tim, toiUu, ungVien, xemQuy, xetBan, xetLoc, type Gia, type ViThe } from '../src/quy.ts';

const T0 = Date.UTC(2026, 11, 27), P = BO_LOC_GOC, phi = { phi: 0.01, truot: 0.01 }, cfg = structuredClone(DEFAULTS), gan = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} khác ${b}`);
let so = 0;
const themToken = (db: DB, at = T0, o: Record<string, unknown> = {}) => {
  const a = `Tok${++so}`, id = db.insert('tokens', { chain: 'solana', address: a, addr_key: a, symbol: a, stage: 'da_chuyen', created_at: at - 10 * MIN, first_seen_at: at - 10 * MIN }).id;
  const obs = db.insert('observations', { token_id: id, source: 'memerush', observed_at: at, received_at: at, price_usd: '0.001', mcap_usd: '30000', liq_usd: '15000', liq_ok_usd: '15000', volume_usd: '60000', buys: 100, sells: 80, holders: 150, top10_pct: '20', dev_pct: '0', ...o }).id; return { id, obs };
};
const gia = (id: number, g = 0.001, tk = 15000): Gia => new Map([[id, { gia: g, tk }]]);
const moLenh = (db: DB, at = T0) => { const t = themToken(db, at); nhanTim(db, cfg, ungVien(db, [t.obs]), gia(t.id), at); return t.id; };
const lenh = (db: DB, id: number) => db.get('SELECT * FROM quy_vi_the WHERE token_id=? ORDER BY id DESC', id)!;
const canSo = (db: DB) => { const d = db.get('SELECT * FROM quy_dot ORDER BY id DESC')!, k = db.get("SELECT coalesce(sum(CASE WHEN loai='mua' THEN -k.usd ELSE k.usd END),0) s FROM quy_khop k JOIN quy_vi_the v ON v.id=k.vi_the_id WHERE v.dot_id=?", d.id)!; gan(d.tien_mat, d.von + k.s); };
cfg.quy_ao.vao_smc = false; // các bài dưới đây kiểm cách mua ngay theo bộ lọc

test('khớp lệnh: mua đắt hơn, bán rẻ hơn giá thị trường; pool mỏng thì trượt nhiều hơn', () => {
  const m = khopMua(40, 1, 20000, phi), m2 = khopMua(40, 1, 2000, phi), b = khopBan(m.sl, 1, 20000, phi);
  assert.ok(m.gia > 1.01 && m2.gia > m.gia); gan(m.sl * m.gia + m.phi, 40); assert.ok(b.usd < 40 * 0.98); assert.equal(khopBan(10, 1, 0, phi).usd, 0); assert.ok(khopBan(1e6, 1, 1000, phi).usd < 500);
});
test('luật bán: chốt hai lần ở đúng mốc, thoát theo đỉnh, cắt lỗ, hết giờ, mất thanh khoản', () => {
  const v = (): ViThe => ({ gia: 1, sl: 100, con: 100, dinh: 1, buoc: 0, mua_at: 0 }); let s = v();
  const l = xetBan(s, 6, 9e3, 1, P); assert.deepEqual(l.map(x => [x.ly_do, x.gia, Math.round(x.sl)]), [['chot_lan_1', 2, 50], ['chot_lan_2', 3, 30]]); assert.deepEqual(xetBan(s, 5, 9e3, 2, P), []);
  assert.deepEqual(xetBan(s, 2.5, 9e3, 3, P), [], 'đã chốt hai lần thì chịu giảm sâu hơn'); assert.deepEqual(xetBan(s, 2, 9e3, 3, P).map(x => [x.ly_do, x.het]), [['giam_tu_dinh', true]]); assert.equal(s.con, 0); assert.deepEqual(xetBan(s, 9, 9e3, 4, P), []);
  s = v(); assert.deepEqual(xetBan(s, 0.5, 9e3, 1, P).map(x => [x.ly_do, x.gia]), [['cat_lo', 0.5]]); s = v(); assert.equal(xetBan(s, 1.1, 9e3, P.giu_gio * HOUR, P)[0]!.ly_do, 'het_gio'); s = { ...v(), con: 60, dinh: 2, buoc: 1 }; assert.deepEqual(xetBan(s, 1.8, 9e3, 99 * HOUR, P), [], 'lệnh đã lên x2 được chạy tiếp'); s = v(); assert.equal(xetBan(s, 3, 500, 1, P)[0]!.ly_do, 'mat_thanh_khoan');
});
test('lượt tìm lưu lý do, mục tiêu, số liệu lúc tìm; mua ảo và sổ tiền khớp nhau', () => {
  const db = new DB(':memory:'), id = moLenh(db), r = db.get('SELECT * FROM tim_token')!, v = lenh(db, id);
  assert.equal(r.dat, 1); assert.equal(r.quyet_dinh, 'mua'); assert.equal(r.muc_tieu_x, 5); assert.ok(JSON.parse(r.ly_do).every((x: { dat: boolean }) => x.dat)); assert.equal(v.mua_at, T0); gan(v.von, 40); assert.ok(v.gia_mua > 0.001); canSo(db);
  assert.throws(() => db.run('UPDATE quy_khop SET usd=1'), /bat bien/); assert.throws(() => db.run('DELETE FROM quy_khop'), /Khong xoa/);
});
test('token bị loại vẫn được theo dõi và ghi lúc đạt x5', () => {
  const db = new DB(':memory:'), t = themToken(db, T0, { top10_pct: '80' }); nhanTim(db, cfg, ungVien(db, [t.obs]), gia(t.id), T0);
  assert.equal(db.get('SELECT quyet_dinh q FROM tim_token')!.q, 'bo_loc_loai'); assert.equal(db.get('SELECT count(*) n FROM quy_vi_the')!.n, 0);
  for (const [i, x] of [1.5, 3, 5.5, 2].entries()) ghiGia(db, cfg, t.id, 0.001 * x, 15000, T0 + (i + 1) * MIN);
  const r = db.get('SELECT * FROM tim_token')!; assert.equal(r.x5_at, T0 + 3 * MIN); gan(r.dinh_x, 5.5); gan(r.x_nay, 2); assert.equal(xemQuy(db, cfg, { tab: 'tim', loc: 'lo' }, T0 + HOUR).tim.length, 1);
  ghiGia(db, cfg, t.id, 0.002, 15000, T0 + 7 * DAY); assert.equal(db.get('SELECT ket_qua k FROM tim_token')!.k, 'x5');
});
test('một mẫu giá lỗi không tạo x5 giả và không cắt lỗ oan; hai mẫu liên tiếp thì có', () => {
  const db = new DB(':memory:'), id = moLenh(db);
  ghiGia(db, cfg, id, 0.05, 15000, T0 + MIN); assert.equal(lenh(db, id).buoc, 0); ghiGia(db, cfg, id, 0.0011, 15000, T0 + 2 * MIN); ghiGia(db, cfg, id, 0.0001, 15000, T0 + 3 * MIN); ghiGia(db, cfg, id, 0.0011, 15000, T0 + 4 * MIN);
  assert.equal(lenh(db, id).dong_at, null); assert.equal(db.get('SELECT x5_at x FROM tim_token')!.x, null);
  ghiGia(db, cfg, id, 0.0001, 15000, T0 + 5 * MIN); ghiGia(db, cfg, id, 0.0001, 15000, T0 + 6 * MIN); const v = lenh(db, id); assert.equal(v.ly_do_ban, 'cat_lo'); assert.ok(v.lai < -35); canSo(db);
  assert.equal(ghiGia(db, cfg, id, 0.001, 15000, T0 + 5 * MIN), false, 'mẫu cũ hơn bị bỏ');
});
test('rút thanh khoản thì gần như mất trắng, dù giá hiển thị vẫn cao', () => {
  const db = new DB(':memory:'), id = moLenh(db); ghiGia(db, cfg, id, 0.0015, 50, T0 + MIN); const v = lenh(db, id); assert.equal(v.ly_do_ban, 'mat_thanh_khoan'); assert.ok(v.thu_ve < 25); canSo(db);
});
test('giới hạn: một lần mỗi token mỗi đợt, số lệnh mỗi giờ', () => {
  const db = new DB(':memory:'); for (let i = 0; i < 4; i++) moLenh(db, T0 + i); assert.deepEqual(db.all('SELECT quyet_dinh q FROM tim_token ORDER BY id').map(x => x.q), [...Array(3).fill('mua'), 'du_lenh_gio']);
  const id = db.get('SELECT min(token_id) i FROM quy_vi_the')!.i, o = db.insert('observations', { token_id: id, source: 'memerush', observed_at: T0 + 2 * HOUR, received_at: T0, price_usd: '0.001', mcap_usd: '30000', liq_ok_usd: '25000', holders: 200 }).id;
  nhanTim(db, cfg, ungVien(db, [o]), gia(id, 0.001, 25000), T0 + 2 * HOUR); assert.equal(db.get('SELECT quyet_dinh q FROM tim_token ORDER BY id DESC')!.q, 'da_mua_trong_dot'); assert.deepEqual(ungVien(db, [o]), []);
});
test('hết chu kỳ: chờ giá mới, ghi kết quả rồi đo tiếp; không bán lệnh nào', () => {
  const db = new DB(':memory:'), id = moLenh(db), het = T0 + cfg.quy_ao.so_ngay * DAY + MIN; chupGiaTri(db, cfg, het); assert.equal(db.get('SELECT count(*) n FROM quy_ky')!.n, 1, 'giá cũ thì chưa chốt');
  db.run("UPDATE quy_vi_the SET ngan='thang', luat=?", JSON.stringify(LUAT.thang)); ghiGia(db, cfg, id, 0.0012, 15000, het); chupGiaTri(db, cfg, het); const k = db.all('SELECT * FROM quy_ky ORDER BY id'); assert.equal(k.length, 2); assert.equal(k[0]!.ket_thuc, het); assert.equal(k[1]!.dau, k[0]!.cuoi); assert.equal(lenh(db, id).dong_at, null); assert.equal(db.get('SELECT count(*) n FROM quy_dot')!.n, 1);
});
test('tìm: bỏ token khi hai nguồn lệch giá hoặc nguồn không trả giá; tắt quỹ thì không làm gì', async () => {
  const db = new DB(':memory:'), a = themToken(db), b = themToken(db), hoi = async () => gia(a.id, 0.01); assert.equal((await tim(db, cfg, [a.obs, b.obs], 'solana', hoi, () => T0)).tim, 0);
  const tat = structuredClone(cfg); tat.quy_ao.bat = false; assert.equal((await tim(db, tat, [a.obs], 'solana', async () => gia(a.id), () => T0)).tim, 0); assert.equal((await tim(db, cfg, [a.obs], 'solana', async () => gia(a.id), () => T0)).mua, 1);
});
test('theo dõi: chạy lại sau khi tắt vẫn tiếp tục lệnh cũ; lỗi cả nhóm không bị coi là mất token', async () => {
  const db = new DB(':memory:'), ids = [moLenh(db), moLenh(db, T0 + 1), moLenh(db, T0 + 2)]; let t = T0;
  for (let i = 0; i < 12; i++) { t += 30 * MIN; await theoDoi(db, cfg, async () => new Map(), () => t); } assert.equal(db.get('SELECT count(*) n FROM quy_vi_the WHERE dong_at IS NULL')!.n, 3);
  for (let i = 0; i < 11; i++) { t += 30 * MIN; await theoDoi(db, cfg, async () => new Map([...gia(ids[0]!), ...gia(ids[1]!)]), () => t); }
  assert.equal(lenh(db, ids[2]!).ly_do_ban, 'mat_thanh_khoan'); assert.equal(lenh(db, ids[0]!).dong_at, null); canSo(db);
});
test('xetLoc và quaLoc luôn cùng kết luận', () => {
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, pick = <X>(a: X[]) => a[Math.floor(r() * a.length)]!;
  for (let i = 0; i < 3000; i++) {
    const x = { giai_doan: pick(['da_chuyen', 'moi', null]), thanh_khoan: r() * 5e4, von_hoa: r() * 2e5, holder: Math.floor(r() * 300), top10: pick([null, r() * 80]), dev_pct: pick([null, 0, r() * 5]), tuoi_phut: r() * 2000, ty_le_mua: pick([null, r() * 3]), volume: pick([null, r() * 2e5]) };
    const p = { ...P, chi_da_chuyen: r() > 0.5, mua_ban_min: pick([0, 1.2]), vol_liq_min: pick([0, 2]) }; assert.equal(xetLoc(x, p).dat, quaLoc(x, p), JSON.stringify({ x, p }));
  }
});
/** Nạp lượt tìm giả lập; `xau` cho biết token nào sẽ giảm. */
const napMau = (db: DB, k: number, now: number, tot: (i: number, at: number) => boolean) => {
  dotQuy(db, cfg, T0); db.insert('bo_loc', { tu_at: T0, tham_so: JSON.stringify({ ...P, chot1_pt: 0.4, chot2_x: 5 }), ly_do: 'gốc' });
  for (let i = 0; i < k; i++) {
    const at = now - 9 * DAY + Math.floor(i * 7.5 * DAY / k), a = `M${++so}`, id = db.insert('tokens', { chain: 'bsc', address: a, addr_key: a, first_seen_at: at }).id, h = i % 2 ? 300 : 60;
    db.insert('tim_token', { token_id: id, bo_loc_id: 1, tim_at: at, bac: 3, giai_doan: 'da_chuyen', gia: 1, von_hoa: 30000, thanh_khoan: 15000, volume: 50000, holder: h, top10: 20, dev_pct: 0, ty_le_mua: 1.3, tuoi_phut: 30, dat: 1, ly_do: '[]', muc_tieu_x: 5, quyet_dinh: 'mua', x_nay: 1, dinh_x: 1, day_x: 1, mau: 1 });
    [1, ...(tot(i, at) ? [1.8, 2.5, 5.2, 4] : [0.9, 0.5, 0.3])].forEach((g, j) => db.insert('tim_gia', { token_id: id, at: at + j * 10 * MIN, gia: g, thanh_khoan: 15000 }));
  }
};
test('tối ưu: ít mẫu thì giữ nguyên; có quy luật thật thì đổi bộ lọc và ghi lý do', () => {
  const now = T0 + 20 * DAY, it = new DB(':memory:'); napMau(it, 150, now, () => true); assert.match(toiUu(it, cfg, 'n1', now).ket_luan, /Chưa đủ dữ liệu/); assert.equal(it.get('SELECT count(*) n FROM bo_loc')!.n, 1);
  const db = new DB(':memory:'); napMau(db, 800, now, i => i % 2 === 1); const r = toiUu(db, cfg, 'n1', now); assert.ok(r.moi_id, r.ket_luan); const b = db.all('SELECT * FROM bo_loc ORDER BY id'); assert.equal(b.length, 2); assert.equal(b[0]!.den_at, now); assert.ok(JSON.parse(b[1]!.tham_so).holder_min > 60); assert.match(b[1]!.ly_do, /kiểm chứng/);
  assert.equal(JSON.parse(b[1]!.tham_so).co_lenh, P.co_lenh, 'không tự tăng cỡ lệnh'); const x = xemQuy(db, cfg, { tab: 'loc' }, now); assert.equal(x.toi_uu.length, 1); assert.equal(x.cac_bo.length, 2);
  const tat = structuredClone(cfg); tat.quy_ao.tu_toi_uu = false; const d2 = new DB(':memory:'); napMau(d2, 800, now, i => i % 2 === 1); assert.equal(toiUu(d2, tat, 'n1', now).moi_id, undefined); assert.equal(d2.get('SELECT count(*) n FROM bo_loc')!.n, 1);
});
test('tối ưu: quy luật chỉ đúng ở quá khứ, sai ở phần kiểm chứng, thì không đổi', () => {
  const now = T0 + 20 * DAY, db = new DB(':memory:'), moc = now - 9 * DAY + 0.7 * 7.5 * DAY; napMau(db, 800, now, (i, at) => (at < moc ? i % 2 === 1 : i % 2 === 0)); const r = toiUu(db, cfg, 'n1', now); assert.equal(r.moi_id, undefined, r.ket_luan); assert.equal(db.get('SELECT count(*) n FROM bo_loc')!.n, 1);
});
test('thử lại không nhìn trước: giá trước lúc tìm và sau hạn học bị bỏ qua', () => {
  const now = T0 + 20 * DAY, db = new DB(':memory:'); napMau(db, 1, now, () => true); const m = docMau(db, now), at = m[0]!.tim_at; assert.ok(thuLai(m, P, phi)[0]!.r > 1.5); assert.ok(thuLai(m, P, phi, at + 5 * MIN)[0]!.r < 1);
  db.insert('tim_gia', { token_id: m[0]!.token_id, at: at - MIN, gia: 50, thanh_khoan: 15000 }); gan(thuLai(docMau(db, now), P, phi)[0]!.r, thuLai(m, P, phi)[0]!.r);
});
test('tối ưu: khác biệt chỉ do ngẫu nhiên thì không đổi', () => {
  let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, now = T0 + 20 * DAY; let doi = 0;
  for (let k = 0; k < 5; k++) { const db = new DB(':memory:'); napMau(db, 400, now, () => r() < 0.4); if (toiUu(db, cfg, 'n1', now, 120).moi_id) doi++; db.close(); } assert.ok(doi <= 1, `${doi}/5 lần đổi vì may rủi`);
});
