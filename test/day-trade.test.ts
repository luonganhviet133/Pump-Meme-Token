import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB } from '../src/db.ts';
import { DEFAULTS } from '../src/config.ts';
import { HOUR, MIN } from '../src/util.ts';
import { banChup } from '../src/online.ts';
import { buoc, gop, laiPhan, ngayVn, tinHieu, type Lenh, type Nen } from '../src/smc.ts';
import { chayDay, COIN, GIA, KhoNen, LUAT_DT, QUY, quyBat, xemDay, type Nguon } from '../src/day-trade.ts';

const T0 = Date.UTC(2026, 0, 1), P = 15 * MIN;
/** Giá giả có xu hướng đổi chiều, cố định theo hạt giống. */
function gia(n: number, hat: number): Nen[] { let s = hat, c = 100; const r = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5; return Array.from({ length: n }, (_, i) => { const o = c; c *= 1 + r() * 0.008 + Math.sin(i / 700) * 0.0006; return { t: T0 + i * P, o, c, h: Math.max(o, c) * (1 + Math.abs(r()) * 0.002), l: Math.min(o, c) * (1 - Math.abs(r()) * 0.002) }; }); }
const lenh = (o: Partial<Lenh> = {}): Lenh => ({ tt: 'cho', chieu: 1, vao: 100, sl: 98, tp: 105, het_cho: T0 + 10 * P, giu: 24, mo_at: null, dong_at: null, gia_dong: null, ly_do_dong: null, ...o }), nen = (i: number, l: number, h: number, o = 101, c = 101): Nen => ({ t: T0 + i * P, o, h, l, c });

test('SMC không nhìn trước: tín hiệu tính tới từng thời điểm giống hệt khi có cả tương lai', () => {
  const a = gia(9000, 11); let tong = 0;
  for (const { L } of Object.values(LUAT_DT)) {
    const goc = L.khung < 15 ? L.khung : 15, a1 = goc === 15 ? a : a.map((b, i) => ({ ...b, t: T0 + i * goc * MIN })), n = gop(a1, L.khung, goc), lon = gop(a1, L.huong, goc), het = tinHieu(n, lon, L); tong += het.length;
    for (const k of [Math.floor(n.length * 0.5), Math.floor(n.length * 0.7), ...het.slice(-4).map(x => x.i + 1)]) { const den = n[k - 1]!.t + L.khung * MIN; assert.deepEqual(tinHieu(n.slice(0, k), lon.filter(b => b.t + L.huong * MIN <= den), L), het.filter(x => x.i < k)); }
    for (const s of het) { assert.ok((s.vao - s.sl) * s.chieu > 0 && (s.tp - s.vao) * s.chieu > 0); assert.ok(Math.abs((s.tp - s.vao) / (s.vao - s.sl) - L.rr) < 1e-9); }
  }
  assert.ok(tong > 30, `chỉ có ${tong} tín hiệu`);
});
test('khớp và đóng lệnh ảo theo hướng thận trọng', () => {
  let l = lenh(); buoc(l, nen(0, 100, 102), 15); assert.equal(l.tt, 'cho', 'chạm đúng giá chưa tính là khớp'); buoc(l, nen(1, 99.9, 106), 15); assert.equal(l.tt, 'mo', 'nến vừa khớp không tính chốt lời'); buoc(l, nen(2, 97, 106), 15); assert.equal(l.ly_do_dong, 'cat_lo', 'chạm cả hai đầu thì tính lỗ'); assert.equal(l.gia_dong, 98);
  l = lenh({ tt: 'mo', mo_at: T0 }); buoc(l, nen(1, 90, 95, 94), 15); assert.equal(l.gia_dong, 94, 'nhảy giá qua cắt lỗ thì đóng ở giá mở nến');
  l = lenh(); buoc(l, nen(0, 101, 105.5), 15); assert.equal(l.ly_do_dong, 'lo_nhip'); l = lenh(); buoc(l, nen(9, 101, 102), 15); assert.equal(l.ly_do_dong, 'het_cho');
  l = lenh({ tt: 'mo', mo_at: T0, giu: 1 }); buoc(l, nen(3, 101, 102, 101, 101.5), 15); assert.equal(l.ly_do_dong, 'het_gio');
  const g = { maker: 0.001, taker: 0.002, truot: 0, funding: 0 }; assert.ok(Math.abs(laiPhan(lenh({ mo_at: T0, dong_at: T0, gia_dong: 105, ly_do_dong: 'chot_loi' }), g) - 0.048) < 1e-9); assert.ok(Math.abs(laiPhan(lenh({ chieu: -1, mo_at: T0, dong_at: T0, gia_dong: 102, ly_do_dong: 'cat_lo' }), g) + 0.023) < 1e-9);
});
test('Quỹ Day Trade chạy theo thời gian: đúng rủi ro, không trùng, bỏ tín hiệu cũ, dữ liệu lên website', async () => {
  const db = new DB(':memory:'), cfg = structuredClone(DEFAULTS), a = Object.fromEntries(COIN.map((c, i) => [c, gia(9000, 11 + i * 7)])), kho0 = new Map<string, Nen[]>(); let now = T0; const bao: string[] = [];
  const day = (c: string, p: number): Nen[] => { const k = c + p; if (!kho0.has(k)) kho0.set(k, gop(a[c]!, p)); return kho0.get(k)!; }, cuoi = (c: string) => a[c]![Math.floor((now - T0) / P) - 1]!.c;
  const ng: Nguon = { nen: async (c, p, n) => day(c, p).filter(b => b.t <= now).slice(-n), gia: async () => Object.fromEntries(COIN.map(c => [c, cuoi(c)])) }, kho = new KhoNen(ng);
  assert.equal(xemDay(db, cfg, now).quy.day.tu, null); for (let i = 5000; i < 6500; i++) { now = T0 + i * P + MIN; await chayDay(db, cfg, kho, ng, now, k => bao.push(k)); }
  const n = db.get('SELECT count(*) n FROM dt_lenh')!.n; assert.ok(n > 20, `có ${n} lệnh`); await chayDay(db, cfg, kho, ng, now); assert.equal(db.get('SELECT count(*) n FROM dt_lenh')!.n, n);
  for (const l of db.all('SELECT * FROM dt_lenh')) { assert.ok(l.rui_ro_usd <= 30 && l.vao * l.so_luong <= 6000); if (l.tt === 'cho' || l.tt === 'mo') assert.ok(l.cuoi_at); if (l.tt === 'dong') assert.ok(l.lai_r < LUAT_DT[l.luat]!.L.rr && l.mo_at >= l.tin_at && l.dong_at > l.mo_at); }
  // Từng lệnh phải trùng với cách tính trên cả chuỗi giá, như lúc thử trên quá khứ.
  for (const d of db.all("SELECT * FROM dt_lenh WHERE tt='dong'")) { const l = lenh({ chieu: d.chieu, vao: d.vao, sl: d.sl, tp: d.tp, het_cho: d.het_cho, giu: d.giu }); for (const b of a[d.coin]!) if (b.t >= d.tin_at) buoc(l, b, 15); assert.deepEqual([l.gia_dong, l.dong_at, l.ly_do_dong], [d.gia_dong, d.dong_at, d.ly_do_dong]); assert.ok(Math.abs(d.lai_usd - laiPhan(l, GIA) * d.vao * d.so_luong) < 1e-9); }
  const x = xemDay(db, cfg, now).quy.day, tong = db.get("SELECT COALESCE(sum(lai_usd),0) s FROM dt_lenh WHERE luat=? AND tt='dong'", QUY.day.chinh)!.s; assert.equal(x.bang.length, Object.values(LUAT_DT).filter(y => y.quy === 'day').length); assert.ok(Math.abs(x.chinh.gia_tri - 1000 - tong - x.mo.reduce((s: number, l: any) => s + l.lai_tam, 0)) < 1e-6); assert.ok(x.duong.length > 100 && x.duong.length <= 402);
  assert.equal(banChup(db, cfg, now).day.quy.day.chinh.n, x.chinh.n); assert.equal(new Set(bao).size, bao.length);
  const db2 = new DB(':memory:'), kho2 = new KhoNen(ng); for (let i = 5000; i < 6500; i++) { now = T0 + i * P + 6 * MIN; await chayDay(db2, cfg, kho2, ng, now); } assert.equal(db2.get('SELECT count(*) n FROM dt_lenh')!.n, 0, 'tín hiệu đã qua 5 phút thì bỏ'); assert.ok(now > HOUR);
});
test('Quỹ Scalping: khớp bằng nến 1 phút từ phút sau, tách sổ với Day Trade, bù nến khi máy tắt lâu', async () => {
  const cfg = structuredClone(DEFAULTS), a = Object.fromEntries(COIN.map((c, i) => [c, gia(16000, 11 + i * 7).map((b, j) => ({ ...b, t: T0 + j * MIN }))])), kho0 = new Map<string, Nen[]>(); let now = T0;
  const day = (c: string, p: number): Nen[] => { const k = c + p; if (!kho0.has(k)) kho0.set(k, gop(a[c]!, p, 1)); return kho0.get(k)!; };
  const ng: Nguon = { nen: async (c, p, n, tu) => { const x = day(c, p), i = Math.floor((now - T0) / (p * MIN)) + 1, d = tu === undefined ? Math.max(0, i - n) : Math.ceil((tu - T0) / (p * MIN)); return x.slice(d, Math.min(i, d + n)); }, gia: async () => Object.fromEntries(COIN.map(c => [c, a[c]![Math.floor((now - T0) / MIN) - 1]!.c])) };
  const chay = async (nghi: (i: number) => boolean) => { const db = new DB(':memory:'), kho = new KhoNen(ng); for (let i = 9000; i < 10500; i++) if (!nghi(i)) { now = T0 + i * MIN + 9000; await chayDay(db, cfg, kho, ng, now, () => {}, ['scalp']); } return db; };
  const db = await chay(() => false), l = db.all('SELECT * FROM dt_lenh'); assert.ok(l.length > 10, `có ${l.length} lệnh`); assert.ok(l.every(x => LUAT_DT[x.luat]!.quy === 'scalp' && COIN.indexOf(x.coin) < 6 && x.rui_ro_usd <= 15));
  for (const d of l) { assert.ok(Math.abs(d.vao - d.sl) / d.vao >= 0.004); if (d.mo_at) assert.ok(d.mo_at > d.tin_at); if (d.tt === 'dong') assert.ok(d.dong_at - d.mo_at <= d.giu * HOUR + MIN); }
  const x = xemDay(db, cfg, now).quy; assert.equal(x.day.tu, null); assert.equal(x.lieu.tu, null); assert.equal(x.scalp.tu, T0 + 9000 * MIN + 9000); assert.ok(x.scalp.duong.length > 10);
  // Tắt máy hơn 16 giờ khi còn lệnh: kết quả phải giống hệt lúc máy chạy liên tục.
  const m = l.find(d => d.tt === 'dong' && d.mo_at)!, kho2 = new KhoNen(ng), db2 = new DB(':memory:'); now = T0 + 9000 * MIN; await chayDay(db2, cfg, kho2, ng, now, () => {}, ['scalp']); const den = Math.floor((m.tin_at - T0) / MIN); db2.run('DELETE FROM dt_lenh'); const { id, tt, mo_at, dong_at, gia_dong, ly_do_dong, lai_usd, lai_r, ...goc } = m; db2.insert('dt_lenh', { ...goc, tt: 'cho', xet_den: T0 + (den + 1) * MIN });
  now = T0 + (den + 1500) * MIN + 9000; for (let i = 0; i < 3; i++) await chayDay(db2, cfg, kho2, ng, now, () => {}, ['scalp']); const r = db2.get('SELECT * FROM dt_lenh WHERE tin_at=? AND luat=? AND coin=?', m.tin_at, m.luat, m.coin)!; assert.deepEqual([r.mo_at, r.dong_at, r.gia_dong], [mo_at, dong_at, gia_dong]);
});
test('Quỹ Scalping rủi ro: sổ riêng, rủi ro 3%, tắt trong cấu hình thì không chạy', async () => {
  const cfg = structuredClone(DEFAULTS), a = Object.fromEntries(COIN.map((c, i) => [c, gia(16000, 11 + i * 7).map((b, j) => ({ ...b, t: T0 + j * MIN }))])), kho0 = new Map<string, Nen[]>(); let now = T0; const db = new DB(':memory:');
  const day = (c: string, p: number): Nen[] => { const k = c + p; if (!kho0.has(k)) kho0.set(k, gop(a[c]!, p, 1)); return kho0.get(k)!; };
  const ng: Nguon = { nen: async (c, p, n) => { const i = Math.floor((now - T0) / (p * MIN)) + 1; return day(c, p).slice(Math.max(0, i - n), i); }, gia: async () => Object.fromEntries(COIN.map(c => [c, a[c]![Math.floor((now - T0) / MIN) - 1]!.c])) }, kho = new KhoNen(ng);
  assert.deepEqual(quyBat(cfg), ['day', 'scalp', 'lieu', 'ngan']); cfg.quy_day_trade.bat = cfg.quy_scalping.bat = cfg.quy_an_ngan.bat = false; assert.deepEqual(quyBat(cfg), ['lieu']);
  for (let i = 9000; i < 10800; i++) { now = T0 + i * MIN + 9000; await chayDay(db, cfg, kho, ng, now, () => {}, quyBat(cfg)); }
  const l = db.all('SELECT * FROM dt_lenh'); assert.ok(l.length > 5, `có ${l.length} lệnh`); assert.ok(l.every(x => LUAT_DT[x.luat]!.quy === 'lieu' && x.rui_ro_usd > 0)); assert.ok(l.some(x => x.rui_ro_usd > 20));
  const x = xemDay(db, cfg, now).quy; assert.equal(x.scalp.tu, null); assert.equal(x.lieu.cai_dat.rui_ro_phan_tram, 3); assert.equal(x.lieu.bang.length, 6); assert.ok(x.lieu.duong.length > 10);
});
test('Quỹ Ăn ngắn: đóng hết trước nửa đêm giờ Việt Nam, ngày đã lãi thì không vào thêm', async () => {
  const dem = Date.UTC(2026, 0, 1, 17), b = (t: number, l: number, h: number): Nen => ({ t, o: 101, h, l, c: 101.5 }); assert.equal(ngayVn(dem) - ngayVn(dem - 1), 1);
  let l = lenh({ tt: 'mo', mo_at: dem - HOUR }); buoc(l, b(dem - 2 * MIN, 101, 102), 1, { trong_ngay: true }); assert.equal(l.tt, 'mo'); buoc(l, b(dem - MIN, 101, 102), 1, { trong_ngay: true }); assert.deepEqual([l.ly_do_dong, l.dong_at, l.gia_dong], ['het_ngay', dem, 101.5]);
  l = lenh({ het_cho: dem + HOUR }); buoc(l, b(dem - MIN, 101, 102), 1, { trong_ngay: true }); assert.equal(l.tt, 'huy'); l = lenh({ tt: 'mo', mo_at: dem - HOUR }); buoc(l, b(dem - MIN, 101, 102), 1); assert.equal(l.tt, 'mo');
  const cfg = structuredClone(DEFAULTS), a = Object.fromEntries(COIN.map((c, i) => [c, gia(16000, 11 + i * 7).map((x, j) => ({ ...x, t: T0 + j * MIN }))])), kho0 = new Map<string, Nen[]>(); let now = T0; const db = new DB(':memory:');
  const day = (c: string, p: number): Nen[] => { const k = c + p; if (!kho0.has(k)) kho0.set(k, gop(a[c]!, p, 1)); return kho0.get(k)!; };
  const ng: Nguon = { nen: async (c, p, n) => { const i = Math.floor((now - T0) / (p * MIN)) + 1; return day(c, p).slice(Math.max(0, i - n), i); }, gia: async () => Object.fromEntries(COIN.map(c => [c, a[c]![Math.floor((now - T0) / MIN) - 1]!.c])) }, kho = new KhoNen(ng);
  for (let i = 9000; i < 12500; i++) { now = T0 + i * MIN + 9000; await chayDay(db, cfg, kho, ng, now, () => {}, ['ngan']); }
  const kl = db.all("SELECT * FROM dt_lenh WHERE ly_do_dong='khoa_lai'"); assert.ok(kl.length > 0 && kl.every(x => x.cat && (LUAT_DT[x.luat]!.L.keo || LUAT_DT[x.luat]!.L.keo_phan) && (x.cat - x.vao) * x.chieu > 0)); assert.equal(db.get("SELECT count(*) n FROM dt_lenh WHERE ly_do_dong='chot_loi' AND luat IN ('a_linh','a_keo','a_dai','a_som')")!.n, 0);
  const li = db.all("SELECT * FROM dt_lenh WHERE luat='a_linh'"); assert.ok(li.length > 0 && li.every(x => Math.abs(Math.abs(x.vao - x.sl) / Math.abs(x.tp - x.vao) - 1.5) < 1e-6 && x.rui_ro_usd <= 10.5 * 1.2 && (x.lai_r ?? 0) > -1.3), 'lỗ không được vượt trần');
  const ds = db.all('SELECT * FROM dt_lenh ORDER BY tin_at'); assert.ok(ds.length > 10, `có ${ds.length} lệnh`); let nghi = 0;
  for (const x of ds) { if (x.mo_at && LUAT_DT[x.luat]!.L.trong_ngay) assert.equal(ngayVn((x.dong_at ?? now) - 1), ngayVn(x.mo_at)); if (!LUAT_DT[x.luat]!.L.dung_lai) continue; const s = ds.filter(y => y.luat === x.luat && y.tt === 'dong' && y.dong_at <= x.tin_at && ngayVn(y.dong_at - 1) === ngayVn(x.tin_at)).reduce((t, y) => t + y.lai_r, 0); assert.ok(s < 0.4, `vào thêm khi đã lãi ${s}R`); }
  for (const x of ds.filter(y => y.luat === 'a1_tiep')) if (ds.filter(y => y.luat === 'a1_tiep' && y.tt === 'dong' && y.dong_at <= x.tin_at && ngayVn(y.dong_at - 1) === ngayVn(x.tin_at)).reduce((t, y) => t + y.lai_r, 0) >= 0.4) nghi++;
  assert.ok(nghi > 0, 'bộ không nghỉ phải có lúc vào thêm'); const x = xemDay(db, cfg, now).quy.ngan; assert.ok(x.chinh.ngay >= x.chinh.ngay_lai && x.bang.length === 10);
});
test('Khóa lãi: tới mốc thì không đóng, mức khóa chỉ dời theo chiều có lãi, quay đầu thì đóng', () => {
  for (const c of [1, -1]) {
    // Vào ở 100, cắt lỗ cách 2, mốc khóa lãi cách 2, khóa cách giá tốt nhất 0,5R là 1.
    const p = (x: number): number => 100 + c * x, l = lenh({ tt: 'mo', mo_at: 0, chieu: c, vao: 100, sl: p(-2), tp: p(2) }), n = (i: number, xau: number, tot: number): void => buoc(l, { t: i * MIN, o: p((xau + tot) / 2), h: Math.max(p(xau), p(tot)), l: Math.min(p(xau), p(tot)), c: p((xau + tot) / 2) }, 1, { keo: 0.5 });
    n(1, 0, 1.9); assert.ok(!l.cat); n(2, 1, 3); assert.deepEqual([l.tt, l.cat], ['mo', p(2)]); n(3, 2.1, 5); assert.equal(l.cat, p(4)); n(4, 4.1, 4.5); assert.equal(l.cat, p(4)); n(5, 3.8, 4.6);
    assert.deepEqual([l.tt, l.ly_do_dong, l.gia_dong, l.sl], ['dong', 'khoa_lai', p(4), p(-2)]);
  }
});
test('Khóa lãi sớm: bắt đầu từ 0,5R dù chưa tới mốc chốt lời, và ra lệnh vẫn có lãi sau phí', () => {
  for (const c of [1, -1]) {
    const p = (x: number): number => 100 + c * x, l = lenh({ tt: 'mo', mo_at: 0, chieu: c, vao: 100, sl: p(-1), tp: p(1) }), n = (i: number, xau: number, tot: number): void => buoc(l, { t: i * MIN, o: p((xau + tot) / 2), h: Math.max(p(xau), p(tot)), l: Math.min(p(xau), p(tot)), c: p((xau + tot) / 2) }, 1, { trong_ngay: true, keo: 0.2, keo_tu: 0.5 });
    n(1, 0, 0.45); assert.ok(!l.cat); n(2, 0.4, 0.55); assert.ok(Math.abs(l.cat! - p(0.35)) < 1e-9); n(3, 0.3, 0.45); assert.deepEqual([l.tt, l.ly_do_dong], ['dong', 'khoa_lai']); assert.ok(laiPhan(l, GIA) > 0);
  }
});
test('Linh hoạt: lệnh chạy càng xa càng được thở, đảo chiều khi chưa khóa lãi thì cắt, chạm trần thì cắt', () => {
  const Lh = { keo_phan: 0.3 }; for (const c of [1, -1]) {
    const p = (x: number): number => 100 + c * x, moi = (): Lenh => lenh({ tt: 'mo', mo_at: 0, chieu: c, vao: 100, sl: p(-1.5), tp: p(1) }), n = (l: Lenh, i: number, xau: number, tot: number, ng = false): void => buoc(l, { t: i * MIN, o: p((xau + tot) / 2), h: Math.max(p(xau), p(tot)), l: Math.min(p(xau), p(tot)), c: p((xau + tot) / 2) }, 1, Lh, ng), gan = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} khác ${b}`);
    let l = moi(); n(l, 1, 0, 0.9); assert.ok(!l.cat); n(l, 2, 0.8, 2); gan(l.cat!, p(1.4)); n(l, 3, 1.5, 4); gan(l.cat!, p(2.8)); n(l, 4, 2.9, 3, true); assert.equal(l.tt, 'mo'); n(l, 5, 2.5, 3); assert.equal(l.ly_do_dong, 'khoa_lai'); gan(l.gia_dong!, p(2.75));
    l = moi(); n(l, 1, -0.8, -0.4, true); assert.equal(l.ly_do_dong, 'dao_chieu'); gan(l.gia_dong!, p(-0.6)); l = moi(); n(l, 1, -1.2, 0); assert.equal(l.tt, 'mo'); n(l, 2, -1.6, -1); assert.equal(l.ly_do_dong, 'cat_lo'); gan(l.gia_dong!, p(-1.5));
  }
});
