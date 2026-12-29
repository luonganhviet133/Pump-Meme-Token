import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB } from '../src/db.ts';
import { DEFAULTS } from '../src/config.ts';
import { MIN } from '../src/util.ts';
import { gop, ngayVn, type Nen, type TinSmc } from '../src/smc.ts';
import { KhoNen, type Nguon } from '../src/day-trade.ts';
import { banChup } from '../src/online.ts';
import { THU_BTC } from '../src/btc-thu.ts';
import { BO_CHINH, buocBtc, chayBtc, DON_BAY, thanhLy, xemBtc, laiKyQuy, GIO_NGUNG, GOI, lapLenh, RA, thuBo, tinVao, VAO, type LenhBtc } from '../src/btc.ts';

const T0 = Date.UTC(2026, 0, 1), nen = (i: number, o: number, h: number, l: number, c = o): Nen => ({ t: T0 + i * MIN, o, h, l, c });
const tin = (o: Partial<TinSmc> = {}): TinSmc => ({ i: 0, t: T0, chieu: 1, vao: 100, sl: 99, tp: 0, kieu: 'BOS', quet: false, ly_do: '', ...o });
const dem = (l: LenhBtc, ...b: Nen[]): LenhBtc => { for (const x of b) buocBtc(l, x); return l; };

test('BTC đòn bẩy: thanh lý mất đúng ký quỹ, mốc chốt đúng, lệnh vào ngay khớp ở giá mở', () => {
  let l = dem(lapLenh(tin(), VAO.n_f15!, RA.p20!, 20)!, nen(1, 100.5, 100.6, 99.9), nen(2, 100, 101.2, 100)); assert.equal(l.gia_dong, 101); assert.ok(Math.abs(laiKyQuy(l) - 0.2) < 1e-3);
  l = dem(lapLenh(tin(), VAO.n_f15!, RA.r3!, 20)!, nen(1, 100.5, 100.6, 99.9), nen(2, 100, 100, 98)); assert.equal(l.ly_do_dong, 'cat_lo'); assert.ok(laiKyQuy(l) < -0.2 && laiKyQuy(l) > -0.22, 'cắt lỗ 1% là mất 20% ký quỹ và phí');
  l = dem(lapLenh(tin(), VAO.n_f15!, RA.g50!, 20)!, nen(1, 100.5, 100.6, 99.9), nen(2, 100, 100, 98), nen(3, 98, 98, 95)); assert.equal(l.ly_do_dong, 'thanh_ly'); assert.equal(laiKyQuy(l), -1); assert.ok(l.sl > 95 && l.sl < 96);
  l = dem(lapLenh(tin({ chieu: -1, sl: 101 }), VAO.n_f15!, RA.g50!, 20)!, nen(1, 99.5, 100.1, 99), nen(2, 100, 104.7, 100)); assert.equal(l.ly_do_dong, 'thanh_ly');
  l = dem(lapLenh(tin(), VAO.n_f15!, RA.r3!, 20)!, nen(1, 100.5, 100.6, 99.9), nen(2, 90, 90, 80)); assert.equal(laiKyQuy(l), -1, 'nhảy giá cũng không mất quá ký quỹ');
  for (const db of DON_BAY) for (const chieu of [1, -1] as const) { const x = lapLenh(tin({ chieu, sl: 100 - 5 * chieu }), VAO.n_f15!, RA.p100!, db)!, tl = thanhLy(chieu, 100, db); assert.ok((x.sl - tl) * chieu > 0 && (100 - x.sl) * chieu > 0, 'cắt lỗ phải nằm trước giá thanh lý'); assert.ok(Math.abs((x.tp - 100) * chieu - 100 / db) < 1e-9, 'lãi 100% ký quỹ'); }
  l = dem(lapLenh(tin(), VAO.n_hq_pha!, RA.r2!, 20)!, nen(1, 100.4, 100.5, 100.3)); assert.deepEqual([l.tt, l.vao, l.mo_at], ['mo', 100.4, T0 + MIN]); assert.ok(Math.abs(l.tp - 103.2) < 1e-9);
  l = dem(lapLenh(tin(), VAO.n_hq_pha!, RA.r2!, 20)!, nen(1, 98.9, 99, 98)); assert.equal(l.tt, 'huy', 'giá mở đã qua cắt lỗ thì bỏ');
});
test('BTC đòn bẩy: chạy từng phút cho kết quả giống lúc thử, mỗi bộ một lệnh, tín hiệu cũ thì bỏ', async () => {
  let s = 7, c = 100, now = T0; const r = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  const a: Nen[] = Array.from({ length: 27000 }, (_, i) => { const o = c; c *= 1 + r() * 0.004 + Math.sin(i / 900) * 0.0001; return nen(i, o, Math.max(o, c) * (1 + Math.abs(r()) * 0.001), Math.min(o, c) * (1 - Math.abs(r()) * 0.001), c); }), g = new Map<number, Nen[]>(), day = (p: number) => g.get(p) ?? g.set(p, gop(a, p, 1)).get(p)!;
  const ng: Nguon = { nen: async (_, p, n, tu) => { const x = day(p), i = Math.floor((now - T0) / (p * MIN)) + 1, d = tu === undefined ? Math.max(0, i - n) : Math.ceil((tu - T0) / (p * MIN)); return x.slice(d, Math.min(i, d + n)); }, gia: async () => ({}) };
  const cfg = structuredClone(DEFAULTS), db = new DB(':memory:'), kho = new KhoNen(ng), bao: string[] = []; for (let i = 22000; i < 25000; i++) { now = T0 + i * MIN + 9000; await chayBtc(db, cfg, kho, now, k => bao.push(k)); }
  const l = db.all('SELECT * FROM btc_lenh'), dong = l.filter(x => x.tt === 'dong'); assert.ok(dong.length > 60, `có ${dong.length} lệnh đóng`); assert.equal(new Set(bao).size, bao.length);
  for (const d of dong) { const v = VAO[d.vao_ma]!, x = RA[d.ra_ma]!, tinGoc = tinVao(v, day(v.L.khung).filter(b => b.t + v.L.khung * MIN <= d.tin_at).slice(-1000), day(v.L.huong).filter(b => b.t + v.L.huong * MIN <= d.tin_at)).at(-1)!; assert.equal(tinGoc.t, d.tin_at); const k = thuBo([tinGoc], a, v, x, d.don_bay)[0]!; assert.deepEqual([k.mo_at, k.dong_at, k.ly_do], [d.mo_at, d.dong_at, d.ly_do_dong]); assert.ok(Math.abs(k.lai * 50 - d.lai_usd) < 1e-9 && d.lai_usd >= -50 && d.ky_quy === 50); }
  for (const k of new Set(l.map(x => `${x.vao_ma}:${x.ra_ma}:${x.don_bay}`))) { const o = l.filter(x => `${x.vao_ma}:${x.ra_ma}:${x.don_bay}` === k).sort((p, q) => p.tin_at - q.tin_at); for (let i = 1; i < o.length; i++) assert.ok(o[i - 1]!.dong_at && o[i - 1]!.dong_at <= now, 'lệnh trước phải xong'); }
  // Đánh trong ngày: vào và ra cùng một ngày Việt Nam, sau giờ ngừng thì không vào.
  for (const d of l) { assert.ok(((d.tin_at + 252e5) % 864e5) / 36e5 < GIO_NGUNG); if (d.dong_at) assert.equal(ngayVn(d.dong_at - 1), ngayVn(d.tin_at)); } assert.ok(dong.some(d => d.ly_do_dong === 'het_ngay')); assert.ok(bao.some(k => k.startsWith('btc:ngay:')));
  const x = xemBtc(db, cfg, now); assert.deepEqual(x.don_bay.map((y: any) => y.db), DON_BAY); assert.ok(dong.some(d => d.don_bay === 200) && x.tin.length > 3);
  for (const y of x.don_bay) { const cua = dong.filter(d => d.don_bay === y.db), goc = Object.entries(y.bo as Record<string, any[]>).filter(([k]) => k.startsWith('n_')).map(([, b]) => b), [gv, gr] = y.chinh.split(':') as [string, string];
    assert.equal(Object.keys(y.bo).length, (Object.keys(VAO).length + Object.keys(GOI).length) * Object.keys(RA).length); assert.deepEqual(Object.keys(y.thu), Object.keys(y.bo)); assert.equal(goc.reduce((p, b) => p + b[0], 0), cua.length); assert.ok(Math.abs(goc.reduce((p, b) => p + b[2], 0) - cua.reduce((p, d) => p + d.lai_usd, 0)) < 1);
    assert.equal(y.chinh, BO_CHINH[y.db]); assert.equal(y.bo[y.chinh][0], GOI[gv]!.gom.reduce((p, m) => p + y.bo[`${m}:${gr}`][0], 0)); assert.ok(Math.abs(y.thu[y.chinh][1] * 2 - THU_BTC.bo[`${y.chinh}:${y.db}`]![1]) < 0.011); }
  assert.equal(banChup(db, cfg, now).btc.tin.length, x.tin.length); assert.ok(JSON.stringify(x).length < 1.5e6);
  const nay = db.all("SELECT id, tt FROM btc_lenh WHERE tt IN ('cho','mo')"); cfg.quy_btc.ky_quy_usd = 30; await chayBtc(db, cfg, kho, now); for (const d of nay) assert.equal(db.get('SELECT ky_quy k FROM btc_lenh WHERE id=?', d.id)!.k, d.tt === 'cho' ? 30 : 50);
  const db2 = new DB(':memory:'), kho2 = new KhoNen(ng); for (let i = 22006; i < 22400; i += 15) { now = T0 + i * MIN + 9000; await chayBtc(db2, cfg, kho2, now); } assert.equal(db2.get("SELECT count(*) n FROM btc_lenh WHERE vao_ma IN ('n_f15','n_k15','n_hq_quet')")!.n, 0, 'tín hiệu nến 15 phút đã qua 5 phút thì bỏ');
});
test('BTC đòn bẩy: tín hiệu theo mức giá trong ngày không nhìn trước', () => {
  let s = 11, c = 100, tong = 0; const r = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5, a: Nen[] = Array.from({ length: 20000 }, (_, i) => { const o = c; c *= 1 + r() * 0.004; return nen(i, o, Math.max(o, c) * 1.0005, Math.min(o, c) * 0.9995, c); });
  for (const v of Object.values(VAO).filter(x => x.M)) { const n = gop(a, v.L.khung, 1), lon = gop(a, v.L.huong, 1), het = tinVao(v, n, lon); tong += het.length; for (const k of [Math.floor(n.length / 2), ...het.slice(-5).map(x => x.i + 1)]) { const den = n[k - 1]!.t + v.L.khung * MIN; assert.deepEqual(tinVao(v, n.slice(0, k), lon.filter(b => b.t + v.L.huong * MIN <= den)), het.filter(x => x.i < k)); } for (const x of het) assert.ok((x.vao - x.sl) * x.chieu > 0); }
  assert.ok(tong > 30, `có ${tong} tín hiệu`);
});
