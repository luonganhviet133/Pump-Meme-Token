import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import { BO_LOC_GOC, boLoc, chayLenh, khopBan, khopMua, phiCua, quaLoc, xetBan, type ThamSo, type ViThe } from './quy.ts';
import { LUAT, luatCua, type Luat } from './luat.ts';
import { gopSau, layVao, sauBan, THEO_SAU, thuCach } from './gong.ts';
import type { XuHuong } from './ngan.ts';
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
  { ma: 'ban_het_x2', P: { chot1_x: 2, chot1_pt: 1 } },
  { ma: 'ban_het_x3', P: { chot1_x: 3, chot1_pt: 1, cat_lo: 0.5, giu_gio: 24 } },
  { ma: 'thu_von', P: { chot1_x: 2, chot1_pt: 0.5, chot2_x: 10, chot2_pt: 0.3, giam_dinh: 0.65, giu_gio: 24 } },
  { ma: 'cat_lo_chat', P: { cat_lo: 0.8 } },
  { ma: 'khong_cat_lo', P: { cat_lo: 0.05, giu_gio: 24 } },
  { ma: 'nhieu_holder', P: { ...RONG, holder_min: 400 } },
  { ma: 'it_tap_trung', P: { ...RONG, top10_max: 15, dev_max: 0.1 }, chon: r => r.top10 != null },
  { ma: 'von_nho', P: { ...RONG, mc_max: 20e3 } },
  { ma: 'von_lon', P: { ...RONG, mc_min: 100e3, liq_min: 20e3 } },
  { ma: 'volume_manh', P: { ...RONG, vol_liq_min: 10 } },
  { ma: 'chin_som', P: { ...RONG }, chon: r => r.tuoi_phut >= 60 },
  { ma: 'chua_len_dex', P: { ...RONG }, chon: r => r.giai_doan !== 'da_chuyen' },
  { ma: 'ngau_nhien', P: RONG, chon: r => (Math.imul(r.token_id, 2654435761) >>> 0) % 100 < 25 },
];
/** Nhóm dài hạn thi trên token trong tầm ngắm. Mốc so sánh là mua hết mọi token trong tầm ngắm. */
type UngDai = XuHuong & { ngan: 'tuan' | 'thang'; diem: number; gio: number };
export const DAI_HAN: { ma: string; L: Luat; chon: (x: UngDai, L: Luat) => boolean }[] = [
  { ma: 'dai_tat_ca', L: LUAT.tuan, chon: () => true },
  { ma: 'dai_tuan', L: LUAT.tuan, chon: (x, L) => x.ngan === 'tuan' && x.diem >= L.diem_min! && x.gio >= 2 },
  { ma: 'dai_thang', L: LUAT.thang, chon: (x, L) => x.ngan === 'thang' && x.diem >= L.diem_min! && x.gio >= 24 },
  { ma: 'dai_diem_cao', L: LUAT.tuan, chon: x => x.diem >= 75 },
  { ma: 'dai_moi_song', L: LUAT.tuan, chon: x => x.tuoi_ngay <= 7 },
  { ma: 'dai_lau_nam', L: LUAT.thang, chon: x => x.tuoi_ngay >= 60 },
  { ma: 'dai_giam_sau', L: LUAT.tuan, chon: x => x.doi24 <= -10 && x.doi24 >= -40 && x.nguoi_mua > x.nguoi_ban },
  { ma: 'dai_dang_tang', L: LUAT.tuan, chon: x => x.doi24 >= 20 && x.doi24 <= 150 },
  { ma: 'dai_von_nho', L: LUAT.tuan, chon: x => x.von_hoa < 1e6 },
  { ma: 'dai_cho_x10', L: { ...LUAT.thang, cat_lo: 0.35, chot1_x: 10, chot1_pt: 0.5, chot2_x: 30, chot2_pt: 0.3 }, chon: () => true },
];
/** Nhóm săn x100: không cắt lỗ, giữ 30 ngày, chấp nhận mất gần hết đa số lệnh để không bán non token tăng cực mạnh. */
const GIU: Partial<ThamSo> = { ...RONG, cat_lo: 0, giu_gio: 1e6, chot1_x: 5, chot1_pt: 0.2, chot2_x: 100, chot2_pt: 0.5, giam_dinh: 0.85, giam_dinh2: 0.7 };
export const SAN_X: (ChienLuoc & { sau?: (x: number, day: number) => boolean })[] = [
  { ma: 'san_tat_ca', P: { ...GIU, chot1_x: 100, chot1_pt: 1 } },
  { ma: 'san_thu_von', P: GIU },
  { ma: 'san_bac_thang', P: { ...GIU, chot1_x: 10, chot2_x: 50, chot2_pt: 0.4 } },
  { ma: 'san_von_nho', P: { ...GIU, mc_max: 15e3 } },
  { ma: 'san_moi_ra', P: { ...GIU, tuoi_max: 10 } },
  { ma: 'san_song_sot', P: GIU, chon: r => r.tuoi_phut >= 120 },
  { ma: 'san_dong_nguoi', P: { ...GIU, holder_min: 300 } },
  { ma: 'san_sach', P: { ...GIU, top10_max: 15, dev_max: 0.1 }, chon: r => r.top10 != null },
  { ma: 'san_dong_tien', P: { ...GIU, mua_ban_min: 1.5 }, chon: r => r.mua_rong > 0 },
  { ma: 'san_volume', P: { ...GIU, vol_liq_min: 10 } },
  // Hai chiến lược cuối không mua lúc tìm thấy mà chờ đường giá sau đó: x là giá so với lúc tìm thấy, day là đáy từng chạm.
  { ma: 'san_da_tang', P: GIU, sau: x => x >= 3 },
  { ma: 'san_hoi_sinh', P: GIU, sau: (x, day) => day <= 0.3 && x >= 1 },
];
/** Vào lệnh kiểu SMC trên giá đã ghi của token mới: không mua lúc tìm thấy mà chờ, rồi mua khi giá phá đỉnh gần nhất sau khi tạo đáy cao hơn đáy trước.
 *  tk: thanh khoản tối thiểu lúc mua. tut: bán hết khi thanh khoản chỉ còn bấy nhiêu phần so với lúc mua. z: giá đổi chiều quá bao nhiêu phần thì tính là một đỉnh hoặc đáy. day: đòi đáy cao hơn. Không mua trong giờ cuối ngày vì lệnh phải đóng trước ngày mới. cho: số giờ chờ. cat: cắt lỗ dưới đáy vừa tạo. */
type LuatMeme = { z: number; day: boolean; cho: number; cat: boolean; tk?: number; tut?: number };
const SMC_P: Partial<ThamSo> = { chot1_x: 2, chot1_pt: 0.3, chot2_x: 5, chot2_pt: 0.3, giam_dinh: 0.5, giam_dinh2: 0.65, giu_gio: 1e6 };
export const SMC_MEME: { ma: string; L: LuatMeme; P: Partial<ThamSo> }[] = [
  // Bộ đầu tiên là bộ của ngăn ngày. Trên dữ liệu ngày đầu, pool càng dày kết quả càng khá cho tới 50.000 USD; mốc 40.000 nằm giữa vùng tốt và còn đủ lệnh.
  { ma: 'smc_tk40', L: { z: 0.2, day: true, cho: 2, cat: true, tk: 40000, tut: 0.7 }, P: SMC_P },
  { ma: 'smc_x2', L: { z: 0.2, day: true, cho: 2, cat: true, tk: 40000, tut: 0.7 }, P: { ...SMC_P, chot1_pt: 1 } },
  { ma: 'smc_x13', L: { z: 0.2, day: true, cho: 2, cat: true, tk: 40000, tut: 0.7 }, P: { ...SMC_P, chot1_x: 1.3, chot1_pt: 1 } },
  { ma: 'smc_khoa', L: { z: 0.2, day: true, cho: 2, cat: true, tk: 40000, tut: 0.7 }, P: { ...SMC_P, chot1_x: 1.3, chot1_pt: 0.01, chot2_x: 99, giam_dinh: 0.2 } },
  { ma: 'smc_tk50', L: { z: 0.2, day: true, cho: 2, cat: true, tk: 50000, tut: 0.7 }, P: SMC_P },
  { ma: 'smc_tk30', L: { z: 0.2, day: true, cho: 2, cat: true, tk: 30000, tut: 0.7 }, P: SMC_P },
  { ma: 'smc_day_tk', L: { z: 0.2, day: true, cho: 2, cat: true, tk: 20000, tut: 0.7 }, P: SMC_P },
  { ma: 'smc_2h', L: { z: 0.2, day: true, cho: 2, cat: true }, P: SMC_P },
  { ma: 'smc_1h', L: { z: 0.2, day: true, cho: 1, cat: true }, P: SMC_P },
  { ma: 'smc_song_lon', L: { z: 0.3, day: true, cho: 1, cat: true }, P: SMC_P },
  { ma: 'smc_pha_dinh', L: { z: 0.2, day: false, cho: 2, cat: true }, P: SMC_P },
  { ma: 'smc_khong_cat', L: { z: 0.2, day: true, cho: 2, cat: false }, P: { ...SMC_P, cat_lo: 0 } },
  { ma: 'smc_an_ngan', L: { z: 0.2, day: true, cho: 2, cat: true }, P: { ...SMC_P, chot1_x: 1.3, chot1_pt: 1 } },
];
export const TK_SMC = 8000;
const MUI = 7 * HOUR, ngayMoi = (t: number) => (Math.floor((t + MUI) / DAY) + 1) * DAY - MUI, ngayChu = (t: number) => new Date(t + MUI).toISOString().slice(0, 10);
/** Trả về vị trí phá đỉnh đầu tiên và mức cắt lỗ, chỉ dùng các giá tới lúc đó. d gồm từng bộ ba: giờ, giá, thanh khoản. */
export function tinMeme(d: ArrayLike<number>, L: LuatMeme): { i: number; sl: number } | null {
  let hi = d[1]!, lo = d[1]!, dir = 0, dinh = 0, day = 0, truoc = 0;
  for (let i = 3; i < d.length; i += 3) {
    const g = d[i + 1]!; if (dir >= 0) { if (g > hi) hi = g; else if (g < hi * (1 - L.z)) { dinh = hi; dir = -1; lo = g; } }
    if (dir <= 0) { if (g < lo) lo = g; else if (g > lo * (1 + L.z)) { truoc = day; day = lo; dir = 1; hi = g; } }
    if (dinh && day && g > dinh && (!L.day || (truoc && day > truoc)) && d[i + 2]! >= (L.tk ?? TK_SMC) && d[i]! - d[0]! >= L.cho * HOUR && ngayMoi(d[i]!) - d[i]! >= HOUR) return { i, sl: day * 0.97 };
  }
  return null;
}
/** Luật bán của một lệnh, tính theo giá và thanh khoản lúc mua. */
const luatSmc = (c: { L: LuatMeme; P: Partial<ThamSo> }, sl: number, gia: number, tk: number, cfg: Config, at: number): ThamSo => ({ ...BO_LOC_GOC, ...c.P, het_han: ngayMoi(at), ...(c.L.cat && { cat_lo: sl / khopMua(cfg.quy_ao.smc_von_lenh, gia, tk, phiCua(cfg)).gia }), ...(c.L.tut && { tk_san: tk * c.L.tut }) });
/** Bộ mà ngăn ngày mua theo: người dùng chọn, không thì hệ thống chọn, không thì bộ đầu tiên. */
export const boChinh = (db: DB): string => db.setting('smc_chon') || db.setting('smc_tu_chon') || SMC_MEME[0]!.ma;
export const TEN_SMC: Record<string, string> = { smc_tk40: 'SMC 40K', smc_x2: 'SMC 40K, bán hết x2', smc_x13: 'SMC 40K, bán hết x1.3', smc_khoa: 'SMC 40K, khóa lãi', smc_tk50: 'SMC 50K', smc_tk30: 'SMC 30K', smc_day_tk: 'SMC 20K', smc_2h: 'SMC 8K' };
/** Gọi sau khi một giá mới được lưu. Trả về luật của bộ chính nếu đúng lúc này có tín hiệu, để quỹ mua theo. */
export function dauSmc(db: DB, cfg: Config, tokenId: number, gia: number, tk: number, at: number): { tim_id: number; P: ThamSo } | null {
  const t = tk >= TK_SMC ? db.get("SELECT id, tim_at, EXISTS(SELECT 1 FROM tim_token c WHERE c.token_id=m.token_id AND c.quyet_dinh='rui_ro') chan FROM tim_token m WHERE m.token_id=? AND m.ngan='ngay' ORDER BY m.id LIMIT 1", tokenId) : null; if (!t || t.chan) return null;
  const d = db.all('SELECT at, gia, thanh_khoan tk FROM tim_gia WHERE token_id=? AND at>=? ORDER BY at', tokenId, t.tim_at).flatMap(x => [x.at, x.gia, x.tk ?? 0]); const chinh = boChinh(db); let ra = null; if (d.at(-3) !== at) return null;
  for (const c of SMC_MEME) {
    if (CHOT_SMC[c.ma] && !db.setting(`smc_bat_${c.ma}`)) db.setSetting(`smc_bat_${c.ma}`, String(at));
    const s = tinMeme(d, c.L); if (!s || s.i !== d.length - 3) continue; const P = luatSmc(c, s.sl, gia, tk, cfg, at);
    vao(db, cfg, c.ma, P, { token_id: tokenId, tim_id: t.id, gia, thanh_khoan: tk }, at, cfg.quy_ao.smc_von_lenh); db.run('UPDATE gia_theo_doi SET den_at=max(den_at,?) WHERE token_id=?', at + THEO_SAU + DAY, tokenId); if (c.ma === chinh) ra = { tim_id: t.id as number, P };
  }
  return ra;
}
/** Sổ scalping trong ngày: mỗi ngày bắt đầu lại với quy_ao.smc_von_ngay, mỗi lệnh quy_ao.smc_von_lenh, hết tiền thì bỏ qua tín hiệu. Lệnh nhỏ để ít bỏ lỡ: khi bỏ nhiều, lãi cuối ngày phụ thuộc vào việc tình cờ còn tiền đúng lúc.
 *  Chạy sổ một bộ theo từng ngày. Đánh dấu `bo` cho lệnh không vào được vì hết tiền; tiền chốt một phần chỉ quay lại sổ khi lệnh đóng hẳn. */
export function soNgay(lenh: Row[], von = 1000, co = 50): { ngay: Row[]; tuan: Row[]; thang: Row[] } {
  const nhom = new Map<string, Row[]>(); for (const v of [...lenh].sort((x, y) => x.mua_at - y.mua_at)) { const k = ngayChu(v.mua_at); (nhom.get(k) ?? nhom.set(k, []).get(k)!).push(v); }
  const ngay = [...nhom].map(([k, a]) => {
    let tien = von; const mo: Row[] = [];
    for (const v of a) { for (let i = mo.length; i--;) if (mo[i]!.dong_at && mo[i]!.dong_at <= v.mua_at) { tien += co * (1 + mo[i]!.lai); mo.splice(i, 1); } v.bo = tien < co; if (!v.bo) { tien -= co; mo.push(v); } }
    const vao = a.filter(v => !v.bo), lai = vao.reduce((s, v) => s + co * v.lai, 0); return { ngay: k, n: vao.length, thang: vao.filter(v => v.lai > 0).length, bo: a.length - vao.length, mo: vao.filter(v => !v.dong_at).length, lai, cuoi: von + lai, chot: a[0]!.mua_at >= CHOT };
  }).reverse();
  const gop = (ky: (n: string) => string) => { const m = new Map<string, Row>(); for (const x of ngay) { const k = ky(x.ngay), g = m.get(k) ?? m.set(k, { ky: k, so_ngay: 0, ngay_lai: 0, n: 0, lai: 0 }).get(k)!; g.so_ngay++; g.ngay_lai += +(x.lai > 0); g.n += x.n; g.lai += x.lai; } return [...m.values()]; };
  return { ngay, tuan: gop(n => { const t = Date.parse(n); return ngayChu(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY); }), thang: gop(n => n.slice(0, 7)) };
}
/** Hai bộ hơn kém nhau bao nhiêu mỗi ngày, chỉ tính các ngày đã xong sau lúc chốt luật. t là số lần sai số. */
export function hieuNgay(x: Row[], y: Row[], nay: string): { n: number; tb: number; t: number } {
  const lay = (a: Row[]) => new Map(a.filter(v => v.chot && v.ngay < nay).map(v => [v.ngay as string, v.lai as number])), a = lay(x), b = lay(y), d = [...new Set([...a.keys(), ...b.keys()])].map(k => (a.get(k) ?? 0) - (b.get(k) ?? 0)), n = d.length, tb = n ? d.reduce((s, v) => s + v, 0) / n : 0;
  const sai = n > 1 ? Math.sqrt(d.reduce((s, v) => s + (v - tb) ** 2, 0) / (n - 1) / n) : 0; return { n, tb, t: sai > 1e-9 ? tb / sai : 0 };
}
/** Mức cần đạt để đổi bộ. 2,5 lần sai số vì bảy bộ cùng so một lúc, chọn bộ cao nhất dễ gặp may. */
export const DOI_SMC = { ngay: 7, lenh: 30, t: 2.5 };
/** Tổng kết ngày vừa xong, mỗi ngày một lần, và đổi bộ của ngăn ngày khi có bộ hơn rõ. Người dùng đã tự chọn bộ thì chỉ tổng kết. */
export function tongKetSmc(db: DB, cfg: Config, now: number): string | null {
  const nay = ngayChu(now - HOUR / 3); if (db.setting('smc_tong_ket') === nay) return null; const qua = ngayChu(now - HOUR / 3 - DAY), x = xemSmc(db, cfg, now), ds = x.bo as Row[], dung = ds.find(b => b.ma === x.dung) ?? ds[0]!, cua = (b: Row) => b.ngay.find((v: Row) => v.ngay === qua) as Row | undefined; db.setSetting('smc_tong_ket', nay);
  const co = ds.filter(cua).sort((a, b) => cua(b)!.lai - cua(a)!.lai); if (!co.length) return null; const u = (v: number) => `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(2)} USD`, c = cua(dung), cat = (dung.lenh as Row[]).filter(v => ngayChu(v.mua_at) === qua && v.dong_at && v.lai <= 0 && v.sau), som = cat.length ? ` Trong ${cat.length} lệnh lỗ, ${cat.filter(v => v.sau.ket === 'cat_som').length} lệnh có lúc hồi về giá mua sau khi bán.` : ''; let doi = '';
  const hon = db.setting('smc_chon') || !cfg.quy_ao.tu_toi_uu ? undefined : ds.filter(b => b.ma !== dung.ma && b.so_sanh.n >= DOI_SMC.ngay && b.sau.n >= DOI_SMC.lenh && b.sau.tb > 0 && b.so_sanh.t >= DOI_SMC.t).sort((a, b) => b.so_sanh.t - a.so_sanh.t)[0];
  if (hon) { db.setSetting('smc_tu_chon', hon.ma); doi = ` Ngăn ngày chuyển sang ${TEN_SMC[hon.ma]}, hơn trung bình ${u(hon.so_sanh.tb)} mỗi ngày.`; }
  return `SMC ngày ${qua.split('-').reverse().join('/')}: ${TEN_SMC[dung.ma]} ${c ? `${u(c.lai)} qua ${c.n} lệnh` : 'không có lệnh'}. Tốt nhất ${TEN_SMC[co[0]!.ma]} ${u(cua(co[0]!)!.lai)}, kém nhất ${TEN_SMC[co.at(-1)!.ma]} ${u(cua(co.at(-1)!)!.lai)}.${som}${doi}`;
}
/** Chia lệnh theo từng yếu tố để thấy lãi lỗ đến từ đâu. */
function phanTich(a: Row[], co: number): Row[] {
  const THU = ['0 đến 6 giờ', '6 đến 12 giờ', '12 đến 18 giờ', '18 đến 24 giờ', 'dưới $20K', '$20K đến $40K', '$40K đến $60K', 'từ $60K', '2 đến 3 giờ', '3 đến 6 giờ', 'từ 6 giờ', 'dưới 30%', '30% đến 50%', 'từ 50%'];
  const gio = (v: Row) => Math.floor(((v.mua_at + MUI) % DAY) / HOUR / 6), khoang = (v: number, m: [number, string][]) => m.find(x => v < x[0])![1];
  const YEU: [string, (v: Row) => string][] = [['ly_do', v => (v.dong_at ? v.ly_do_ban : 'dang_giu')], ['gio', v => ['0 đến 6 giờ', '6 đến 12 giờ', '12 đến 18 giờ', '18 đến 24 giờ'][gio(v)]!], ['chain', v => v.chain], ['tk', v => khoang(v.tk ?? 0, [[20000, 'dưới $20K'], [40000, '$20K đến $40K'], [60000, '$40K đến $60K'], [Infinity, 'từ $60K']])], ['cho', v => khoang(v.cho / HOUR, [[3, '2 đến 3 giờ'], [6, '3 đến 6 giờ'], [Infinity, 'từ 6 giờ']])], ['cat', v => khoang(1 - v.cat, [[0.3, 'dưới 30%'], [0.5, '30% đến 50%'], [Infinity, 'từ 50%']])]];
  return YEU.flatMap(([yeu, f]) => { const m = new Map<string, Row[]>(); for (const v of a) { const k = f(v); (m.get(k) ?? m.set(k, []).get(k)!).push(v); } return [...m].map(([ten, x]) => ({ yeu, ten, n: x.length, thang: x.filter(v => v.lai > 0).length, lai: co * x.reduce((s, v) => s + v.lai, 0) })).sort((x, y) => THU.indexOf(x.ten) - THU.indexOf(y.ten) || y.n - x.n); });
}
/** Đường giá tới 7 ngày sau lệnh cuối của các token có lệnh gần đây, rút gọn nhưng giữ đúng điểm mua và điểm bán. Dạng [giờ đầu, phút, giá, phút, giá...]. */
function duongGia(db: DB, lenh: Row[]): Record<string, number[]> {
  const giu = new Map<number, Set<number>>(); for (const v of [...lenh].sort((a, b) => b.mua_at - a.mua_at)) { if (!giu.has(v.token_id)) { if (giu.size >= 60) continue; giu.set(v.token_id, new Set()); } giu.get(v.token_id)!.add(v.mua_at); if (v.dong_at) giu.get(v.token_id)!.add(v.dong_at); }
  return Object.fromEntries([...giu].map(([id, moc]) => { const het = ngayMoi(Math.max(...moc) - 1) + HOUR / 2, cuoi = Math.max(...moc) + THEO_SAU, d = db.all('SELECT at, gia FROM tim_gia WHERE token_id=? AND at BETWEEN ? AND ? ORDER BY at', id, Math.min(...moc) - 4 * HOUR, cuoi), k = d.findIndex(x => x.at > het), n1 = k < 0 ? d.length : k, b1 = Math.max(1, Math.ceil(n1 / 60)), b2 = Math.max(1, Math.ceil((d.length - n1) / 60)), t0 = d[0]?.at ?? 0; return [id, [t0, ...d.filter((x, i) => i % (i < n1 ? b1 : b2) === 0 || i === d.length - 1 || moc.has(x.at)).flatMap(x => [Math.round((x.at - t0) / 6e3) / 10, Number(x.gia.toPrecision(4))])]]; }));
}
/** Lúc luật được chốt. Lệnh trước mốc này nằm trong dữ liệu đã dùng để chọn luật nên đẹp hơn thực tế; chỉ lệnh sau mốc mới là bằng chứng. */
const CHOT = Date.UTC(2026, 11, 28, 17);
export const CHOT_SMC: Record<string, number> = Object.fromEntries(['smc_2h', 'smc_day_tk', 'smc_tk30', 'smc_tk40', 'smc_tk50', 'smc_x2', 'smc_x13', 'smc_khoa'].map(m => [m, CHOT]));
/** Từng lệnh của các bộ SMC khác nhau ở mốc thanh khoản: phần trước khi app chạy luật này được tính lại trên giá đã ghi, phần sau lấy từ sổ thi đấu. */
export function xemSmc(db: DB, cfg: Config, now: number): Row {
  const p = phiCua(cfg), co = cfg.quy_ao.smc_von_lenh, ten = 't.symbol, t.chain, t.address', ds = SMC_MEME.filter(c => CHOT_SMC[c.ma]), lenh: Record<string, Row[]> = Object.fromEntries(ds.map(c => [c.ma, []])), noi = Object.fromEntries(ds.map(c => [c.ma, Number(db.setting(`smc_bat_${c.ma}`) ?? now)])) as Record<string, number>, tu = Math.min(...Object.values(noi)), den = Math.max(...Object.values(noi));
  const ms = db.all(`SELECT m.token_id, m.tim_at, ${ten} FROM tim_token m JOIN tokens t ON t.id=m.token_id WHERE m.ngan='ngay' AND m.tim_at<? AND m.id=(SELECT min(x.id) FROM tim_token x WHERE x.token_id=m.token_id AND x.ngan='ngay') AND NOT EXISTS(SELECT 1 FROM tim_token c WHERE c.token_id=m.token_id AND c.quyet_dinh='rui_ro')`, den);
  for (const { tim_at, ...m } of ms) {
    const d = Float64Array.from(db.all('SELECT at, gia, thanh_khoan tk FROM tim_gia WHERE token_id=? AND at>=? ORDER BY at', m.token_id, tim_at).flatMap(x => [x.at, x.gia, x.tk ?? 0])); if (d.length < 9) continue;
    for (const c of ds) {
      const s = tinMeme(d, c.L); if (!s || d[s.i]! >= noi[c.ma]!) continue; const at = d[s.i]!, gia = d[s.i + 1]!, tk = d[s.i + 2]!, P = luatSmc(c, s.sl, gia, tk, cfg, at), x = chayLenh({ gia, thanh_khoan: tk, tim_at: at, duong: d }, P, p, Infinity, co);
      lenh[c.ma]!.push({ ...m, mua_at: at, cho: at - tim_at, tk, cat: P.cat_lo, gia: khopMua(co, gia, tk, p).gia, dinh_x: x.x, lai: x.r - 1, dong_at: x.dong_at, ly_do_ban: x.ly_do, that: false });
    }
  }
  for (const v of db.all(`SELECT v.ma, v.token_id, v.mua_at, v.dong_at, v.ly_do_ban, v.dinh_x, v.gia_mua gia, v.tham_so, (v.thu_ve+v.dang_co)/v.von ve, m.tim_at, (SELECT g.thanh_khoan FROM tim_gia g WHERE g.token_id=v.token_id AND g.at=v.mua_at) tk, ${ten} FROM cl_vi_the v JOIN tokens t ON t.id=v.token_id JOIN tim_token m ON m.id=v.tim_id WHERE v.ma IN (${ds.map(() => '?').join()}) AND v.mua_at>=?`, ...ds.map(c => c.ma), tu)) {
    const { ma, tham_so, ve, tim_at, ...o } = v; if (v.mua_at < noi[ma]!) continue; lenh[ma]!.push({ ...o, cho: v.mua_at - tim_at, cat: JSON.parse(tham_so).cat_lo, lai: ve - 1, that: true });
  }
  const tb = (a: Row[]) => (a.length ? a.reduce((s, x) => s + Math.min(9, x.lai), 0) / a.length : null), gon = (a: Row[]) => ({ n: a.length, tb: tb(a), thang: a.filter(x => x.lai > 0).length });
  // Giá vẫn được đo sau khi bán, nên mỗi lệnh có thêm phần "nếu giữ tiếp" và được thử lại với các cách thoát khác.
  const duong = new Map<number, Float64Array>(), docD = (id: number) => duong.get(id) ?? duong.set(id, Float64Array.from(db.all('SELECT at, gia, thanh_khoan tk FROM tim_gia WHERE token_id=? ORDER BY at', id).flatMap(x => [x.at, x.gia, x.tk ?? 0]))).get(id)!, thu: Record<string, Row[]> = {};
  for (const c of ds) {
    const a = lenh[c.ma]!.sort((x, y) => y.mua_at - x.mua_at).slice(0, 200), vs = a.flatMap(v => { const w = layVao(docD(v.token_id), v.mua_at); if (!w) return []; if (v.dong_at) v.sau = sauBan(w, v.dong_at, v.lai, p, co, now); return [{ khoa: `${c.ma}|${v.token_id}|${v.mua_at}`, v: w, P: { ...luatSmc(c, 0, w.gia, w.tk, cfg, v.mua_at), cat_lo: v.cat } }]; });
    thu[c.ma] = thuCach(vs, p, co, now);
  }
  const nay = ngayChu(now), dung = boChinh(db), so = Object.fromEntries(ds.map(c => [c.ma, soNgay(lenh[c.ma]!, cfg.quy_ao.smc_von_ngay, co)]));
  return { hom_nay: nay, von_ngay: cfg.quy_ao.smc_von_ngay, von_lenh: co, dung, tu_chon: !db.setting('smc_chon'), can: DOI_SMC, duong: duongGia(db, Object.values(lenh).flat()), bo: ds.map(c => {
    const a = lenh[c.ma]!.sort((x, y) => y.mua_at - x.mua_at), sau = a.filter(x => x.mua_at >= CHOT_SMC[c.ma]!), v = a.filter(x => !x.bo), lai = v.filter(x => x.lai > 0), lo = v.filter(x => x.lai <= 0), cong = (y: Row[]) => y.reduce((s, x) => s + x.lai, 0);
    return { ma: c.ma, tk: c.L.tk ?? TK_SMC, chot: CHOT_SMC[c.ma], P: { chot1_x: c.P.chot1_x, chot1_pt: c.P.chot1_pt, chot2_x: c.P.chot2_x }, tat: gon(a), bo_nhat: tb([...a].sort((x, y) => y.lai - x.lai).slice(1)), sau: gon(sau), ...so[c.ma]!, so_sanh: hieuNgay(so[c.ma]!.ngay, so[dung]?.ngay ?? [], nay),
      chi_so: { tb_lai: lai.length ? cong(lai) / lai.length : null, tb_lo: lo.length ? cong(lo) / lo.length : null, he_so: lo.length && cong(lo) ? cong(lai) / -cong(lo) : null, giu: v.length ? v.reduce((s, x) => s + (x.dong_at ?? now) - x.mua_at, 0) / v.length : null }, phan_tich: phanTich(v, co), sau_ban: gopSau(a), thu: thu[c.ma], lenh: a.slice(0, 200) };
  }) };
}
const SAN = new Set(SAN_X.map(c => c.ma)), nhomCua = (ma: string) => (SAN.has(ma) ? 'san' : DAI.has(ma) ? 'dai' : 'ngay');
/** Hai chiến lược này luôn đi theo luật đang dùng của ngăn. */
const luatDai = (db: DB, c: { ma: string; L: Luat }) => (c.ma === 'dai_tuan' ? luatCua(db, 'tuan') : c.ma === 'dai_thang' ? luatCua(db, 'thang') : c.L);
const DAI = new Set(DAI_HAN.map(c => c.ma)), MOC: Record<string, string> = { ngay: 'ngau_nhien', dai: 'dai_tat_ca', san: 'san_tat_ca' };
const CO = 40, MOI_GIO = 20, MOI_GIO_SAN = 10, HAN = 6.5 * DAY, HAN_DAI = 29.5 * DAY, AI_NHIN_LAI = 50, AI_TOI_THIEU = 10;
export const DAU = { lenh: 40, hon: 3, tuoi: 6 * HOUR };

function vao(db: DB, cfg: Config, ma: string, P: ThamSo | Luat, r: { token_id: number; tim_id: number; gia: number; thanh_khoan: number; dau_hieu?: Row }, at: number, von = CO): boolean {
  if (db.get('SELECT 1 FROM cl_vi_the WHERE ma=? AND token_id=?', ma, r.token_id) || db.get('SELECT count(*) n FROM cl_vi_the WHERE ma=? AND mua_at>?', ma, at - HOUR)!.n >= (SAN.has(ma) ? MOI_GIO_SAN : MOI_GIO)) return false;
  if (SAN.has(ma)) db.run('UPDATE gia_theo_doi SET den_at=max(den_at,?) WHERE token_id=?', at + 30 * DAY, r.token_id);
  const k = khopMua(von, r.gia, r.thanh_khoan, phiCua(cfg)); db.insert('cl_vi_the', { ma, von, token_id: r.token_id, tim_id: r.tim_id, tham_so: JSON.stringify(P), dau_hieu: r.dau_hieu ? JSON.stringify(r.dau_hieu) : null, mua_at: at, gia_mua: k.gia, so_luong: k.sl, con_lai: k.sl, dinh_x: r.gia / k.gia, buoc: 0, thu_ve: 0, dang_co: khopBan(k.sl, r.gia, r.thanh_khoan, phiCua(cfg)).usd }); return true;
}
/** Chiến lược do bước tối ưu mỗi ngày sinh ra, mã `m` kèm số. Chúng chỉ mua token mới, nên không thể ăn gian bằng dữ liệu đã học. */
const thachDau = (db: DB) => db.all('SELECT * FROM thach_dau WHERE ket_at IS NULL ORDER BY id').map(t => ({ ma: `m${t.id}`, P: JSON.parse(t.tham_so) as ThamSo, tao_at: t.tao_at as number }));
const dangThi = (db: DB): ChienLuoc[] => [...CHIEN_LUOC, ...thachDau(db)];
export const TOI_DA_THACH_DAU = 10;
export function taoThachDau(db: DB, P: ThamSo, now: number): number | null {
  const ts = JSON.stringify(P), ket = (ma: string) => db.run('UPDATE thach_dau SET ket_at=? WHERE id=?', now, Number(ma.slice(1))); if (db.all('SELECT tham_so FROM thach_dau').some(t => t.tham_so === ts)) return null;
  const du = bangDau(db, now, 0, DAU.tuoi).filter(x => x.moi && x.so_lenh >= DAU.lenh); for (const x of du) if (x.z !== null && x.z < 0) ket(x.ma);
  if (thachDau(db).length >= TOI_DA_THACH_DAU) { const con = new Set(thachDau(db).map(t => t.ma)), kem = du.filter(x => con.has(x.ma)).sort((a, b) => a.lai_tb - b.lai_tb)[0]; if (!kem) return null; ket(kem.ma); }
  return db.insert('thach_dau', { tao_at: now, tham_so: ts, ly_do: 'Tốt nhất trên phần dữ liệu học' }).id;
}
/** Gọi khi một token vừa được xét. Token bị thẩm định chặn thì không chiến lược nào được mua. */
export function dauMua(db: DB, cfg: Config, r: Row, timId: number, at: number): void {
  for (const c of [...dangThi(db), ...SAN_X.filter(c => !c.sau)]) if (!c.ai) { const P = c.ma === 'dang_dung' ? boLoc(db, at).P : { ...BO_LOC_GOC, ...c.P }; if (quaLoc(r, P) && (!c.chon || c.chon(r))) vao(db, cfg, c.ma, P, { token_id: r.token_id, tim_id: timId, gia: r.gia, thanh_khoan: r.thanh_khoan }, at); }
}
/** Những chiến lược dài hạn muốn mua token này mà chưa mua. */
export const muonDai = (db: DB, tokenId: number, x: UngDai) => { const da = new Set(db.all('SELECT ma FROM cl_vi_the WHERE token_id=?', tokenId).map(v => v.ma)); return DAI_HAN.filter(c => !da.has(c.ma) && c.chon(x, luatDai(db, c))); };
export function dauDai(db: DB, cfg: Config, tokenId: number, x: UngDai, gia: number, tk: number, at: number): number { const { address: _a, symbol: _s, name: _n, ...so } = x, dau_hieu = { ...so, gia_mua: gia, tk_mua: tk }; let k = 0; for (const c of muonDai(db, tokenId, x)) if (vao(db, cfg, c.ma, luatDai(db, c), { token_id: tokenId, tim_id: 0, gia, thanh_khoan: tk, dau_hieu }, at)) k++; return k; }
/** AI hay cho điểm thấp đồng loạt, nên so với trung vị các lần chấm trước thay vì một ngưỡng cố định. Mua theo giá lúc AI trả lời. */
export function dauAi(db: DB, cfg: Config, timId: number, diem: number, at: number): boolean {
  const cu = db.all('SELECT ai_diem d FROM tim_token WHERE ai_diem IS NOT NULL AND id<>? ORDER BY id DESC LIMIT ?', timId, AI_NHIN_LAI).map(x => x.d as number).sort((a, b) => a - b); if (cu.length < AI_TOI_THIEU || diem <= cu[cu.length >> 1]!) return false;
  const r = db.get('SELECT m.id tim_id, g.* FROM tim_token m JOIN gia_theo_doi g ON g.token_id=m.token_id WHERE m.id=?', timId); return !!r && r.thanh_khoan >= 1000 && vao(db, cfg, 'ai_chon', boLoc(db, at).P, { token_id: r.token_id, tim_id: timId, gia: r.gia, thanh_khoan: r.thanh_khoan }, at);
}
export function dauGia(db: DB, cfg: Config, tokenId: number, gia: number, tk: number, at: number): void {
  const p = phiCua(cfg), t = tk >= 5000 ? db.get("SELECT id, gia, (SELECT min(day_x*gia) FROM tim_token d WHERE d.token_id=m.token_id AND d.ngan='ngay') day, EXISTS(SELECT 1 FROM tim_token c WHERE c.token_id=m.token_id AND c.quyet_dinh='rui_ro') chan FROM tim_token m WHERE m.token_id=? AND m.ngan='ngay' ORDER BY m.id LIMIT 1", tokenId) : null;
  if (t && !t.chan) for (const c of SAN_X) if (c.sau?.(gia / t.gia, t.day / t.gia)) vao(db, cfg, c.ma, { ...BO_LOC_GOC, ...c.P }, { token_id: tokenId, tim_id: t.id, gia, thanh_khoan: tk }, at);
  for (const v of db.all('SELECT * FROM cl_vi_the WHERE token_id=? AND dong_at IS NULL', tokenId)) {
    if (at <= v.mua_at) continue; const s: ViThe = { gia: v.gia_mua, sl: v.so_luong, con: v.con_lai, dinh: v.dinh_x, buoc: v.buoc, mua_at: v.mua_at }, ls = xetBan(s, gia, tk, at, JSON.parse(v.tham_so)); let thu = v.thu_ve as number, ly = ls.at(-1)?.ly_do ?? null;
    for (const l of ls) thu += khopBan(l.sl, l.gia, tk, p).usd; if (s.con && at - v.mua_at >= (nhomCua(v.ma) === 'ngay' ? HAN : HAN_DAI)) { thu += khopBan(s.con, gia, tk, p).usd; s.con = 0; ly = 'het_gio'; }
    db.update('cl_vi_the', v.id, { con_lai: s.con, buoc: s.buoc, dinh_x: s.dinh, thu_ve: thu, dang_co: s.con ? khopBan(s.con, gia, tk, p).usd : 0, ...(!s.con && { dong_at: at, ly_do_ban: ly }) });
  }
}
/** Bảy điều kiện một chiến lược phải qua trước khi kết quả trên giấy đáng tin. Ngưỡng z cao vì thử hàng chục chiến lược cùng lúc thì luôn có cái thắng nhờ may. */
export const KIEM = { ngay: { lenh: 100, tuoi: 12 * HOUR }, dai: { lenh: 40, tuoi: 7 * DAY }, san: { lenh: 500, tuoi: 14 * DAY }, so_ngay: 28, z: 3, phi_them: 0.03 };
const tk = (v: number[]) => { const n = v.length, tb = n ? v.reduce((s, x) => s + x, 0) / n : 0; return { n, tb, sai: n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - tb) ** 2, 0) / (n - 1) / n) : 1 }; };
/** Lãi mỗi lệnh gồm cả phần đang giữ tính theo giá bán ngay. Chặn trần x10 để một token may mắn không quyết định tất cả; riêng nhóm săn x100 tính đủ, vì token hiếm đó chính là thứ cần đo. */
export function bangDau(db: DB, now: number, tu = 0, tuoi = 0): Row[] {
  const m = new Map<string, Row[]>([...dangThi(db), ...SMC_MEME, ...DAI_HAN, ...SAN_X].map(c => [c.ma, []])), moi = new Map(thachDau(db).map(t => [t.ma, t])); for (const v of db.all('SELECT ma, mua_at, (thu_ve+dang_co)*40/von ve, dinh_x, dong_at FROM cl_vi_the WHERE mua_at>=? AND mua_at<=? ORDER BY mua_at, id', tu, now - tuoi)) m.get(v.ma)?.push(v);
  // Chỉ xét theo tuổi lệnh: nếu tính cả lệnh đóng sớm thì các lệnh lỗ nhanh sẽ vào sổ trước và kéo lệch kết quả.
  const chin = (ma: string) => (m.get(ma) ?? []).filter(x => now - x.mua_at >= KIEM[nhomCua(ma)].tuoi);
  return [...m].map(([ma, a]) => {
    const nhom = nhomCua(ma), lai = (a: Row[]) => a.map(x => Math.min(nhom === 'san' ? Infinity : 9, x.ve / CO - 1)), la_moc = MOC[nhom] === ma, t = tk(lai(a)), v = lai(a), c = chin(ma), lc = lai(c), tc = tk(lc), dau = c[0]?.mua_at ?? now, mo = tk(lai(chin(MOC[nhom]!).filter(x => x.mua_at >= dau - HOUR))), K = KIEM[nhom], z = tc.n > 1 && mo.n > 1 ? (tc.tb - mo.tb) / Math.max(1e-9, Math.hypot(tc.sai, mo.sai)) : null;
    const cuoi = c.at(-1)?.mua_at ?? now, giua = (dau + cuoi) / 2, nua = [tk(lai(c.filter(x => x.mua_at < giua))), tk(lai(c.filter(x => x.mua_at >= giua)))], bo = [...lc].sort((x, y) => y - x).slice(nhom === 'san' ? 1 : Math.max(3, Math.ceil(lc.length * 0.05))), them = tk(lc.map(x => (x + 1) * (1 - KIEM.phi_them) ** 2 - 1));
    let tong = 0, dinh = 0, sut = 0; for (const x of lc) { tong += x; dinh = Math.max(dinh, tong); sut = Math.max(sut, dinh - tong); }
    const kiem = [['du_lenh', tc.n >= K.lenh, tc.n], ['du_ngay', now - dau >= KIEM.so_ngay * DAY && c.length > 0, c.length ? (now - dau) / DAY : 0], ['co_lai', tc.n > 1 && tc.tb - 2 * tc.sai > 0, tc.tb - 2 * tc.sai], ['hon_moc', !la_moc && z !== null && z >= KIEM.z, z], ['hai_nua', nua.every(x => x.n >= 10 && x.tb > 0), Math.min(nua[0]!.tb, nua[1]!.tb)], ['khong_nho_may', bo.length >= 10 && tk(bo).tb > 0, tk(bo).tb], ['chiu_phi', tc.n > 1 && them.tb > 0, them.tb]].map(([k, dat, gia_tri]) => ({ ma: k, dat, gia_tri }));
    return { ma, nhom, la_moc, ...(moi.has(ma) && { moi: true, tao_at: moi.get(ma)!.tao_at, tham_so: moi.get(ma)!.P }), so_lenh: t.n, dang_giu: a.filter(x => !x.dong_at).length, lai_tb: t.tb, sai: t.sai, thang: t.n ? v.filter(x => x > 0).length / t.n : 0, x2: a.filter(x => x.dinh_x >= 2).length, x5: a.filter(x => x.dinh_x >= 5).length, x10: a.filter(x => x.dinh_x >= 10).length, x100: a.filter(x => x.dinh_x >= 100).length, da_chin: tc.n, sut_max: sut, z, kiem, so_dat: kiem.filter(k => k.dat).length };
  });
}
/** Bao nhiêu token mua bừa lên được từng mốc, và cần bao nhiêu để hòa vốn nếu bán hết đúng mốc đó. `tren` là mức cao nhất còn hợp lý với độ tin cậy 95%. */
export function doDuoi(db: DB, cfg: Config, now: number): Row[] {
  const a = db.all("SELECT dinh_x d, mua_at, (thu_ve+dang_co)/? v FROM cl_vi_the WHERE ma='san_tat_ca'", CO), n = a.length, p = phiCua(cfg), z = 1.96;
  return [10, 20, 50, 100].map(m => {
    // Lệnh mới mua chưa kịp lỗ, nên phần còn lại chỉ lấy từ lệnh đủ 14 ngày. Chưa có lệnh nào đủ tuổi thì coi như mất hết.
    const co = a.filter(x => x.d >= m).length, truot = a.filter(x => x.d < m && now - x.mua_at >= KIEM.san.tuoi), q = n ? co / n : 0, L = truot.length ? truot.reduce((s, x) => s + x.v, 0) / truot.length : 0, W = m * (1 - p.phi) * (1 - p.truot), can = L >= 1 ? 0 : (1 - L) / (W - L);
    return { moc: m, n, co, ty_le: q, tren: n ? (q + z * z / (2 * n) + z * Math.sqrt(q * (1 - q) / n + z * z / (4 * n * n))) / (1 + z * z / n) : 1, can };
  });
}
/** Chỉ những chiến lược diễn đạt trọn vẹn bằng ngưỡng mới chép được sang ngăn ngày. */
const doiDuoc = (db: DB, ma: string) => ma !== 'dang_dung' && dangThi(db).some(c => c.ma === ma && !c.chon && !c.ai);
/** Quỹ chính chỉ đổi sang chiến lược có lãi và thắng rõ bộ đang dùng trong cùng khoảng thời gian. Ngưỡng cao vì có nhiều chiến lược cùng thi. */
export function chonThang(db: DB, cfg: Config, now: number): string | null {
  if (!cfg.quy_ao.tu_toi_uu) return null; const b = boLoc(db, now), tu = db.get('SELECT tu_at t FROM bo_loc WHERE id=?', b.id)!.t, bang = bangDau(db, now, tu, DAU.tuoi), cu = bang.find(x => x.ma === 'dang_dung')!; if (cu.so_lenh < DAU.lenh) return null;
  // Chiến lược sinh sau chỉ được so với bộ đang dùng trong khoảng cùng thi.
  const hon = (x: Row) => { const c = x.tao_at > tu ? bangDau(db, now, x.tao_at, DAU.tuoi).find(y => y.ma === 'dang_dung')! : cu; return c.so_lenh < DAU.lenh ? 0 : (x.lai_tb - c.lai_tb) / Math.max(1e-9, Math.hypot(x.sai, c.sai)); }, t = bang.filter(x => doiDuoc(db, x.ma) && x.so_lenh >= DAU.lenh && x.lai_tb > 0 && hon(x) >= DAU.hon).sort((x, y) => hon(y) - hon(x))[0]; if (!t) return null;
  const pt = (v: number) => `${(v * 100).toFixed(1)}%`, ly = `Thắng ở Đấu chiến lược (${t.ma}): trung bình ${pt(t.lai_tb)} mỗi lệnh qua ${t.so_lenh} lệnh, bộ cũ ${pt(cu.lai_tb)}`;
  return db.tx(() => { db.run('UPDATE bo_loc SET den_at=? WHERE id=?', now, b.id); db.insert('bo_loc', { tu_at: now, tham_so: JSON.stringify({ ...BO_LOC_GOC, ...dangThi(db).find(c => c.ma === t.ma)!.P }), tu_id: b.id, ly_do: ly }); return ly; });
}
