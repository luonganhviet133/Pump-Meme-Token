import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB, type Row } from '../src/db.ts';
import { DEFAULTS } from '../src/config.ts';
import { DAY, HOUR, MIN } from '../src/util.ts';
import { BO_LOC_GOC, boLoc, ghiGia, RUI_RO, nhanTim, tim, xemQuy } from '../src/quy.ts';
import { bangDau, chonThang, CHIEN_LUOC, DAI_HAN, dauAi, dauDai, DAU, doDuoi, KIEM, muonDai, SAN_X, SMC_MEME, boChinh, hieuNgay, soNgay, tinMeme, tongKetSmc, xemSmc } from '../src/dau-loai.ts';
import { layVao, sauBan, thuCach } from '../src/gong.ts';

const T0 = Date.UTC(2026, 11, 28), cfg = structuredClone(DEFAULTS); let so = 0;
const tk = (db: DB) => { const a = `Dau${++so}`; return db.insert('tokens', { chain: 'solana', address: a, addr_key: a, symbol: a, stage: 'da_chuyen', created_at: T0 - 10 * MIN, first_seen_at: T0 }).id; };
const uv = (id: number, o: Row = {}): Row => ({ token_id: id, chain: 'solana', giai_doan: 'da_chuyen', gia: 0.001, von_hoa: 30000, thanh_khoan: 15000, volume: 60000, holder: 250, top10: 20, dev_pct: 0, mua_rong: 1, ty_le_mua: 2, tuoi_phut: 10, bac: 3, ...o });
const xet = (db: DB, id: number, o: Row = {}, at = T0) => nhanTim(db, cfg, [uv(id, o)], new Map([[id, { gia: 0.001, tk: 15000 }]]), at);
const cac = (db: DB, id: number) => db.all('SELECT ma FROM cl_vi_the WHERE token_id=? ORDER BY ma', id).map(x => x.ma).filter(m => m !== 'ngau_nhien' && !m.startsWith('san_'));
cfg.quy_ao.vao_smc = false; // các bài dưới đây kiểm cách mua ngay theo bộ lọc

test('mỗi chiến lược mua theo luật riêng, không đụng tiền quỹ chính', () => {
  const db = new DB(':memory:'), a = tk(db), b = tk(db); xet(db, a); assert.deepEqual(cac(db, a), ['ban_het_x2', 'ban_het_x3', 'cat_lo_chat', 'chac_chan', 'cho_x5', 'chot_nhanh', 'dang_dung', 'dong_tien', 'khong_cat_lo', 'thu_von', 'vao_som']);
  const tien = db.get('SELECT tien_mat t FROM quy_dot')!.t; xet(db, b, { giai_doan: 'moi', holder: 30, ty_le_mua: 1 }); assert.deepEqual(cac(db, b), ['chua_len_dex', 'vao_som']); assert.equal(db.get('SELECT tien_mat t FROM quy_dot')!.t, tien);
  xet(db, a, {}, T0 + MIN); assert.equal(cac(db, a).length, 11, 'mỗi token chỉ mua một lần');
});
test('token bị thẩm định chặn thì không chiến lược nào mua', () => {
  const db = new DB(':memory:'), a = tk(db); xet(db, a, { rui_ro: { chan: ['khong_ban_duoc'], canh_bao: [] } }); assert.equal(db.get('SELECT count(*) n FROM cl_vi_the')!.n, 0);
});
test('token ngoài bộ lọc chính cũng được thẩm định trước khi thi đấu', async () => {
  const db = new DB(':memory:'), a = tk(db), hoi: string[] = [], o = db.insert('observations', { token_id: a, source: 'memerush', observed_at: T0, received_at: T0, price_usd: '0.001', mcap_usd: '30000', liq_ok_usd: '15000', holders: 30, top10_pct: '90' }).id;
  await tim(db, cfg, [o], 'solana', async () => new Map([[a, { gia: 0.001, tk: 15000 }]]), () => T0, async (_, d) => { hoi.push(d); return null; }); assert.equal(hoi.length, 1); assert.equal(db.get('SELECT dat FROM tim_token')!.dat, 0);
});
test('cùng một đường giá, mỗi chiến lược bán theo luật của mình và mức lãi được tính sau phí', () => {
  const db = new DB(':memory:'), a = tk(db); xet(db, a); for (const [i, x] of [1.6, 1.0].entries()) ghiGia(db, cfg, a, 0.001 * x, 15000, T0 + (i + 1) * MIN);
  const v = (m: string) => db.get('SELECT * FROM cl_vi_the WHERE ma=? AND token_id=?', m, a)!; assert.equal(v('chot_nhanh').ly_do_ban, 'giam_tu_dinh'); assert.ok(v('chot_nhanh').thu_ve > 40); assert.equal(v('cho_x5').dong_at, null); assert.ok(v('cho_x5').dang_co < 40);
  const b = bangDau(db, T0 + HOUR); assert.equal(b.length, CHIEN_LUOC.length + SMC_MEME.length + DAI_HAN.length + SAN_X.length); assert.ok(b.find(x => x.ma === 'chot_nhanh')!.lai_tb > 0); assert.ok(b.find(x => x.ma === 'cho_x5')!.lai_tb < 0); assert.equal(xemQuy(db, cfg, { tab: 'dau' }, T0 + HOUR).bang.length, 55);
  ghiGia(db, cfg, a, 0.001, 50, T0 + 3 * MIN); assert.equal(v('cho_x5').ly_do_ban, 'mat_thanh_khoan');
});
test('AI chọn: chỉ mua khi điểm cao hơn trung vị của ít nhất 10 lần chấm trước', () => {
  const db = new DB(':memory:'), a = tk(db); xet(db, a); const id = db.get('SELECT id FROM tim_token WHERE token_id=?', a)!.id; assert.equal(dauAi(db, cfg, id, 90, T0 + MIN), false);
  for (let i = 0; i < 10; i++) { const t = tk(db); xet(db, t); db.run('UPDATE tim_token SET ai_diem=? WHERE token_id=?', 20 + i, t); } assert.equal(dauAi(db, cfg, id, 25, T0 + MIN), false); assert.equal(dauAi(db, cfg, id, 40, T0 + MIN), true); assert.equal(cac(db, a).includes('ai_chon'), true);
});
test('quỹ chính chỉ đổi khi có đủ lệnh, có lãi và thắng rõ; mốc ngẫu nhiên không bao giờ được chọn', () => {
  const db = new DB(':memory:'), b0 = boLoc(db, T0).id, nay = T0 + DAY; let t = 0;
  const them = (ma: string, n: number, ve: (i: number) => number) => { for (let i = 0; i < n; i++) db.insert('cl_vi_the', { ma, token_id: ++t, tim_id: 1, tham_so: '{}', mua_at: T0 + i, gia_mua: 1, so_luong: 1, con_lai: 0, dinh_x: 1, buoc: 0, thu_ve: ve(i), dang_co: 0, dong_at: T0 + HOUR }); };
  them('dang_dung', DAU.lenh, i => 30 + i % 5); them('ngau_nhien', 60, () => 90); them('cho_x5', DAU.lenh - 1, () => 80); them('vao_som', 60, i => 35 + i % 3); them('chin_som', 60, () => 90); them('dai_tat_ca', 60, () => 90); assert.equal(chonThang(db, cfg, nay), null);
  them('chot_nhanh', 50, i => 48 + i % 7); const tat = structuredClone(cfg); tat.quy_ao.tu_toi_uu = false; assert.equal(chonThang(db, tat, nay), null);
  assert.match(chonThang(db, cfg, nay)!, /chot_nhanh/); const b = boLoc(db, nay); assert.notEqual(b.id, b0); assert.equal(b.P.chot1_x, 1.5); assert.equal(b.P.co_lenh, BO_LOC_GOC.co_lenh); assert.equal(chonThang(db, cfg, nay + MIN), null, 'bộ mới phải đấu lại từ đầu');
});

test('dài hạn: mỗi chiến lược chọn đúng token của mình, giữ được 29 ngày', () => {
  const db = new DB(':memory:'), a = tk(db), x = { address: 'a', symbol: 's', name: '', gia: 1, tk: 2e5, von_hoa: 6e5, vol24: 1e5, vol6: 3e4, nguoi_mua: 300, nguoi_ban: 200, doi24: -20, tuoi_ngay: 5, ngan: 'tuan' as const, diem: 80, gio: 3 };
  db.insert('gia_theo_doi', { token_id: a, tu_at: T0, den_at: T0 + 30 * DAY, cuoi_at: T0, gia: 1, thanh_khoan: 2e5, luu_at: T0, luu_gia: 1 }); assert.equal(dauDai(db, cfg, a, x, 1, 2e5, T0), 7); assert.deepEqual(cac(db, a), ['dai_cho_x10', 'dai_diem_cao', 'dai_giam_sau', 'dai_moi_song', 'dai_tat_ca', 'dai_tuan', 'dai_von_nho']); assert.equal(muonDai(db, a, x).length, 0);
  const mo = () => db.all('SELECT ma FROM cl_vi_the WHERE dong_at IS NULL').map(v => v.ma); ghiGia(db, cfg, a, 0.9, 2e5, T0 + 10 * DAY); assert.equal(mo().length, 7); ghiGia(db, cfg, a, 0.9, 2e5, T0 + 14 * DAY); assert.deepEqual(mo(), ['dai_cho_x10']); ghiGia(db, cfg, a, 4, 2e5, T0 + 20 * DAY); assert.deepEqual(mo(), ['dai_cho_x10']); ghiGia(db, cfg, a, 4, 2e5, T0 + 29.6 * DAY); assert.deepEqual(mo(), []);
});
test('kiểm định: chiến lược tốt đều thì đạt đủ; ăn may một lệnh, chỉ lãi nửa đầu hoặc quá ít ngày thì trượt đúng điều kiện', () => {
  const db = new DB(':memory:'), nay = T0 + 30 * DAY; let t = 0; const them = (ma: string, n: number, ve: (i: number) => number, tu = T0) => { for (let i = 0; i < n; i++) db.insert('cl_vi_the', { ma, token_id: ++t, tim_id: 1, tham_so: '{}', mua_at: tu + Math.floor(i * (nay - DAY - tu) / n), gia_mua: 1, so_luong: 1, con_lai: 0, dinh_x: 1, buoc: 0, thu_ve: ve(i), dang_co: 0, dong_at: nay }); };
  them('ngau_nhien', 200, i => 30 + i % 11); them('chot_nhanh', 200, i => 50 + i % 11); them('cho_x5', 200, i => (i === 7 ? 4000 : 39)); them('vao_som', 200, i => (i < 100 ? 70 : 38)); them('chac_chan', 200, i => 50 + i % 11, nay - 5 * DAY); them('dong_tien', 200, i => 41 + (i % 3) * 0.1);
  const b = bangDau(db, nay), cua = (m: string) => b.find(x => x.ma === m)!, hong = (m: string) => cua(m).kiem.filter((k: Row) => !k.dat).map((k: Row) => k.ma);
  assert.equal(cua('chot_nhanh').so_dat, 7, hong('chot_nhanh').join()); assert.ok(hong('cho_x5').includes('khong_nho_may')); assert.deepEqual(hong('vao_som'), ['hai_nua']); assert.deepEqual(hong('chac_chan'), ['du_ngay']); assert.deepEqual(hong('dong_tien'), ['chiu_phi']); assert.equal(cua('thu_von').so_dat, 0); assert.ok(cua('ngau_nhien').la_moc); assert.ok(cua('cho_x5').sut_max > 0); assert.equal(KIEM.so_ngay, 28);
});
test('săn x100: đúng token cho từng cách, giữ qua cú rơi 90%, bán ở x100 và theo dõi 30 ngày', () => {
  const db = new DB(':memory:'), a = tk(db), b = tk(db), san = (id: number) => db.all("SELECT ma FROM cl_vi_the WHERE token_id=? AND ma LIKE 'san_%' ORDER BY ma", id).map(x => x.ma), v = (m: string, id = a) => db.get('SELECT * FROM cl_vi_the WHERE ma=? AND token_id=?', m, id)!;
  xet(db, a, { von_hoa: 12000 }); assert.deepEqual(san(a), ['san_bac_thang', 'san_dong_tien', 'san_moi_ra', 'san_tat_ca', 'san_thu_von', 'san_von_nho']); assert.ok(db.get('SELECT den_at d FROM gia_theo_doi WHERE token_id=?', a)!.d >= T0 + 30 * DAY);
  const di = (x: number, at: number, id = a, liq = 15000) => { ghiGia(db, cfg, id, 0.001 * x, liq, at); ghiGia(db, cfg, id, 0.001 * x, liq, at + MIN); };
  di(0.1, T0 + HOUR); assert.equal(v('san_tat_ca').dong_at, null); assert.equal(san(a).includes('san_hoi_sinh'), false); di(1.1, T0 + 9 * DAY); assert.ok(san(a).includes('san_hoi_sinh')); assert.ok(!san(a).includes('san_da_tang')); di(3.5, T0 + 10 * DAY); assert.ok(san(a).includes('san_da_tang'));
  di(120, T0 + 12 * DAY, a, 2e6); const t = v('san_tat_ca'); assert.ok(t.dong_at && t.thu_ve > 3000 && t.thu_ve < 4000, String(t.thu_ve)); assert.ok(v('san_thu_von').con_lai > 0);
  const x = bangDau(db, T0 + 20 * DAY).find(y => y.ma === 'san_tat_ca')!; assert.equal(x.x100, 1); assert.ok(x.lai_tb > 70); assert.equal(x.nhom, 'san');
  xet(db, b, { rui_ro: { chan: ['khong_ban_duoc'], canh_bao: [] } }); di(3.5, T0 + HOUR, b); assert.deepEqual(san(b), []);
  // Giá vọt khi thanh khoản đã cạn thì không được tính là lên mốc.
  const c = tk(db); xet(db, c, {}, T0 + 13 * DAY); di(200, T0 + 13 * DAY + HOUR, c, 2); assert.ok(v('san_tat_ca', c).dinh_x < 2);
  const non = doDuoi(db, cfg, T0 + 14 * DAY).find(y => y.moc === 100)!; assert.ok(non.can > 0.0101 && non.can < 0.011, String(non.can));
  const d = doDuoi(db, cfg, T0 + 40 * DAY).find(y => y.moc === 100)!; assert.equal(d.n, 2); assert.equal(d.co, 1); assert.ok(d.tren > 0.5 && d.tren < 1); assert.ok(d.can > 0.009 && d.can < 0.012, String(d.can));
});
test('vào lệnh kiểu SMC: không mua lúc tìm thấy, chỉ mua khi đáy cao hơn và phá đỉnh, không dùng giá tương lai', () => {
  const L = SMC_MEME[0]!.L, d = (g: number[], tk = 45000) => g.flatMap((x, i) => [i * 30 * MIN, x, tk]), song = [1, 0.5, 0.7, 0.55, 0.65, 0.9, 1.4];
  const t = tinMeme(d(song), L)!; assert.equal(t.i, 5 * 3); assert.ok(Math.abs(t.sl - 0.55 * 0.97) < 1e-9); assert.deepEqual(tinMeme(d(song.slice(0, 6)), L), t); assert.equal(tinMeme(d(song.slice(0, 5)), L), null);
  assert.equal(tinMeme(d(song, 15000), L), null, 'thanh khoản mỏng'); assert.equal(tinMeme(d([1, 0.5, 0.7, 0.4, 0.55, 0.9]), L), null, 'đáy thấp hơn'); assert.equal(tinMeme(d(song), { ...L, cho: 9 }), null, 'chưa đủ giờ chờ');
  const c = structuredClone(cfg); c.quy_ao.vao_smc = true; const chay = (chan = false) => {
    const db = new DB(':memory:'), a = tk(db); nhanTim(db, c, [uv(a, chan ? { rui_ro: { chan: ['x'], canh_bao: [] } } : {})], new Map([[a, { gia: 0.001, tk: 15000 }]]), T0); assert.equal(db.get('SELECT count(*) n FROM quy_vi_the')!.n, 0); assert.equal(db.get('SELECT quyet_dinh q FROM tim_token')!.q, chan ? 'rui_ro' : 'cho_smc');
    song.slice(1).forEach((x, i) => ghiGia(db, c, a, 0.001 * x, 45000, T0 + (i + 1) * 30 * MIN)); return { db, a };
  };
  const { db, a } = chay(), v = db.all('SELECT * FROM quy_vi_the'); assert.equal(v.length, 1); assert.equal(v[0]!.mua_at, T0 + 150 * MIN); assert.equal(db.get('SELECT quyet_dinh q FROM tim_token')!.q, 'mua'); assert.equal(db.get("SELECT ly_do l FROM quy_khop WHERE loai='mua'")!.l, 'tin_smc');
  assert.ok(db.get("SELECT 1 x FROM cl_vi_the WHERE ma='smc_2h' AND token_id=?", a)); assert.equal(chay(true).db.get("SELECT (SELECT count(*) FROM quy_vi_the)+(SELECT count(*) FROM cl_vi_the WHERE ma LIKE 'smc_%') n")!.n, 0);
  ghiGia(db, c, a, 0.00054, 45000, T0 + 200 * MIN); assert.equal(db.get('SELECT dong_at d FROM quy_vi_the')!.d, null, 'còn trên đáy'); ghiGia(db, c, a, 0.00052, 45000, T0 + 210 * MIN); assert.equal(db.get('SELECT ly_do_ban l FROM quy_vi_the')!.l, 'cat_lo'); assert.equal(db.get("SELECT dong_at d FROM cl_vi_the WHERE ma='smc_khong_cat'")!.d, null);
});
test('bảng lệnh SMC: phần tính lại và phần theo dõi trực tiếp ra cùng một lệnh; cỡ lệnh theo khoảng cắt lỗ', () => {
  const c = structuredClone(cfg); c.quy_ao.vao_smc = true; const db = new DB(':memory:'), a = tk(db), song = [0.5, 0.7, 0.55, 0.65, 0.9, 1.4, 0.8, 0.5]; nhanTim(db, c, [uv(a)], new Map([[a, { gia: 0.001, tk: 15000 }]]), T0);
  song.forEach((x, i) => ghiGia(db, c, a, 0.001 * x, 45000, T0 + (i + 1) * 30 * MIN)); const now = T0 + 5 * HOUR, bo = () => xemSmc(db, c, now).bo.find((x: Row) => x.ma === 'smc_tk40')!, that = bo().lenh[0]; assert.equal(bo().lenh.length, 1); assert.equal(that.that, true); assert.equal(that.ly_do_ban, 'cat_lo');
  const v = db.get('SELECT * FROM quy_vi_the')!, cat = JSON.parse(v.luat).cat_lo; assert.ok(Math.abs(v.von - 500 * Math.min(0.08, RUI_RO / (1 - cat))) < 1e-6); assert.ok(v.von < 40);
  for (const m of SMC_MEME) db.setSetting(`smc_bat_${m.ma}`, String(now)); const lai = bo().lenh[0]; assert.equal(bo().lenh.length, 1); assert.equal(lai.that, false); for (const k of ['mua_at', 'dong_at', 'ly_do_ban', 'tk', 'cho']) assert.equal(lai[k], that[k], k); for (const k of ['lai', 'cat', 'dinh_x']) assert.ok(Math.abs(lai[k] - that[k]) < 1e-9, k);
});
test('SMC: mỗi mốc thanh khoản mua riêng, thoát khi thanh khoản tụt quá 30%', () => {
  const c = structuredClone(cfg); c.quy_ao.vao_smc = true; const db = new DB(':memory:'), a = tk(db), g = (x: number, t: number, i: number) => ghiGia(db, c, a, 0.001 * x, t, T0 + i * 30 * MIN); nhanTim(db, c, [uv(a)], new Map([[a, { gia: 0.001, tk: 15000 }]]), T0);
  [0.5, 0.7, 0.55, 0.65, 0.9].forEach((x, i) => g(x, 35000, i + 1)); const ma = () => db.all("SELECT ma FROM cl_vi_the WHERE ma LIKE 'smc_%' AND dong_at IS NULL ORDER BY ma").map(v => v.ma);
  assert.ok(ma().includes('smc_tk30') && ma().includes('smc_day_tk') && !ma().includes('smc_tk40')); assert.equal(db.get('SELECT count(*) n FROM quy_vi_the')!.n, 0, 'ngăn ngày cần 40.000 USD');
  g(0.95, 25000, 6); assert.ok(ma().includes('smc_tk30')); g(1, 24000, 7); assert.ok(!ma().includes('smc_tk30')); assert.ok(ma().includes('smc_2h')); assert.equal(db.get("SELECT ly_do_ban l FROM cl_vi_the WHERE ma='smc_tk30'")!.l, 'tut_thanh_khoan');
});
test('sổ SMC trong ngày: đóng lệnh khi sang ngày mới, không mua giờ cuối, mỗi ngày lại 1.000 USD', () => {
  const c = structuredClone(cfg); c.quy_ao.vao_smc = true; const nua = Date.UTC(2026, 11, 28, 17), chay = (t0: number) => { const db = new DB(':memory:'), a = tk(db); nhanTim(db, c, [uv(a)], new Map([[a, { gia: 0.001, tk: 15000 }]]), t0); [0.5, 0.7, 0.55, 0.65, 0.9].forEach((x, i) => ghiGia(db, c, a, 0.001 * x, 45000, t0 + (i + 1) * 30 * MIN)); return { db, a }; };
  const { db, a } = chay(nua - 5 * HOUR); assert.equal(db.get('SELECT count(*) n FROM quy_vi_the')!.n, 1); assert.equal(db.get("SELECT von v FROM cl_vi_the WHERE ma='smc_tk40'")!.v, 50); assert.equal(db.get("SELECT von v FROM cl_vi_the WHERE ma='dang_dung'")!.v, 40);
  ghiGia(db, c, a, 0.00092, 45000, nua - MIN); assert.equal(db.get('SELECT dong_at d FROM quy_vi_the')!.d, null); ghiGia(db, c, a, 0.00093, 45000, nua + MIN); assert.equal(db.get('SELECT ly_do_ban l FROM quy_vi_the')!.l, 'het_ngay'); assert.equal(db.get("SELECT count(*) n FROM cl_vi_the WHERE ma LIKE 'smc_%' AND dong_at IS NULL")!.n, 0);
  assert.equal(chay(nua - 3 * HOUR).db.get('SELECT count(*) n FROM quy_vi_the')!.n, 0, 'tín hiệu 23:30 bị bỏ');
  const l = (mua_at: number, lai: number, dong_at: number | null = mua_at + HOUR): Row => ({ mua_at, lai, dong_at }), d2 = nua + HOUR, s = soNgay([...Array(21)].map((_, i) => l(nua - 10 * HOUR + i, -1)).concat([l(nua - 5 * HOUR, 9), l(d2, 0.5), l(d2 + 1, -0.2, null)]));
  assert.deepEqual(s.ngay.map(x => [x.ngay, x.n, x.bo, x.mo, Math.round(x.cuoi)]), [['2026-12-29', 2, 0, 1, 1015], ['2026-12-28', 20, 2, 0, 0]]); assert.deepEqual(s.tuan.map(x => [x.ky, x.so_ngay, x.ngay_lai, Math.round(x.lai)]), [['2026-12-28', 2, 1, -985]]); assert.deepEqual(s.thang.map(x => x.ky), ['2026-12']);
});
test('tổng kết SMC mỗi ngày: chỉ đổi bộ khi hơn rõ đủ lâu, người dùng tự chọn thì giữ nguyên', () => {
  const ng = (lai: number[], thang = 1): Row[] => lai.map((l, i) => ({ ngay: `2027-0${thang}-${String(i + 1).padStart(2, '0')}`, lai: l, chot: true })); const h = hieuNgay(ng([5, 6, 7, 99]), ng([1, 1, 1]), '2027-01-04'); assert.equal(h.n, 3); assert.equal(h.tb, 5); assert.ok(h.t > 8); assert.equal(hieuNgay([], [], '2027-01-04').t, 0);
  const c = structuredClone(cfg), tao = () => { const db = new DB(':memory:'); for (const m of SMC_MEME) db.setSetting(`smc_bat_${m.ma}`, '0');
    for (let n = 0; n < 8; n++) for (let i = 0; i < 5; i++) { const at = Date.UTC(2027, 0, 1 + n, 3 + i), a = tk(db), tim = db.insert('tim_token', { token_id: a, bo_loc_id: 0, tim_at: at - 2 * HOUR, bac: 0, gia: 1, dat: 1, ly_do: '[]', muc_tieu_x: 5, quyet_dinh: 'mua', x_nay: 1, dinh_x: 1, day_x: 1, mau: 1 }).id;
      for (const [ma, x] of [['smc_tk40', 0.9], ['smc_x2', 1.1 + (n % 3) / 50]] as const) db.insert('cl_vi_the', { ma, von: 50, token_id: a, tim_id: tim, tham_so: '{"cat_lo":0.6}', mua_at: at, gia_mua: 1, so_luong: 50, con_lai: 0, dinh_x: 1.2, buoc: 0, thu_ve: 50 * x, dang_co: 0, dong_at: at + HOUR, ly_do_ban: 'cat_lo' }); } return db; };
  const sang = (n: number) => Date.UTC(2027, 0, n, 17, 30), db = tao(); assert.match(tongKetSmc(db, c, sang(6))!, /SMC ngày 06\/01\/2027: SMC 40K -25\.00 USD qua 5 lệnh/); assert.equal(boChinh(db), 'smc_tk40', '6 ngày chưa đủ'); assert.equal(tongKetSmc(db, c, sang(6)), null, 'mỗi ngày một lần');
  assert.match(tongKetSmc(db, c, sang(8))!, /chuyển sang SMC 40K, bán hết x2/); assert.equal(boChinh(db), 'smc_x2'); const d2 = tao(); d2.setSetting('smc_chon', 'smc_tk50'); tongKetSmc(d2, c, sang(8)); assert.equal(boChinh(d2), 'smc_tk50');
  const x = xemSmc(db, c, sang(8)), b = x.bo.find((y: Row) => y.ma === 'smc_tk40'); assert.deepEqual(b.phan_tich.filter((y: Row) => y.yeu === 'ly_do').map((y: Row) => [y.ten, y.n, Math.round(y.lai)]), [['cat_lo', 40, -200]]); assert.equal(b.chi_so.he_so, 0);
});
test('sau khi bán: biết lệnh cắt sớm hay đúng, thử cách thoát khác trên cùng lệnh, đo giá đủ 7 ngày', () => {
  const p = { phi: 0, truot: 0 }, duong = (xs: number[]) => Float64Array.from(xs.flatMap((x, i) => [T0 + i * HOUR, x, 1e9])), xem = (xs: number[], lai: number, n = 200) => { const v = layVao(duong(xs), T0)!; return sauBan(v, T0 + HOUR, lai, p, 50, T0 + n * HOUR)!; };
  const a = xem([1, 0.5, 0.4, 1.2, 0.3], -0.5); assert.equal(a.ket, 'cat_som'); assert.equal(a.hoi_at, T0 + 3 * HOUR); assert.ok(Math.abs(a.nay + 0.7) < 1e-3 && Math.abs(a.dinh - 0.2) < 1e-3); assert.ok(Math.abs(a.moc[0] + 0.6) < 1e-3);
  assert.equal(xem([1, 0.5, 0.2], -0.5).ket, 'cat_dung'); assert.equal(xem([1, 0.5, 0.7], -0.5).ket, 'hoi_mot_phan'); assert.equal(xem([1, 1.5, 3], 0.5).ket, 'chot_som'); assert.equal(xem([1, 1.5, 1.2], 0.5).ket, 'chot_dung'); assert.deepEqual(xem([1, 0.5, 0.4], -0.5, 3).moc.map((x: number | null) => x === null), [false, true, true, true]); assert.equal(sauBan(layVao(duong([1, 0.5]), T0)!, T0 + HOUR, -0.5, p, 50, T0 + 9 * HOUR), null);
  const v = layVao(duong([1, 0.65, 1.4, 1, 2.1, 0.9, ...Array(30).fill(3)]), T0)!, P = { ...BO_LOC_GOC, chot1_x: 2, chot1_pt: 1, cat_lo: 0.6, het_han: T0 + 5 * HOUR }, kq = (now: number) => Object.fromEntries(thuCach([{ khoa: `t${now}`, v, P }], p, 50, now).map(x => [x.ma, x.han.map((h: Row) => (h.tb === null ? null : Math.round(h.tb * 100)))]));
  const s = kq(T0 + 36 * HOUR); assert.deepEqual(s.luat_nay, [100, 100, null]); assert.deepEqual(s.cat_30, [-35, -35, null]); assert.deepEqual(s.gong_het, [-10, 200, null]); assert.deepEqual(s.lui_20, [0, 0, null]); assert.equal(kq(T0 + 10 * HOUR).gong_het[1], null, 'chưa đủ 24 giờ');
  const c = structuredClone(cfg); c.quy_ao.vao_smc = true; const db = new DB(':memory:'), t = tk(db); nhanTim(db, c, [uv(t)], new Map([[t, { gia: 0.001, tk: 15000 }]]), T0); [0.5, 0.7, 0.55, 0.65, 0.9, 0.5, 0.95].forEach((x, i) => ghiGia(db, c, t, 0.001 * x, 45000, T0 + (i + 1) * 30 * MIN));
  assert.ok(db.get('SELECT den_at d FROM gia_theo_doi WHERE token_id=?', t)!.d >= T0 + 150 * MIN + 8 * DAY); const b = xemSmc(db, c, T0 + 5 * HOUR).bo.find((x: Row) => x.ma === 'smc_tk40'); assert.equal(b.lenh[0].ly_do_ban, 'cat_lo'); assert.equal(b.lenh[0].sau.ket, 'cat_som'); assert.equal(b.sau_ban[0].dem.cat_som, 1); assert.ok(Math.abs(b.thu[0].han[0].tb - b.lenh[0].lai) < 1e-9, 'chạy lại ra đúng lệnh thật');
});
