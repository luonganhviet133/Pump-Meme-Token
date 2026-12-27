import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB, type Row } from '../src/db.ts';
import { DEFAULTS } from '../src/config.ts';
import { DAY, HOUR, MIN } from '../src/util.ts';
import { BO_LOC_GOC, dotQuy, nhanTim, toiUuDai, xemQuy } from '../src/quy.ts';
import { bangDau, taoThachDau, TOI_DA_THACH_DAU } from '../src/dau-loai.ts';
import { LUAT, luatCua } from '../src/luat.ts';

const T0 = Date.UTC(2026, 11, 28), cfg = structuredClone(DEFAULTS); let so = 0;
const tk = (db: DB) => { const a = `Tu${++so}`; return db.insert('tokens', { chain: 'solana', address: a, addr_key: a, symbol: a, stage: 'da_chuyen', created_at: T0 - 10 * MIN, first_seen_at: T0 }).id; };
const rng = (s: number) => () => { s = (Math.imul(s, 1664525) + 1013904223) | 0; return (s >>> 0) / 4294967296; };
/** Mỗi token một đường giá, ghi 4 giờ một lần kể từ lúc mua. */
const nap = (db: DB, n: number, now: number, gia: (i: number, buoc: number) => number, diem = (_: number) => 70) => db.tx(() => {
  for (let i = 0; i < n; i++) {
    const id = tk(db), at = now - 40 * DAY + Math.floor(i * 34 * DAY / n);
    db.insert('cl_vi_the', { ma: 'dai_tat_ca', token_id: id, tim_id: 0, tham_so: '{}', mua_at: at, gia_mua: 1, so_luong: 1, con_lai: 0, dinh_x: 1, buoc: 0, thu_ve: 0, dang_co: 0, dau_hieu: JSON.stringify({ ngan: 'tuan', diem: diem(i), gia_mua: 1, tk_mua: 1e6 }) });
    for (let b = 1; b <= 36; b++) db.insert('tim_gia', { token_id: id, at: at + b * 4 * HOUR, gia: gia(i, b), thanh_khoan: 1e6 });
  }
});

test('ngăn tuần: giá luôn quay đầu ở x1.8 thì hệ thống tự hạ mức chốt xuống dưới x2 và ngăn dùng luật mới', () => {
  const now = T0 + 60 * DAY, it = new DB(':memory:'); nap(it, 30, now, () => 1); assert.match(toiUuDai(it, cfg, 'tuan', now).ket_luan, /30\/60/);
  const db = new DB(':memory:'); nap(db, 150, now, (i, b) => (b < 6 ? 1 + b * 0.16 : Math.max(0.2, 1.8 - (b - 5) * (0.3 + (i % 5) * 0.02)))); const r = toiUuDai(db, cfg, 'tuan', now);
  assert.ok(r.moi_id, r.ket_luan); assert.ok(luatCua(db, 'tuan').chot1_x < 2); assert.deepEqual(luatCua(db, 'thang'), LUAT.thang); assert.equal(luatCua(db, 'tuan').co_lenh, LUAT.tuan.co_lenh); dotQuy(db, cfg, now); assert.equal((xemQuy(db, cfg, { tab: 'loc' }, now) as Row).luat.length, 1);
  const tat = structuredClone(cfg); tat.quy_ao.tu_toi_uu = false; const d2 = new DB(':memory:'); nap(d2, 150, now, (i, b) => (b < 6 ? 1 + b * 0.16 : Math.max(0.2, 1.8 - (b - 5) * (0.3 + (i % 5) * 0.02)))); assert.equal(toiUuDai(d2, tat, 'tuan', now).moi_id, undefined);
});
test('ngăn tuần: giá đi ngẫu nhiên thì không đổi luật', () => {
  const r = rng(7), now = T0 + 60 * DAY; let doi = 0;
  for (let k = 0; k < 5; k++) { const db = new DB(':memory:'), g: number[] = []; nap(db, 100, now, (i, b) => (g[i] = (b === 1 ? 1 : g[i]!) * Math.exp((r() - 0.5) * 0.5 - 0.0104))); if (toiUuDai(db, cfg, 'tuan', now, 150).moi_id) doi++; db.close(); }
  assert.ok(doi <= 1, `${doi}/5`);
});
test('chiến lược tự sinh: mua token mới, không trùng, loại cái kém hơn mua bừa, không quá số tối đa', () => {
  const db = new DB(':memory:'), P = (x: number) => ({ ...BO_LOC_GOC, chot1_x: x }), a = tk(db); const id = taoThachDau(db, P(1.31), T0)!; assert.equal(taoThachDau(db, P(1.31), T0), null);
  nhanTim(db, cfg, [{ token_id: a, chain: 'solana', giai_doan: 'da_chuyen', gia: 0.001, von_hoa: 30000, thanh_khoan: 15000, volume: 60000, holder: 250, top10: 20, dev_pct: 0, mua_rong: 1, ty_le_mua: 2, tuoi_phut: 10, bac: 3 }], new Map([[a, { gia: 0.001, tk: 15000 }]]), T0); assert.ok(db.get('SELECT 1 x FROM cl_vi_the WHERE ma=? AND token_id=?', `m${id}`, a));
  const now = T0 + 5 * DAY, them = (ma: string, ve: number) => { for (let i = 0; i < 60; i++) db.insert('cl_vi_the', { ma, token_id: tk(db), tim_id: 1, tham_so: '{}', mua_at: T0 + i * HOUR, gia_mua: 1, so_luong: 1, con_lai: 0, dinh_x: 1, buoc: 0, thu_ve: ve + i % 5, dang_co: 0, dong_at: now }); };
  const tot = taoThachDau(db, P(1.32), T0)!; them('ngau_nhien', 35); them(`m${id}`, 20); them(`m${tot}`, 50); taoThachDau(db, P(1.33), now); const con = () => db.all('SELECT id FROM thach_dau WHERE ket_at IS NULL').map(x => x.id); assert.ok(!con().includes(id)); assert.ok(con().includes(tot));
  for (let i = 0; i < 15; i++) taoThachDau(db, P(1.4 + i / 100), now); assert.ok(con().length <= TOI_DA_THACH_DAU); assert.ok(bangDau(db, now).some(x => x.moi && x.ma === con().map(i => `m${i}`)[0]));
});
