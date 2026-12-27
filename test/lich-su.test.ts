import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, T0, make, sol, token } from './help.ts';
import { candleCrossings, momentumTest, parseCandleCsv, rankDay, saveCandles, scoreDay, type Candle } from '../src/history.ts';
import { DEFAULTS, parseConfig, render, validate } from '../src/config.ts';
import { csv } from '../src/stats.ts';

const k = (d: number, c: number, v = 100, h = c, l = c): Candle => ({ t: T0 + d * DAY, o: String(c), h: String(h), l: String(l), c: String(c), v: String(v) }), w = DEFAULTS.xep_hang;
test('công thức ba bảng khớp phép tính tay', () => {
  // close 1.00 đến 1.14; lợi suất 7 ngày 14%; R = 200/100 = 2; dải giá 1.14/1.02 - 1 = 11,76%.
  const ks = Array.from({ length: 8 }, (_, i) => k(i, 1 + 0.02 * i, i === 7 ? 200 : 100)), s = scoreDay(ks, T0 + 7 * DAY, w); assert.ok(Math.abs(s.momentum! - (45 * 0.7 + 30 * 0.5 + 25)) < 1e-4); assert.ok(Math.abs(s.sideways! - (70 * (1 - (1.14 / 1.02 - 1) / 0.3) + 30)) < 1e-4); assert.ok(Math.abs(s.volatility! - (30 * 0.5 + 70 * ((1.14 / 1.12 - 1) / 0.2))) < 1e-4); assert.equal(s.state, 'tang_volume');
});
test('trạng thái giá theo đúng thứ tự xét', () => {
  const base = Array.from({ length: 7 }, (_, i) => k(i, 1)), st = (last: Candle, a = base) => scoreDay([...a, last], T0 + 7 * DAY, w).state;
  assert.equal(st(k(7, 1)), 'di_ngang'); assert.equal(st(k(7, 1.25)), 'tang_soc'); assert.equal(st(k(7, 0.75)), 'giam_soc'); assert.equal(st(k(7, 0.88)), 'suy_yeu'); assert.equal(st(k(7, 1, 0)), 'khong_giao_dich'); assert.equal(st(k(7, 1), base.slice(3)), 'chua_du'); assert.equal(st(k(7, 1, 100, 0.5)), 'loi'); assert.equal(scoreDay(base, T0 + 9 * DAY, w).state, 'loi');
});
test('thêm dữ liệu ngày T+1 không đổi điểm ngày T; chưa đủ 8 nến thì điểm trống', () => {
  const { db, radar, cfg } = make(), t = token(radar, 'solana', sol('R')), p = radar.upsertPool({ tokenId: t, address: sol('RP'), dex: 'pumpswap', kind: 'amm', source: 'x', receivedAt: T0 }), at = () => db.get('SELECT momentum, sideways, volatility, price_state, components FROM scores WHERE day=?', T0 + 8 * DAY);
  saveCandles(db, p, '1d', 'USD', 'x', Array.from({ length: 9 }, (_, i) => k(i, 1 + i * 0.03, 100 + i)), T0 + 9 * DAY); rankDay(db, cfg, T0 + 8 * DAY, T0 + 9 * DAY); const a = at(); saveCandles(db, p, '1d', 'USD', 'x', [k(9, 9, 99999)], T0 + 10 * DAY); rankDay(db, cfg, T0 + 8 * DAY, T0 + 10 * DAY); assert.deepEqual(at(), a);
  rankDay(db, cfg, T0 + 5 * DAY, T0 + 10 * DAY); const y = db.get('SELECT * FROM scores WHERE day=?', T0 + 5 * DAY)!; assert.equal(y.price_state, 'chua_du'); assert.equal(y.momentum, null); assert.throws(() => saveCandles(db, p, '1d', 'token', 'x', [k(1, 1)], T0), /không trộn/);
});
test('tổng trọng số sai bị báo ngay; tệp cấu hình có chú giải đọc lại đúng', () => {
  const c = structuredClone(DEFAULTS); c.xep_hang.dong_luong.giao_dich = 31; assert.match(validate(c).errors.join(), /tổng trọng số là 101, phải bằng 100/); assert.deepEqual(parseConfig(render(DEFAULTS)), DEFAULTS); assert.throws(() => parseConfig('{"moc":{"danh_sach":[0.5]}}')); assert.throws(() => parseConfig('{"sai":1}'), /không tồn tại/);
});
test('nến vừa chạm ngưỡng tăng vừa chạm ngưỡng giảm được ghi Chưa rõ thứ tự', () => { const r = candleCrossings([k(0, 1, 1, 12, 0.4), k(1, 60, 1, 60, 50)], '1', T0, [10, 50], 50); assert.deepEqual(r.map(x => [x.thu_tu, x.tang]), [['Chưa rõ thứ tự', [10]], ['Tăng', [50]]]); });
test('CSV nến: đọc nhiều kiểu thời gian, từ chối thời gian thiếu múi giờ và thiếu cột', () => {
  const H = 'time,open,high,low,close,volume\n'; assert.equal(parseCandleCsv(H + '2026-06-01,1,2,0.5,1.5,10')[0]!.t, T0); assert.equal(parseCandleCsv(H + `${T0 / 1000},1,2,0.5,1.5,10`)[0]!.t, T0); assert.throws(() => parseCandleCsv(H + '2026-06-01 00:00:00,1,2,1,1,1'), /múi giờ/); assert.throws(() => parseCandleCsv('time,open\n1,1'), /thiếu cột/);
});
test('phép thử động lượng dùng 7 giá đóng kế tiếp và tách tập theo thời gian', () => {
  const { db, radar, cfg } = make(), t = token(radar, 'solana', sol('W')), p = radar.upsertPool({ tokenId: t, address: sol('WP'), dex: 'x', kind: 'amm', source: 'x', receivedAt: T0 }); saveCandles(db, p, '1d', 'USD', 'x', Array.from({ length: 60 }, (_, i) => k(i, 1.05 ** i, 100 + i)), T0 + 60 * DAY);
  const r = momentumTest(db, cfg); assert.equal(r.moi_ngay_du_dieu_kien.n, 60 - 7 - 7); assert.equal(r.moi_ngay_du_dieu_kien.ty_le, 1); assert.ok(r.tach_tap && r.tach_tap.so_mau_chon_nguong > 0);
});
test('CSV xuất cho Excel: BOM, hai cột giờ có múi giờ, chặn công thức', () => { const s = csv([{ symbol: '=HYPERLINK("x")', gia: '-1.5', called_at: T0 }], 'Asia/Bangkok'); assert.ok(s.startsWith('\uFEFF')); assert.match(s, /called_at \(UTC\),called_at \(Asia\/Bangkok\)/); assert.match(s, /"'=HYPERLINK/); assert.match(s, /,-1\.5,2026-06-01T00:00:00\.000Z,2026-06-01 07:00:00/); });
