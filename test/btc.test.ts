import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB } from '../src/db.ts';
import { DEFAULTS } from '../src/config.ts';
import { MIN } from '../src/util.ts';
import { gop, tinHieu, type Nen, type TinSmc } from '../src/smc.ts';
import { KhoNen, xemDay, type Nguon } from '../src/day-trade.ts';
import { banChup } from '../src/online.ts';
import { BO_CHINH, buocBtc, chayBtc, laiKyQuy, lapLenh, RA, thuBo, VAO, type LenhBtc } from '../src/btc.ts';

const T0 = Date.UTC(2026, 0, 1), nen = (i: number, o: number, h: number, l: number, c = o): Nen => ({ t: T0 + i * MIN, o, h, l, c });
const tin = (o: Partial<TinSmc> = {}): TinSmc => ({ i: 0, t: T0, chieu: 1, vao: 100, sl: 99, tp: 0, kieu: 'BOS', quet: false, ly_do: '', ...o });
const dem = (l: LenhBtc, ...b: Nen[]): LenhBtc => { for (const x of b) buocBtc(l, x); return l; };

test('BTC đòn bẩy: thanh lý mất đúng ký quỹ, mốc chốt đúng, lệnh vào ngay khớp ở giá mở', () => {
  let l = dem(lapLenh(tin(), VAO.f15!, RA.p20!, 20)!, nen(1, 100.5, 100.6, 99.9), nen(2, 100, 101.2, 100)); assert.equal(l.gia_dong, 101); assert.ok(Math.abs(laiKyQuy(l) - 0.2) < 1e-3);
  l = dem(lapLenh(tin(), VAO.f15!, RA.r3!, 20)!, nen(1, 100.5, 100.6, 99.9), nen(2, 100, 100, 98)); assert.equal(l.ly_do_dong, 'cat_lo'); assert.ok(laiKyQuy(l) < -0.2 && laiKyQuy(l) > -0.22, 'cắt lỗ 1% là mất 20% ký quỹ và phí');
  l = dem(lapLenh(tin(), VAO.f15!, RA.g20!, 20)!, nen(1, 100.5, 100.6, 99.9), nen(2, 100, 100, 98), nen(3, 98, 98, 95)); assert.equal(l.ly_do_dong, 'thanh_ly'); assert.equal(laiKyQuy(l), -1); assert.ok(l.sl > 95 && l.sl < 96);
  l = dem(lapLenh(tin({ chieu: -1, sl: 101 }), VAO.f15!, RA.g20!, 20)!, nen(1, 99.5, 100.1, 99), nen(2, 100, 104.6, 100)); assert.equal(l.ly_do_dong, 'thanh_ly');
  l = dem(lapLenh(tin(), VAO.f15!, RA.r3!, 20)!, nen(1, 100.5, 100.6, 99.9), nen(2, 90, 90, 80)); assert.equal(laiKyQuy(l), -1, 'nhảy giá cũng không mất quá ký quỹ');
  assert.equal(lapLenh(tin({ sl: 95 }), VAO.f15!, RA.r3!, 20), null, 'cắt lỗ nằm ngoài giá thanh lý thì không vào');
  l = dem(lapLenh(tin(), VAO.n15!, RA.r2!, 20)!, nen(1, 100.4, 100.5, 100.3)); assert.deepEqual([l.tt, l.vao, l.mo_at], ['mo', 100.4, T0 + MIN]); assert.ok(Math.abs(l.tp - 103.2) < 1e-9);
  l = dem(lapLenh(tin(), VAO.n15!, RA.r2!, 20)!, nen(1, 98.9, 99, 98)); assert.equal(l.tt, 'huy', 'giá mở đã qua cắt lỗ thì bỏ');
});
test('BTC đòn bẩy: chạy từng phút cho kết quả giống lúc thử, mỗi bộ một lệnh, tín hiệu cũ thì bỏ', async () => {
  let s = 7, c = 100, now = T0; const r = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  const a: Nen[] = Array.from({ length: 24000 }, (_, i) => { const o = c; c *= 1 + r() * 0.004 + Math.sin(i / 900) * 0.0001; return nen(i, o, Math.max(o, c) * (1 + Math.abs(r()) * 0.001), Math.min(o, c) * (1 - Math.abs(r()) * 0.001), c); }), g = new Map<number, Nen[]>(), day = (p: number) => g.get(p) ?? g.set(p, gop(a, p, 1)).get(p)!;
  const ng: Nguon = { nen: async (_, p, n, tu) => { const x = day(p), i = Math.floor((now - T0) / (p * MIN)) + 1, d = tu === undefined ? Math.max(0, i - n) : Math.ceil((tu - T0) / (p * MIN)); return x.slice(d, Math.min(i, d + n)); }, gia: async () => ({}) };
  const cfg = structuredClone(DEFAULTS), db = new DB(':memory:'), kho = new KhoNen(ng), bao: string[] = []; for (let i = 22000; i < 23200; i++) { now = T0 + i * MIN + 9000; await chayBtc(db, cfg, kho, now, k => bao.push(k)); }
  const l = db.all('SELECT * FROM btc_lenh'), dong = l.filter(x => x.tt === 'dong'); assert.ok(dong.length > 60, `có ${dong.length} lệnh đóng`); assert.equal(new Set(bao).size, bao.length);
  for (const d of dong) { const v = VAO[d.vao_ma]!, x = RA[d.ra_ma]!, tinGoc = tinHieu(day(v.L.khung).filter(b => b.t + v.L.khung * MIN <= d.tin_at).slice(-1000), day(v.L.huong).filter(b => b.t + v.L.huong * MIN <= d.tin_at), v.L).at(-1)!; assert.equal(tinGoc.t, d.tin_at); const k = thuBo([tinGoc], a, v, x, 20)[0]!; assert.deepEqual([k.mo_at, k.dong_at, k.ly_do], [d.mo_at, d.dong_at, d.ly_do_dong]); assert.ok(Math.abs(k.lai * 100 - d.lai_usd) < 1e-9 && d.lai_usd >= -100); }
  for (const k of new Set(l.map(x => `${x.vao_ma}:${x.ra_ma}`))) { const o = l.filter(x => `${x.vao_ma}:${x.ra_ma}` === k).sort((p, q) => p.tin_at - q.tin_at); for (let i = 1; i < o.length; i++) assert.ok(o[i - 1]!.dong_at && o[i - 1]!.dong_at <= now, 'lệnh trước phải xong'); }
  const x = xemDay(db, cfg, now).btc, tong = Object.values(x.bo as Record<string, any>); assert.equal(tong.length, Object.keys(VAO).length * Object.keys(RA).length); assert.ok(x.bo[BO_CHINH] && x.thu.bo[BO_CHINH]); assert.deepEqual(Object.keys(x.thu.bo), Object.keys(x.bo));
  assert.equal(tong.reduce((p, b) => p + b.n, 0), dong.length); assert.ok(Math.abs(tong.reduce((p, b) => p + b.tong, 0) - dong.reduce((p, d) => p + d.lai_usd, 0)) < 1e-6); assert.ok(x.tin.length > 3 && x.tin.length <= 260); assert.equal(banChup(db, cfg, now).day.btc.tin.length, x.tin.length);
  const db2 = new DB(':memory:'), kho2 = new KhoNen(ng); for (let i = 22006; i < 22400; i += 15) { now = T0 + i * MIN + 9000; await chayBtc(db2, cfg, kho2, now); } assert.equal(db2.get("SELECT count(*) n FROM btc_lenh WHERE vao_ma IN ('f15','k15','n15')")!.n, 0, 'tín hiệu nến 15 phút đã qua 5 phút thì bỏ');
});
