import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import { BO_LOC_GOC, boLoc, khopBan, khopMua, phiCua, quaLoc, xetBan, type ThamSo, type ViThe } from './quy.ts';
import { DAY, HOUR } from './util.ts';

/** Nhiều chiến lược cùng mua bán ảo trên cùng dòng token thật, mỗi lệnh 40 USD, không đụng tiền của quỹ chính.
 *  Lệnh được ghi ngay lúc xảy ra nên không chiến lược nào biết trước kết quả. */
type ChienLuoc = { ma: string; P: Partial<ThamSo>; chon?: (r: Row) => boolean; ai?: boolean };
const RONG: Partial<ThamSo> = { chi_da_chuyen: false, liq_min: 5000, liq_max: 1e9, mc_min: 5000, mc_max: 3e6, top10_max: 100, dev_max: 100 };
export const CHIEN_LUOC: ChienLuoc[] = [
  { ma: 'dang_dung', P: {} },
  { ma: 'chot_nhanh', P: { chot1_x: 1.5, chot1_pt: 0.6, chot2_x: 3, chot2_pt: 0.3, giam_dinh: 0.3, cat_lo: 0.7, giu_gio: 2 } },
  { ma: 'cho_x5', P: { chot1_x: 5, chot1_pt: 0.5, chot2_x: 10, chot2_pt: 0.3, giam_dinh: 0.5, cat_lo: 0.4, giu_gio: 24 } },
  { ma: 'vao_som', P: { ...RONG, top10_max: 40, dev_max: 5, tuoi_max: 15, chot1_x: 2, chot1_pt: 0.5, cat_lo: 0.65, giu_gio: 4 } },
  { ma: 'chac_chan', P: { liq_min: 12000, liq_max: 1e9, mc_max: 3e6, holder_min: 200, top10_max: 25, giu_gio: 24 } },
  { ma: 'dong_tien', P: { ...RONG, mua_ban_min: 1.5, vol_liq_min: 1, giu_gio: 6 } },
  { ma: 'ai_chon', P: {}, ai: true },
  { ma: 'ngau_nhien', P: RONG, chon: r => (Math.imul(r.token_id, 2654435761) >>> 0) % 100 < 25 },
];
const CO = 40, MOI_GIO = 20, HAN = 6.5 * DAY, AI_NHIN_LAI = 50, AI_TOI_THIEU = 10;
export const DAU = { lenh: 40, hon: 2.4, tuoi: 6 * HOUR };

function vao(db: DB, cfg: Config, ma: string, P: ThamSo, r: { token_id: number; tim_id: number; gia: number; thanh_khoan: number }, at: number): boolean {
  if (db.get('SELECT 1 FROM cl_vi_the WHERE ma=? AND token_id=?', ma, r.token_id) || db.get('SELECT count(*) n FROM cl_vi_the WHERE ma=? AND mua_at>?', ma, at - HOUR)!.n >= MOI_GIO) return false;
  const k = khopMua(CO, r.gia, r.thanh_khoan, phiCua(cfg)); db.insert('cl_vi_the', { ma, token_id: r.token_id, tim_id: r.tim_id, tham_so: JSON.stringify(P), mua_at: at, gia_mua: k.gia, so_luong: k.sl, con_lai: k.sl, dinh_x: r.gia / k.gia, buoc: 0, thu_ve: 0, dang_co: khopBan(k.sl, r.gia, r.thanh_khoan, phiCua(cfg)).usd }); return true;
}
/** Gọi khi một token vừa được xét. Token bị thẩm định chặn thì không chiến lược nào được mua. */
export function dauMua(db: DB, cfg: Config, r: Row, timId: number, at: number): void {
  for (const c of CHIEN_LUOC) if (!c.ai) { const P = c.ma === 'dang_dung' ? boLoc(db, at).P : { ...BO_LOC_GOC, ...c.P }; if (quaLoc(r, P) && (!c.chon || c.chon(r))) vao(db, cfg, c.ma, P, { token_id: r.token_id, tim_id: timId, gia: r.gia, thanh_khoan: r.thanh_khoan }, at); }
}
/** AI hay cho điểm thấp đồng loạt, nên so với trung vị các lần chấm trước thay vì một ngưỡng cố định. Mua theo giá lúc AI trả lời. */
export function dauAi(db: DB, cfg: Config, timId: number, diem: number, at: number): boolean {
  const cu = db.all('SELECT ai_diem d FROM tim_token WHERE ai_diem IS NOT NULL AND id<>? ORDER BY id DESC LIMIT ?', timId, AI_NHIN_LAI).map(x => x.d as number).sort((a, b) => a - b); if (cu.length < AI_TOI_THIEU || diem <= cu[cu.length >> 1]!) return false;
  const r = db.get('SELECT m.id tim_id, g.* FROM tim_token m JOIN gia_theo_doi g ON g.token_id=m.token_id WHERE m.id=?', timId); return !!r && r.thanh_khoan >= 1000 && vao(db, cfg, 'ai_chon', boLoc(db, at).P, { token_id: r.token_id, tim_id: timId, gia: r.gia, thanh_khoan: r.thanh_khoan }, at);
}
export function dauGia(db: DB, cfg: Config, tokenId: number, gia: number, tk: number, at: number): void {
  const p = phiCua(cfg);
  for (const v of db.all('SELECT * FROM cl_vi_the WHERE token_id=? AND dong_at IS NULL', tokenId)) {
    if (at <= v.mua_at) continue; const s: ViThe = { gia: v.gia_mua, sl: v.so_luong, con: v.con_lai, dinh: v.dinh_x, buoc: v.buoc, mua_at: v.mua_at }, ls = xetBan(s, gia, tk, at, JSON.parse(v.tham_so)); let thu = v.thu_ve as number, ly = ls.at(-1)?.ly_do ?? null;
    for (const l of ls) thu += khopBan(l.sl, l.gia, tk, p).usd; if (s.con && at - v.mua_at >= HAN) { thu += khopBan(s.con, gia, tk, p).usd; s.con = 0; ly = 'het_gio'; }
    db.update('cl_vi_the', v.id, { con_lai: s.con, buoc: s.buoc, dinh_x: s.dinh, thu_ve: thu, dang_co: s.con ? khopBan(s.con, gia, tk, p).usd : 0, ...(!s.con && { dong_at: at, ly_do_ban: ly }) });
  }
}
/** Lãi mỗi lệnh gồm cả phần đang giữ tính theo giá bán ngay. Chặn trần x10 để một token may mắn không quyết định tất cả. */
export function bangDau(db: DB, now: number, tu = 0, tuoi = 0): Row[] {
  const m = new Map<string, Row[]>(CHIEN_LUOC.map(c => [c.ma, []])); for (const v of db.all('SELECT ma, thu_ve+dang_co ve, dinh_x, dong_at FROM cl_vi_the WHERE mua_at>=? AND mua_at<=?', tu, now - tuoi)) m.get(v.ma)?.push(v);
  return [...m].map(([ma, a]) => { const v = a.map(x => Math.min(9, x.ve / CO - 1)), n = v.length, tb = n ? v.reduce((s, x) => s + x, 0) / n : 0, sai = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - tb) ** 2, 0) / (n - 1) / n) : 1; return { ma, so_lenh: n, dang_giu: a.filter(x => !x.dong_at).length, lai_tb: tb, sai, thang: n ? v.filter(x => x > 0).length / n : 0, x2: a.filter(x => x.dinh_x >= 2).length, x5: a.filter(x => x.dinh_x >= 5).length }; });
}
/** Quỹ chính chỉ đổi sang chiến lược có lãi và thắng rõ bộ đang dùng trong cùng khoảng thời gian. Ngưỡng cao vì có nhiều chiến lược cùng thi. */
export function chonThang(db: DB, cfg: Config, now: number): string | null {
  if (!cfg.quy_ao.tu_toi_uu) return null; const b = boLoc(db, now), tu = db.get('SELECT tu_at t FROM bo_loc WHERE id=?', b.id)!.t, bang = bangDau(db, now, tu, DAU.tuoi), cu = bang.find(x => x.ma === 'dang_dung')!; if (cu.so_lenh < DAU.lenh) return null;
  const hon = (x: Row) => (x.lai_tb - cu.lai_tb) / Math.max(1e-9, Math.hypot(x.sai, cu.sai)), t = bang.filter(x => !['dang_dung', 'ai_chon', 'ngau_nhien'].includes(x.ma) && x.so_lenh >= DAU.lenh && x.lai_tb > 0 && hon(x) >= DAU.hon).sort((x, y) => hon(y) - hon(x))[0]; if (!t) return null;
  const pt = (v: number) => `${(v * 100).toFixed(1)}%`, ly = `Thắng ở Đấu chiến lược (${t.ma}): trung bình ${pt(t.lai_tb)} mỗi lệnh qua ${t.so_lenh} lệnh, bộ cũ ${pt(cu.lai_tb)}`;
  return db.tx(() => { db.run('UPDATE bo_loc SET den_at=? WHERE id=?', now, b.id); db.insert('bo_loc', { tu_at: now, tham_so: JSON.stringify({ ...BO_LOC_GOC, ...CHIEN_LUOC.find(c => c.ma === t.ma)!.P }), tu_id: b.id, ly_do: ly }); return ly; });
}
