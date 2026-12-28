import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import { credibleLiquidity, fetchTokens } from './adapters/dex.ts';
import { bangDau, dauGia, dauSmc, doDuoi, dauMua, taoThachDau, xemSmc } from './dau-loai.ts';
import { CAC_NGAN, LUAT, luatCua, moNgan, MUC_TIEU, NGUNG_LO, thuNgan, xemDau, xemNgan, type Luat, type Ngan } from './ngan.ts';
import { ghiViec, type HoiRuiRo } from './tac-tu.ts';
import { DAY, HOUR, MIN, normAddr, type Chain } from './util.ts';

/** Quỹ ảo: chỉ tính toán trên giấy bằng giá thật. Không có ví, không gửi lệnh nào ra ngoài. */
export type ThamSo = {
  chi_da_chuyen: boolean; liq_min: number; liq_max: number; mc_min: number; mc_max: number; holder_min: number; top10_max: number; dev_max: number; tuoi_max: number; mua_ban_min: number; vol_liq_min: number;
  cat_lo: number; chot1_x: number; chot1_pt: number; chot2_x: number; chot2_pt: number; giam_dinh: number; giam_dinh2: number; giu_gio: number; co_lenh: number; toi_da_vi_the: number; moi_gio: number;
  /** Bán hết khi thanh khoản xuống dưới số USD này, trước khi pool cạn tới mức không thoát được. */ tk_san?: number;
};
/** Điểm khởi đầu, chọn từ khoảng hai giờ dữ liệu đầu tiên. Bước tối ưu mỗi ngày thay dần các số này. */
export const BO_LOC_GOC: ThamSo = {
  chi_da_chuyen: true, liq_min: 8000, liq_max: 40000, mc_min: 10000, mc_max: 100000, holder_min: 20, top10_max: 50, dev_max: 2, tuoi_max: 1440, mua_ban_min: 0, vol_liq_min: 0,
  cat_lo: 0.55, chot1_x: 2, chot1_pt: 0.5, chot2_x: 3, chot2_pt: 0.3, giam_dinh: 0.45, giam_dinh2: 0.65, giu_gio: 12, co_lenh: 0.08, toi_da_vi_the: 12, moi_gio: 3,
};
/** Các giá trị được thử khi tối ưu. Cỡ lệnh, số vị thế và số lệnh mỗi giờ giữ cố định để không tăng rủi ro một cách âm thầm. */
const LUOI: Partial<Record<keyof ThamSo, (number | boolean)[]>> = {
  chi_da_chuyen: [true, false], liq_min: [5000, 8000, 12000, 20000], liq_max: [20000, 40000, 100000, 1e9], mc_min: [5000, 10000, 15000, 25000], mc_max: [40000, 100000, 300000, 3e6], holder_min: [20, 50, 100, 200, 400], top10_max: [20, 25, 30, 40, 50], dev_max: [0.1, 2, 5, 100],
  tuoi_max: [5, 15, 60, 240, 1440], mua_ban_min: [0, 1, 1.2, 1.5, 2], vol_liq_min: [0, 1, 3, 10], cat_lo: [0.3, 0.4, 0.5, 0.55, 0.65, 0.75, 0.85], chot1_x: [1.3, 1.5, 2, 3, 5], chot1_pt: [0.2, 0.35, 0.5, 0.75, 1], chot2_x: [2, 3, 5, 8, 15], chot2_pt: [0.2, 0.3, 0.5], giam_dinh: [0.2, 0.3, 0.45, 0.6], giam_dinh2: [0.3, 0.45, 0.65, 0.8], giu_gio: [1, 2, 6, 12, 24],
};
export const RONG = { liq: 5000, mc: 5000, mc_max: 3e6, holder: 20, tuoi: 1440 }, BAC = [5000, 8000, 12000, 20000, 40000];
const THEO_DOI = 7 * DAY, n = (v: unknown) => (v == null ? null : Number(v));

// ---- Khớp lệnh ảo ----
export type Phi = { phi: number; truot: number };
export const phiCua = (cfg: Config): Phi => ({ phi: cfg.quy_ao.phi_phan_tram / 100, truot: cfg.quy_ao.truot_gia_phan_tram / 100 });
/** Lệnh càng lớn so với pool thì giá càng xấu: nửa thanh khoản là phía quote của pool x*y=k. */
export function khopMua(tien: number, gia: number, tk: number, p: Phi): { gia: number; sl: number; phi: number } { const phi = tien * p.phi, net = tien - phi, g = gia * (1 + net / Math.max(1, tk / 2)) * (1 + p.truot); return { gia: g, sl: net / g, phi }; }
export function khopBan(sl: number, gia: number, tk: number, p: Phi): { gia: number; usd: number; phi: number } {
  const v = sl * gia, tho = tk > 0 ? v / (1 + v / (tk / 2)) * (1 - p.truot) : 0; return { gia: sl > 0 ? tho / sl : 0, usd: tho * (1 - p.phi), phi: tho * p.phi };
}
export type ViThe = { gia: number; sl: number; con: number; dinh: number; buoc: number; mua_at: number };
export type LenhBan = { sl: number; gia: number; ly_do: string; het: boolean };
/** Luật bán dùng chung cho quỹ đang chạy và cho phép thử lại, nên hai bên không lệch nhau. */
export function xetBan(v: ViThe, gia: number, tk: number, at: number, P: ThamSo | Luat): LenhBan[] {
  const out: LenhBan[] = [], x = gia / v.gia;
  const ban = (sl: number, g: number, ly_do: string) => { sl = Math.min(sl, v.con); if (sl > 0) { v.con -= sl; if (v.con < v.sl * 1e-9) v.con = 0; out.push({ sl, gia: g, ly_do, het: v.con === 0 }); } };
  if (tk < 1000) { ban(v.con, gia, 'mat_thanh_khoan'); return out; }
  v.dinh = Math.max(v.dinh, x); // đỉnh chỉ tính khi còn bán được
  // Lệnh chốt lời là lệnh chờ: khớp đúng giá mốc, không hưởng phần giá vọt qua mốc giữa hai lần đo.
  if (v.buoc < 1 && x >= P.chot1_x) { v.buoc = 1; ban(v.sl * P.chot1_pt, v.gia * P.chot1_x, 'chot_lan_1'); }
  if (v.buoc === 1 && x >= P.chot2_x) { v.buoc = 2; ban(v.sl * P.chot2_pt, v.gia * P.chot2_x, 'chot_lan_2'); }
  if (v.buoc < 1 && x <= P.cat_lo) ban(v.con, gia, 'cat_lo');
  // Sau lần chốt thứ hai vốn đã về, phần còn lại được chịu giảm sâu hơn để chờ x lớn.
  else if (v.buoc >= 1 && x <= v.dinh * (1 - (v.buoc >= 2 ? P.giam_dinh2 ?? P.giam_dinh : P.giam_dinh))) ban(v.con, gia, 'giam_tu_dinh');
  // Chỉ bỏ lệnh ì ạch. Lệnh đã qua mốc chốt đầu thì để chạy tiếp theo luật giảm từ đỉnh.
  else if (v.buoc < 1 && at - v.mua_at >= P.giu_gio * HOUR) ban(v.con, gia, 'het_gio');
  // Pool đang bị rút: thoát lúc còn thoát được. Dòng ban ở trên đã về 0 thì lệnh này không làm gì.
  if ('tk_san' in P && P.tk_san && tk < P.tk_san) ban(v.con, gia, 'tut_thanh_khoan');
  return out;
}

// ---- Bộ lọc ----
export const TEN: Record<string, string> = { giai_doan: 'Giai đoạn', liq: 'Thanh khoản', mc: 'Vốn hóa', holder: 'Holder', top10: 'Top 10 nắm giữ', dev: 'Ví dev nắm giữ', tuoi: 'Tuổi', mua_ban: 'Lệnh mua trên lệnh bán', vol_liq: 'Volume trên thanh khoản' };
export function xetLoc(r: Row, P: ThamSo): { dat: boolean; ly_do: Row[] } {
  const ly_do: Row[] = [], a = (ma: string, v: number | null, op: '>=' | '<=', lim: number, thieuOk = false) => { ly_do.push({ ma, gia_tri: v, op, nguong: lim, dat: v === null ? thieuOk : op === '>=' ? v >= lim : v <= lim }); };
  if (P.chi_da_chuyen) ly_do.push({ ma: 'giai_doan', gia_tri: r.giai_doan, op: '=', nguong: 'da_chuyen', dat: r.giai_doan === 'da_chuyen' });
  a('liq', r.thanh_khoan, '>=', P.liq_min); a('liq', r.thanh_khoan, '<=', P.liq_max); a('mc', r.von_hoa, '>=', P.mc_min); a('mc', r.von_hoa, '<=', P.mc_max); a('holder', r.holder, '>=', P.holder_min);
  a('top10', r.top10, '<=', P.top10_max, true); a('dev', r.dev_pct, '<=', P.dev_max, true); a('tuoi', r.tuoi_phut, '<=', P.tuoi_max);
  if (P.mua_ban_min) a('mua_ban', r.ty_le_mua, '>=', P.mua_ban_min); if (P.vol_liq_min) a('vol_liq', r.volume == null || !r.thanh_khoan ? null : r.volume / r.thanh_khoan, '>=', P.vol_liq_min);
  return { dat: ly_do.every(x => x.dat), ly_do };
}
/** Cùng luật với xetLoc nhưng không dựng danh sách lý do; dùng khi thử hàng trăm bộ lọc. */
export const quaLoc = (r: Row, P: ThamSo): boolean => (!P.chi_da_chuyen || r.giai_doan === 'da_chuyen') && r.thanh_khoan >= P.liq_min && r.thanh_khoan <= P.liq_max && r.von_hoa >= P.mc_min && r.von_hoa <= P.mc_max && r.holder >= P.holder_min
  && (r.top10 == null || r.top10 <= P.top10_max) && (r.dev_pct == null || r.dev_pct <= P.dev_max) && r.tuoi_phut <= P.tuoi_max && (!P.mua_ban_min || (r.ty_le_mua != null && r.ty_le_mua >= P.mua_ban_min)) && (!P.vol_liq_min || (r.volume != null && r.volume / r.thanh_khoan >= P.vol_liq_min));
export function boLoc(db: DB, now: number): { id: number; P: ThamSo } {
  const b = db.get('SELECT * FROM bo_loc WHERE den_at IS NULL ORDER BY id DESC LIMIT 1'); if (b) return { id: b.id, P: { ...BO_LOC_GOC, ...JSON.parse(b.tham_so) } };
  return { id: db.insert('bo_loc', { tu_at: now, tham_so: JSON.stringify(BO_LOC_GOC), ly_do: 'Bộ lọc khởi đầu' }).id, P: { ...BO_LOC_GOC } };
}

// ---- Đợt quỹ ----
export function dotQuy(db: DB, cfg: Config, now: number): Row | null {
  const d = db.get('SELECT * FROM quy_dot WHERE dong_at IS NULL ORDER BY id DESC LIMIT 1'), c = cfg.quy_ao;
  // Quỹ chạy liên tục: hết chu kỳ chỉ ghi kết quả, vì bán hết theo lịch sẽ cắt ngang các lệnh dài hạn.
  if (d) { moNgan(db, cfg, d); return d; }
  if (!c.bat) return null;
  const id = db.insert('quy_dot', { bat_dau: now, ket_thuc: now + c.so_ngay * DAY, von: c.von_usd, tien_mat: c.von_usd, gia_tri: c.von_usd }).id; db.insert('quy_ky', { dot_id: id, bat_dau: now, ket_thuc: now + c.so_ngay * DAY, dau: c.von_usd }); moNgan(db, cfg, db.get('SELECT * FROM quy_dot WHERE id=?', id)!);
  db.insert('quy_gia_tri', { dot_id: id, at: now, gia_tri: c.von_usd, tien_mat: c.von_usd, vi_the: 0 }); return db.get('SELECT * FROM quy_dot WHERE id=?', id)!;
}
const mo = (db: DB, dot: number) => db.all('SELECT v.*, g.gia gia_nay, g.thanh_khoan tk_nay, g.cuoi_at FROM quy_vi_the v LEFT JOIN gia_theo_doi g ON g.token_id=v.token_id WHERE v.dot_id=? AND v.dong_at IS NULL', dot);
/** Giá trị quỹ là tiền mặt cộng số tiền thu được nếu bán hết ngay, đã trừ phí và trượt giá. */
export function dinhGia(db: DB, cfg: Config, dot: Row): { gia_tri: number; so: number } { const p = phiCua(cfg), vs = mo(db, dot.id); return { gia_tri: dot.tien_mat + vs.reduce((s, v) => s + khopBan(v.con_lai, v.gia_nay ?? v.gia_mua, v.tk_nay ?? 0, p).usd, 0), so: vs.length }; }
export function giaTriNgan(db: DB, cfg: Config, dot: number): Record<Ngan, { tien_mat: number; gia_tri: number; so: number }> {
  const p = phiCua(cfg), o = Object.fromEntries(CAC_NGAN.map(m => [m, { tien_mat: 0, gia_tri: 0, so: 0 }])) as Record<Ngan, { tien_mat: number; gia_tri: number; so: number }>; for (const n of db.all('SELECT ma, tien_mat FROM quy_ngan WHERE dot_id=?', dot)) o[n.ma as Ngan] = { tien_mat: n.tien_mat, gia_tri: n.tien_mat, so: 0 };
  for (const v of mo(db, dot)) { const x = o[v.ngan as Ngan]; x.so++; x.gia_tri += khopBan(v.con_lai, v.gia_nay ?? v.gia_mua, v.tk_nay ?? 0, p).usd; } return o;
}
function ghiBan(db: DB, cfg: Config, v: Row, l: LenhBan, tk: number, at: number): void {
  const k = khopBan(l.sl, l.gia, tk, phiCua(cfg)), con = l.het ? 0 : v.con_lai - l.sl, thu = v.thu_ve + k.usd;
  db.insert('quy_khop', { vi_the_id: v.id, at, loai: 'ban', gia_tt: l.gia, gia_khop: k.gia, so_luong: l.sl, usd: k.usd, phi: k.phi, ly_do: l.ly_do });
  db.run('UPDATE quy_dot SET tien_mat=tien_mat+? WHERE id=?', k.usd, v.dot_id);
  // Lãi được tính khi tiền thu về vượt tiền mua, kể cả lúc còn giữ một phần; lỗ chỉ tính khi bán hết.
  thuNgan(db, cfg, v.dot_id, v.ngan, k.usd, Math.max(0, thu - v.von) - Math.max(0, v.thu_ve - v.von) + (l.het ? Math.min(0, thu - v.von) : 0), at);
  db.update('quy_vi_the', v.id, { con_lai: con, thu_ve: thu, ...(l.het && { dong_at: at, lai: thu - v.von, ly_do_ban: l.ly_do }) }); ghiViec(db, 'giao_dich', `Bán ảo ${l.het ? 'hết ' : 'một phần '}${tenToken(db, v.token_id)} thu ${k.usd.toFixed(2)} USD${l.het ? `, cả lệnh ${thu >= v.von ? 'lãi' : 'lỗ'} ${Math.abs(thu - v.von).toFixed(2)} USD` : ''}`, at); v.con_lai = con; v.thu_ve = thu;
}
export function chupGiaTri(db: DB, cfg: Config, now: number): void {
  const d = dotQuy(db, cfg, now); if (!d) return; const g = dinhGia(db, cfg, d); db.update('quy_dot', d.id, { gia_tri: g.gia_tri });
  // Ứng dụng vừa mở lại sau khi tắt lâu: chờ giá mới rồi mới chốt chu kỳ.
  if (now >= d.ket_thuc && !mo(db, d.id).some(v => now - (v.cuoi_at ?? 0) > 5 * MIN)) db.tx(() => { const kt = now + cfg.quy_ao.so_ngay * DAY; db.run('UPDATE quy_ky SET cuoi=?, ket_thuc=? WHERE dot_id=? AND cuoi IS NULL', g.gia_tri, now, d.id); db.insert('quy_ky', { dot_id: d.id, bat_dau: now, ket_thuc: kt, dau: g.gia_tri }); db.update('quy_dot', d.id, { ket_thuc: kt }); });
  if (now - (db.get('SELECT max(at) a FROM quy_gia_tri WHERE dot_id=?', d.id)!.a ?? 0) >= 10 * MIN) db.insert('quy_gia_tri', { dot_id: d.id, at: now, gia_tri: g.gia_tri, tien_mat: d.tien_mat, vi_the: g.so }, 'OR IGNORE');
}

// ---- Tìm và mua ----
export type Gia = Map<number, { gia: number; tk: number | null }>;
export type HoiGia = (chain: Chain, ids: number[]) => Promise<Gia>;
export const hoiDex = (db: DB, signal?: AbortSignal): HoiGia => async (chain, ids) => {
  const out: Gia = new Map(), ts = ids.map(i => db.get('SELECT id, address, addr_key FROM tokens WHERE id=?', i)!), by = new Map(ts.map(t => [t.addr_key as string, t.id as number]));
  for (let i = 0; i < ts.length; i += 30) for (const p of await fetchTokens(chain, ts.slice(i, i + 30).map(t => t.address), signal)) {
    if (p.chainId !== chain || !(Number(p.priceUsd) > 0)) continue; let id: number | undefined; try { id = by.get(normAddr(chain, p.baseToken?.address ?? '').key); } catch { continue; } if (id === undefined) continue;
    const tk = n(credibleLiquidity(p)), cu = out.get(id); if (!cu || (tk ?? 0) > (cu.tk ?? 0)) out.set(id, { gia: Number(p.priceUsd), tk });
  }
  return out;
};
const bacCua = (l: number) => BAC.filter(x => l >= x).length;
/** Ứng viên rộng hơn bộ lọc: token bị loại cũng được theo dõi, để biết bộ lọc đã bỏ lỡ gì. */
export function ungVien(db: DB, obsIds: number[]): Row[] {
  const out: Row[] = [];
  for (const id of obsIds) {
    const o = db.get('SELECT o.*, t.chain, t.stage, t.created_at, t.first_seen_at, t.reverted tr FROM observations o JOIN tokens t ON t.id=o.token_id WHERE o.id=?', id); if (!o || o.tr) continue;
    const r: Row = { token_id: o.token_id, chain: o.chain, giai_doan: o.stage, gia: n(o.price_usd), von_hoa: n(o.mcap_usd), thanh_khoan: n(o.liq_ok_usd), volume: n(o.volume_usd), holder: o.holders, top10: n(o.top10_pct), dev_pct: n(o.dev_pct), mua_rong: n(o.net_buy_usd), ty_le_mua: o.buys == null || o.sells == null ? null : o.buys / Math.max(1, o.sells), tuoi_phut: (o.observed_at - (o.created_at ?? o.first_seen_at)) / MIN };
    if (!r.gia || !(r.thanh_khoan >= RONG.liq) || !(r.von_hoa >= RONG.mc && r.von_hoa <= RONG.mc_max) || !(r.holder >= RONG.holder) || r.tuoi_phut > RONG.tuoi) continue;
    r.bac = bacCua(r.thanh_khoan); if ((db.get('SELECT max(bac) b FROM tim_token WHERE token_id=? AND ngan=\'ngay\'', o.token_id)?.b ?? 0) >= r.bac) continue;
    out.push(r);
  }
  return out;
}
export async function tim(db: DB, cfg: Config, obsIds: number[], chain: Chain, hoi: HoiGia, now: () => number, xetRuiRo?: HoiRuiRo): Promise<{ tim: number; mua: number; bo: number }> {
  if (!cfg.quy_ao.bat) return { tim: 0, mua: 0, bo: 0 };
  // Mỗi lượt có trần để một danh sách tăng đột biến không chiếm hết hạn mức hỏi giá; phần dư được xét lại ở lượt sau.
  const all = ungVien(db, obsIds).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)), kq = { tim: 0, mua: 0, bo: 0 }; let uv = all.slice(0, 60);
  if (xetRuiRo && cfg.tac_tu.tham_dinh) {
    // Thẩm định trước rồi mới lấy giá, để giá mua không bị cũ. Mỗi lượt tối đa 8 token; phần còn lại chờ lượt sau.
    const P = boLoc(db, now()).P, qua = uv.map(u => [+quaLoc(u, P), u] as const).sort((a, b) => b[0] - a[0]).map(x => x[1]); uv = qua.slice(0, 8);
    // Token ngoài bộ lọc cũng được thẩm định vì các chiến lược khác có thể mua, và token không bán được sẽ cho kết quả đẹp giả.
    for (const u of uv) u.rui_ro = await xetRuiRo(chain, db.get('SELECT address a FROM tokens WHERE id=?', u.token_id)!.a);
  }
  kq.bo = all.length - uv.length; if (!uv.length) return kq;
  const g = await hoi(chain, uv.map(u => u.token_id)); return { ...kq, ...nhanTim(db, cfg, uv, g, now()) };
}
export function moTheoDoi(db: DB, id: number, gia: number, tk: number, at: number, bao: number): void {
  db.run('INSERT INTO gia_theo_doi(token_id,tu_at,den_at,cuoi_at,gia,thanh_khoan,luu_at,luu_gia) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(token_id) DO UPDATE SET den_at=max(den_at,excluded.den_at), cuoi_at=excluded.cuoi_at, gia=excluded.gia, thanh_khoan=excluded.thanh_khoan, luu_at=excluded.luu_at, luu_gia=excluded.luu_gia, thieu=0, cho_gia=NULL', id, at, at + bao, at, gia, tk, at, gia);
  db.insert('tim_gia', { token_id: id, at, gia, thanh_khoan: tk }, 'OR IGNORE');
}
export function nhanTim(db: DB, cfg: Config, uv: Row[], g: Gia, at: number): { tim: number; mua: number } {
  const kq = { tim: 0, mua: 0 };
  db.tx(() => {
    const b = boLoc(db, at), dot = dotQuy(db, cfg, at);
    for (const u of uv) {
      const q = g.get(u.token_id); if (!q) continue; const lech = q.gia / u.gia; if (lech > 1.5 || lech < 0.67) continue; // hai nguồn không cùng nói về một giá
      const { chain: _, rui_ro, ...r } = u; r.rui_ro = rui_ro ? JSON.stringify(rui_ro) : null; Object.assign(r, { von_hoa: r.von_hoa * lech, gia: q.gia, thanh_khoan: q.tk ?? r.thanh_khoan });
      const x = xetLoc(r, b.P), id = db.insert('tim_token', { ...r, bo_loc_id: b.id, tim_at: at, dat: +x.dat, ly_do: JSON.stringify(x.ly_do), muc_tieu_x: cfg.quy_ao.muc_tieu_x, quyet_dinh: 'bo_loc_loai', x_nay: 1, dinh_x: 1, dinh_at: at, day_x: 1, mau: 1, cuoi_at: at }).id; kq.tim++;
      moTheoDoi(db, r.token_id, r.gia, r.thanh_khoan, at, THEO_DOI);
      if (!rui_ro?.chan.length) dauMua(db, cfg, r, id, at);
      const chan = !!rui_ro?.chan.length; if (x.dat || chan || cfg.quy_ao.vao_smc) { const m = chan ? 'rui_ro' : cfg.quy_ao.vao_smc ? 'cho_smc' : mua(db, cfg, dot, 'ngay', id, r.token_id, r.gia, r.thanh_khoan, at); if (m === 'rui_ro' && x.dat) ghiViec(db, 'rui_ro', `Chặn ${tenToken(db, r.token_id)}: ${rui_ro.chan.join(', ')}`, at); db.update('tim_token', id, { quyet_dinh: m }); if (m === 'mua') kq.mua++; }
    }
  });
  if (kq.tim) ghiViec(db, 'san_token', `Xét ${kq.tim} token trên ${uv[0]!.chain}, mua ảo ${kq.mua}`, at);
  return kq;
}
const tenToken = (db: DB, id: number): string => db.get('SELECT symbol s, address a FROM tokens WHERE id=?', id)!.s || `token ${id}`;
export const RUI_RO = 0.025;
/** Dùng chung cho cả ba ngăn. Không có `timId` thì chỉ hỏi xem còn mua được không. */
export function mua(db: DB, cfg: Config, dot: Row | null, ngan: Ngan, timId: number | null, tokenId: number, gia: number, tk: number, at: number, P?: ThamSo): string {
  if (!dot) return 'het_tien'; const b = boLoc(db, at), L: Luat = ngan === 'ngay' ? b.P : luatCua(db, ngan), dem = (ms: number) => db.get('SELECT count(*) n FROM quy_vi_the WHERE dot_id=? AND ngan=? AND mua_at>?', dot.id, ngan, at - ms)!.n;
  // Không mua chồng token đang giữ ở bất kỳ ngăn nào, và không quay lại một token vừa mua trong 7 ngày.
  if (db.get('SELECT 1 FROM quy_vi_the WHERE dot_id=? AND token_id=? AND (dong_at IS NULL OR (ngan=? AND mua_at>?))', dot.id, tokenId, ngan, at - 7 * DAY)) return 'da_mua_trong_dot';
  const n = giaTriNgan(db, cfg, dot.id)[ngan]; if (n.so >= L.toi_da_vi_the) return 'du_vi_the';
  if (L.moi_gio && dem(HOUR) >= L.moi_gio) return 'du_lenh_gio'; if (L.moi_ngay && dem(DAY) >= L.moi_ngay) return 'du_lenh_ngay';
  if (-db.get('SELECT coalesce(sum(lai),0) l FROM quy_vi_the WHERE dot_id=? AND ngan=? AND dong_at>?', dot.id, ngan, at - DAY)!.l > n.gia_tri * NGUNG_LO) return 'ngan_tam_nghi';
  // Điểm cắt lỗ càng xa thì mua càng ít, để lệnh chạm cắt lỗ chỉ mất khoảng RUI_RO giá trị ngăn.
  const co = Math.min(n.gia_tri * (P ? Math.min(L.co_lenh, RUI_RO / Math.max(0.05, 1 - P.cat_lo)) : L.co_lenh), tk * 0.02, n.tien_mat); if (co < 5) return 'het_tien'; if (timId === null) return 'mua';
  const k = khopMua(co, gia, tk, phiCua(cfg)), id = db.insert('quy_vi_the', { dot_id: dot.id, tim_id: timId, token_id: tokenId, bo_loc_id: b.id, ngan, luat: P ? JSON.stringify(P) : ngan === 'ngay' ? null : JSON.stringify(L), mua_at: at, gia_mua: k.gia, von: co, so_luong: k.sl, con_lai: k.sl, muc_tieu_x: MUC_TIEU[ngan], dinh_x: gia / k.gia, dinh_at: at, buoc: 0, thu_ve: 0 }).id;
  db.insert('quy_khop', { vi_the_id: id, at, loai: 'mua', gia_tt: gia, gia_khop: k.gia, so_luong: k.sl, usd: co, phi: k.phi, ly_do: P ? 'tin_smc' : 'dat_bo_loc' }); db.run('UPDATE quy_dot SET tien_mat=tien_mat-? WHERE id=?', co, dot.id); db.run('UPDATE quy_ngan SET tien_mat=tien_mat-? WHERE dot_id=? AND ma=?', co, dot.id, ngan);
  ghiViec(db, 'giao_dich', `Mua ảo ${tenToken(db, tokenId)} ${co.toFixed(2)} USD, ngăn ${{ ngay: 'ngày', tuan: 'tuần', thang: 'tháng' }[ngan]}`, at); return 'mua';
}

// ---- Theo dõi giá và bán ----
/** Ghi một giá mới. Giá nhảy quá 4 lần hoặc rơi quá 80% phải có mẫu thứ hai xác nhận, để một mẫu lỗi không tạo x5 giả hoặc cắt lỗ oan. */
export function ghiGia(db: DB, cfg: Config, tokenId: number, gia: number, tk0: number | null, at: number): boolean {
  return db.tx(() => {
    const g = db.get('SELECT * FROM gia_theo_doi WHERE token_id=?', tokenId); if (!g || at <= g.cuoi_at) return false;
    const tk = tk0 ?? g.thanh_khoan ?? 0, nhay = (a: number, b: number) => a / b > 4 || a / b < 0.2;
    if (nhay(gia, g.gia) && !(g.cho_gia && gia / g.cho_gia < 1.5 && gia / g.cho_gia > 0.67)) { db.run('UPDATE gia_theo_doi SET cho_gia=?, thieu=0 WHERE token_id=?', gia, tokenId); return false; }
    const luu = Math.abs(gia / g.luu_gia - 1) >= 0.03 || at - g.luu_at >= 20 * MIN || tk < 1000;
    db.run('UPDATE gia_theo_doi SET gia=?, thanh_khoan=?, cuoi_at=?, cho_gia=NULL, thieu=0, luu_at=?, luu_gia=? WHERE token_id=?', gia, tk, at, luu ? at : g.luu_at, luu ? gia : g.luu_gia, tokenId);
    if (luu) db.insert('tim_gia', { token_id: tokenId, at, gia, thanh_khoan: tk }, 'OR REPLACE');
    for (const r of db.all('SELECT * FROM tim_token WHERE token_id=? AND dong_at IS NULL', tokenId)) {
      const han = r.ngan === 'ngay' ? THEO_DOI : 30 * DAY, x = gia / r.gia, u: Row = { x_nay: x, day_x: Math.min(r.day_x, x), mau: r.mau + 1, cuoi_at: at }; if (tk >= 1000 && x > r.dinh_x) { u.dinh_x = x; u.dinh_at = at; }
      for (const m of [2, 5, 10]) if (tk >= 1000 && x >= m && r[`x${m}_at`] == null) u[`x${m}_at`] = at;
      const d = u.dinh_x ?? r.dinh_x, chet = tk < 500 && at - r.tim_at > 6 * HOUR;
      if (chet || at - r.tim_at >= han) { u.dong_at = at; u.ket_qua = d >= 10 ? 'x10' : d >= 5 ? 'x5' : d >= 2 ? 'x2' : chet ? 'chet' : 'khong_dat'; }
      db.update('tim_token', r.id, u);
    }
    for (const v of db.all('SELECT v.*, coalesce(v.luat, b.tham_so) tham_so FROM quy_vi_the v LEFT JOIN bo_loc b ON b.id=v.bo_loc_id WHERE v.token_id=? AND v.dong_at IS NULL', tokenId)) {
      const { tham_so, ...h } = v, s: ViThe = { gia: v.gia_mua, sl: v.so_luong, con: v.con_lai, dinh: v.dinh_x, buoc: v.buoc, mua_at: v.mua_at }, ls = xetBan(s, gia, tk, at, { ...BO_LOC_GOC, ...JSON.parse(tham_so) }), x = gia / v.gia_mua;
      db.update('quy_vi_the', v.id, { buoc: s.buoc, ...(s.dinh > v.dinh_x && { dinh_x: s.dinh, dinh_at: at }), ...(x >= v.muc_tieu_x && v.dat_at == null && { dat_at: at }) }); for (const l of ls) ghiBan(db, cfg, h, l, tk, at);
    }
    dauGia(db, cfg, tokenId, gia, tk, at);
    // Ngăn ngày không mua ngay lúc tìm thấy: phần lớn token mới rơi mạnh trong giờ đầu, nên chờ giá tự chứng tỏ rồi mới vào.
    const s = luu ? dauSmc(db, cfg, tokenId, gia, tk, at) : null; if (s && cfg.quy_ao.vao_smc) db.update('tim_token', s.tim_id, { quyet_dinh: mua(db, cfg, dotQuy(db, cfg, at), 'ngay', s.tim_id, tokenId, gia, tk, at, s.P) });
    return true;
  });
}
/** Nguồn trả lời nhưng không còn cặp nào của token. Kéo dài trên 2 giờ thì coi như mất trắng. */
function khongCoGia(db: DB, cfg: Config, tokenId: number, at: number): void {
  const g = db.get('SELECT * FROM gia_theo_doi WHERE token_id=?', tokenId)!; db.run('UPDATE gia_theo_doi SET thieu=thieu+1 WHERE token_id=?', tokenId);
  if (g.thieu + 1 >= 10 && at - g.cuoi_at > 2 * HOUR) { ghiGia(db, cfg, tokenId, g.gia, 0, at); db.run('UPDATE gia_theo_doi SET den_at=? WHERE token_id=?', at, tokenId); db.run("UPDATE tim_token SET dong_at=?, ket_qua=CASE WHEN dinh_x>=10 THEN 'x10' WHEN dinh_x>=5 THEN 'x5' WHEN dinh_x>=2 THEN 'x2' ELSE 'chet' END WHERE token_id=? AND dong_at IS NULL", at, tokenId); }
}
const hoiLuc = new WeakMap<DB, Map<number, number>>();
export async function theoDoi(db: DB, cfg: Config, hoi: HoiGia, now: () => number, dung = () => false): Promise<{ hoi: number; co: number }> {
  if (!cfg.quy_ao.bat) return { hoi: 0, co: 0 };
  const luc = hoiLuc.get(db) ?? hoiLuc.set(db, new Map()).get(db)!, t = now(), kq = { hoi: 0, co: 0 };
  const due = db.all('SELECT g.*, t.chain, EXISTS(SELECT 1 FROM quy_vi_the v WHERE v.token_id=g.token_id AND v.dong_at IS NULL) giu, (SELECT max(tim_at) FROM tim_token x WHERE x.token_id=g.token_id) tim_at, CASE WHEN g.tu_at<? THEN EXISTS(SELECT 1 FROM cl_vi_the c WHERE c.token_id=g.token_id AND c.dong_at IS NULL AND c.ma LIKE \'dai_%\') ELSE 1 END sat FROM gia_theo_doi g JOIN tokens t ON t.id=g.token_id WHERE g.den_at>? OR EXISTS(SELECT 1 FROM quy_vi_the v WHERE v.token_id=g.token_id AND v.dong_at IS NULL)', t - THEO_DOI, t).filter(g => {
    const tuoi = t - (g.tim_at ?? g.tu_at), cho = g.giu || g.cho_gia ? 0 : g.thanh_khoan < 1000 ? HOUR : tuoi < 6 * HOUR ? 2 * MIN : tuoi < DAY ? 5 * MIN : g.sat ? 30 * MIN : 6 * HOUR; return t - (luc.get(g.token_id) ?? g.cuoi_at) >= cho;
  }).sort((a, b) => b.giu - a.giu || a.cuoi_at - b.cuoi_at).slice(0, 900);
  for (const chain of ['solana', 'bsc', 'base'] as Chain[]) {
    const ds = due.filter(g => g.chain === chain);
    for (let i = 0; i < ds.length; i += 30) {
      if (dung()) return kq; const nhom = ds.slice(i, i + 30), g = await hoi(chain, nhom.map(x => x.token_id)), at = now(); kq.hoi += nhom.length; kq.co += g.size;
      // Cả nhóm trống thường là lỗi nguồn, không phải mọi token cùng mất.
      for (const x of nhom) { luc.set(x.token_id, at); const q = g.get(x.token_id); if (q) ghiGia(db, cfg, x.token_id, q.gia, q.tk, at); else if (g.size || nhom.length < 3) khongCoGia(db, cfg, x.token_id, at); }
    }
  }
  if (luc.size > 20000) luc.clear(); chupGiaTri(db, cfg, now()); return kq;
}

// ---- Tối ưu mỗi ngày ----
/** `duong` xếp phẳng từng bộ ba: lúc đo, giá, thanh khoản. Mảng số để hàng triệu mẫu giá vẫn vừa bộ nhớ. */
type Mau = Row & { duong: Float64Array };
export function docMau(db: DB, now: number, ngay = 14): Mau[] {
  const rs = db.all("SELECT * FROM tim_token WHERE tim_at<=? AND tim_at>? AND quyet_dinh<>'rui_ro' AND ngan='ngay' ORDER BY tim_at, id", now - DAY, now - ngay * DAY), m = new Map<number, Mau['duong']>();
  return rs.map(r => { let d = m.get(r.token_id); if (!d) { d = Float64Array.from(db.all('SELECT at, gia, thanh_khoan FROM tim_gia WHERE token_id=? AND at<=? ORDER BY at', r.token_id, now).flatMap(x => [x.at, x.gia, x.thanh_khoan ?? 0])); m.set(r.token_id, d); } return { ...r, duong: d }; });
}
/** Một lệnh chạy trên đường giá đã ghi: chỉ nhìn giá sau lúc mua. */
export function chayLenh(m: { gia: number; thanh_khoan: number; tim_at: number; duong: Float64Array }, P: ThamSo | Luat, p: Phi, han = Infinity): { r: number; at: number; x: number; dong_at: number | null; ly_do: string | null } {
  const k = khopMua(40, m.gia, m.thanh_khoan, p), v: ViThe = { gia: k.gia, sl: k.sl, con: k.sl, dinh: m.gia / k.gia, buoc: 0, mua_at: m.tim_at }; let thu = 0, cuoi = { gia: m.gia, thanh_khoan: m.thanh_khoan }, dong_at: number | null = null, ly_do: string | null = null;
  const D = m.duong;
  for (let i = 0; i < D.length && v.con; i += 3) { const at = D[i]!, gia = D[i + 1]!, tk = D[i + 2]!; if (at <= m.tim_at) continue; if (at >= han) break; cuoi = { gia, thanh_khoan: tk }; for (const l of xetBan(v, gia, tk, at, P)) { thu += khopBan(l.sl, l.gia, tk, p).usd; if (l.het) { dong_at = at; ly_do = l.ly_do; } } }
  if (v.con) thu += khopBan(v.con, cuoi.gia, cuoi.thanh_khoan, p).usd; return { r: thu / 40, at: m.tim_at, x: v.dinh, dong_at, ly_do };
}
/** Kết quả của từng lệnh nếu bộ lọc này được dùng: số nhân vốn sau phí. Mỗi token chỉ mua một lần. */
export function thuLai(ms: Mau[], P: ThamSo, p: Phi, han = Infinity): { r: number; at: number; x: number }[] {
  const out: { r: number; at: number; x: number }[] = [], da = new Set<number>(), gan: number[] = [];
  for (const m of ms) {
    if (da.has(m.token_id) || !quaLoc(m, P)) continue; while (gan.length && gan[0]! <= m.tim_at - HOUR) gan.shift(); if (gan.length >= P.moi_gio) continue; gan.push(m.tim_at); da.add(m.token_id);
    out.push(chayLenh(m as Mau & { gia: number; thanh_khoan: number; tim_at: number }, P, p, han));
  }
  return out;
}
/** Lãi trung bình mỗi lệnh trừ một sai số chuẩn, chặn trần x10 để một token may mắn không quyết định cả bộ lọc. */
export function cham(a: { r: number; x: number }[], ngay: number): Row {
  const v = a.map(t => Math.min(9, t.r - 1)), k = v.length, tb = k ? v.reduce((s, x) => s + x, 0) / k : 0, sd = k > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - tb) ** 2, 0) / (k - 1)) : 1, sai = k ? sd / Math.sqrt(k) : 1, duoi = k ? tb - sai : -1;
  return { so_lenh: k, lai_tb: tb, sai, can_duoi: duoi, diem: duoi > 0 ? duoi * Math.min(40, k / Math.max(1, ngay)) : duoi, thang: k ? v.filter(x => x > 0).length / k : 0, x5: a.filter(t => t.x >= 5).length };
}
const rng = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const TOI_THIEU = { mau: 200, lenh_hoc: 20, lenh_kiem: 10, hon: 2.3 };
/** Học trên phần dữ liệu cũ, rồi chấm trên phần mới mà bước học chưa từng thấy. Chỉ thay bộ lọc khi thắng ở cả hai phần. */
export function toiUu(db: DB, cfg: Config, ngay: string, now: number, soThu = 300): Row {
  const cu = boLoc(db, now), ms = docMau(db, now), p = phiCua(cfg), ghi = (o: Row) => { db.insert('toi_uu', { ngay, at: now, so_mau: ms.length, so_x5: new Set(ms.filter(m => m.x5_at).map(m => m.token_id)).size, cu_id: cu.id, ...o, chi_tiet: JSON.stringify(o.chi_tiet ?? {}) }, 'OR REPLACE'); return o; };
  if (ms.length < TOI_THIEU.mau) return ghi({ ket_luan: `Chưa đủ dữ liệu: ${ms.length}/${TOI_THIEU.mau} lượt tìm đã theo dõi đủ 24 giờ. Giữ bộ lọc hiện tại.` });
  const moc = ms[Math.floor(ms.length * 0.7)]!.tim_at, hoc = ms.filter(m => m.tim_at < moc), kiem = ms.filter(m => m.tim_at >= moc), span = (a: Mau[]) => (a.length ? (a.at(-1)!.tim_at - a[0]!.tim_at) / DAY : 0), nh = span(hoc), nk = span(kiem);
  const cuHoc = cham(thuLai(hoc, cu.P, p, moc), nh), cuKiem = cham(thuLai(kiem, cu.P, p), nk), rd = rng(Math.floor(now / DAY)), ks = Object.keys(LUOI) as (keyof ThamSo)[];
  let best = { P: cu.P, d: cuHoc }, thu = 0; const xem = new Set<string>();
  for (let i = 0; i < soThu; i++) {
    // Nửa đầu dò quanh bộ đang dùng, nửa sau dò quanh bộ tốt nhất vừa tìm được.
    const P = { ...(i < soThu / 2 ? cu.P : best.P) } as Record<string, number | boolean>; for (let k = 1 + Math.floor(rd() * 3); k > 0; k--) { const key = ks[Math.floor(rd() * ks.length)]!, g = LUOI[key]!; P[key] = g[Math.floor(rd() * g.length)]!; }
    const T = P as unknown as ThamSo, h = JSON.stringify(T); if (xem.has(h) || T.liq_min >= T.liq_max || T.mc_min >= T.mc_max || T.chot1_x >= T.chot2_x) continue; xem.add(h); thu++;
    const d = cham(thuLai(hoc, T, p, moc), nh); if (d.so_lenh >= TOI_THIEU.lenh_hoc && d.diem > best.d.diem) best = { P: T, d };
  }
  const chi_tiet: Row = { da_thu: thu, cu: { hoc: cuHoc, kiem: cuKiem } }, pt = (v: number) => `${(v * 100).toFixed(1)}%`;
  if (best.P === cu.P) return ghi({ chi_tiet, ket_luan: `Đã thử ${thu} bộ lọc, không bộ nào tốt hơn trên phần dữ liệu học. Giữ bộ lọc hiện tại.` });
  // Bộ tốt nhất lúc học luôn được đem đi thi trên token mới, kể cả khi chưa đủ bằng chứng để thay bộ đang dùng.
  taoThachDau(db, best.P, now); const moi = cham(thuLai(kiem, best.P, p), nk), doi = (Object.keys(best.P) as (keyof ThamSo)[]).filter(k => best.P[k] !== cu.P[k]).map(k => ({ k, cu: cu.P[k], moi: best.P[k] })); Object.assign(chi_tiet, { moi: { hoc: best.d, kiem: moi }, doi });
  // Phần hơn phải lớn hơn hẳn dao động ngẫu nhiên, nếu không mỗi ngày bộ lọc sẽ đổi theo may rủi.
  const hon = (moi.lai_tb - cuKiem.lai_tb) / Math.max(1e-9, Math.hypot(moi.sai, cuKiem.sai)); chi_tiet.hon = hon;
  if (moi.so_lenh < TOI_THIEU.lenh_kiem || hon < TOI_THIEU.hon || moi.diem <= cuKiem.diem || moi.lai_tb <= cuKiem.lai_tb) return ghi({ chi_tiet, ket_luan: `Bộ tốt nhất khi học không thắng rõ trên phần kiểm chứng (${moi.so_lenh} lệnh, trung bình ${pt(moi.lai_tb)} so với ${pt(cuKiem.lai_tb)}). Giữ bộ lọc hiện tại.` });
  if (!cfg.quy_ao.tu_toi_uu) return ghi({ chi_tiet, ket_luan: 'Có bộ tốt hơn nhưng tự tối ưu đang tắt. Giữ bộ lọc hiện tại.' });
  return db.tx(() => {
    const ly = `Trên dữ liệu kiểm chứng: trung bình ${pt(moi.lai_tb)} mỗi lệnh, bộ cũ ${pt(cuKiem.lai_tb)}`; db.run('UPDATE bo_loc SET den_at=? WHERE id=?', now, cu.id);
    const id = db.insert('bo_loc', { tu_at: now, tham_so: JSON.stringify(best.P), tu_id: cu.id, ly_do: ly }).id; return ghi({ moi_id: id, chi_tiet, ket_luan: `Đổi sang bộ lọc ${id}. ${ly}.` });
  });
}
const LUOI_DAI: Partial<Record<keyof Luat, number[]>> = {
  cat_lo: [0.3, 0.4, 0.5, 0.6, 0.7, 0.8], chot1_x: [1.5, 2, 3, 5, 10], chot1_pt: [0.2, 0.34, 0.5, 0.75, 1], chot2_x: [3, 5, 10, 20, 50], chot2_pt: [0.2, 0.3, 0.5], giam_dinh: [0.3, 0.4, 0.5, 0.6, 0.7], giam_dinh2: [0.4, 0.5, 0.65, 0.75, 0.85], giu_gio: [48, 120, 168, 336, 720], diem_min: [0, 50, 60, 65, 70, 75, 80],
};
export const DAI = { mau: 60, hoc: 20, kiem: 12, chin: { tuan: 5 * DAY, thang: 10 * DAY } };
/** Tối ưu luật bán và điểm vào của ngăn dài trên đường giá của mọi token từng vào tầm ngắm, cùng cách học và kiểm chứng như ngăn ngày. */
export function toiUuDai(db: DB, cfg: Config, ngan: 'tuan' | 'thang', now: number, soThu = 300): Row {
  const p = phiCua(cfg), cu = luatCua(db, ngan), ten = ngan === 'tuan' ? 'tuần' : 'tháng', ms = db.all("SELECT token_id, mua_at, dau_hieu FROM cl_vi_the WHERE ma='dai_tat_ca' AND dau_hieu IS NOT NULL AND mua_at<=? AND mua_at>? ORDER BY mua_at, id", now - DAI.chin[ngan], now - 60 * DAY).map(v => ({ ...v, d: JSON.parse(v.dau_hieu) as Row }) as Row).filter(v => v.d.ngan === ngan)
    .map(v => ({ tim_at: v.mua_at as number, gia: v.d.gia_mua as number, thanh_khoan: v.d.tk_mua as number, diem: v.d.diem as number, duong: Float64Array.from(db.all('SELECT at, gia, thanh_khoan FROM tim_gia WHERE token_id=? AND at>? AND at<=? ORDER BY at', v.token_id, v.mua_at, now).flatMap(x => [x.at, x.gia, x.thanh_khoan ?? 0])) }));
  if (ms.length < DAI.mau) return { ket_luan: `Ngăn ${ten}: có ${ms.length}/${DAI.mau} token đủ thời gian theo dõi. Giữ luật hiện tại.` };
  const moc = ms[Math.floor(ms.length * 0.7)]!.tim_at, hoc = ms.filter(m => m.tim_at < moc), kiem = ms.filter(m => m.tim_at >= moc), ch = (a: typeof ms, L: Luat, han?: number) => cham(a.filter(m => m.diem >= L.diem_min!).map(m => chayLenh(m, L, p, han)), 1);
  const rd = rng(Math.floor(now / DAY) + (ngan === 'tuan' ? 1 : 2)), ks = Object.keys(LUOI_DAI) as (keyof Luat)[]; let tot = { L: cu, d: ch(hoc, cu, moc) };
  for (let i = 0; i < soThu; i++) {
    const L = { ...(i < soThu / 2 ? cu : tot.L) } as Record<string, number>; for (let k = 1 + Math.floor(rd() * 3); k > 0; k--) { const key = ks[Math.floor(rd() * ks.length)]!, g = LUOI_DAI[key]!; L[key] = g[Math.floor(rd() * g.length)]!; }
    const T = L as unknown as Luat; if (T.chot1_x >= T.chot2_x) continue; const d = ch(hoc, T, moc); if (d.so_lenh >= DAI.hoc && d.diem > tot.d.diem) tot = { L: T, d };
  }
  if (tot.L === cu) return { ket_luan: `Ngăn ${ten}: không luật nào tốt hơn trên phần dữ liệu học. Giữ luật hiện tại.` };
  const a = ch(kiem, tot.L), b = ch(kiem, cu), hon = (a.lai_tb - b.lai_tb) / Math.max(1e-9, Math.hypot(a.sai, b.sai)), pt = (v: number) => `${(v * 100).toFixed(1)}%`;
  if (a.so_lenh < DAI.kiem || hon < TOI_THIEU.hon || a.lai_tb <= 0) return { ket_luan: `Ngăn ${ten}: luật thử tốt nhất chưa thắng rõ trên phần kiểm chứng (${a.so_lenh} lệnh, ${pt(a.lai_tb)} so với ${pt(b.lai_tb)}). Giữ luật hiện tại.` };
  if (!cfg.quy_ao.tu_toi_uu) return { ket_luan: `Ngăn ${ten}: có luật tốt hơn nhưng tự tối ưu đang tắt.` };
  const ly = `Trên dữ liệu kiểm chứng: trung bình ${pt(a.lai_tb)} mỗi lệnh, luật cũ ${pt(b.lai_tb)}`;
  return db.tx(() => { db.run('UPDATE luat_ngan SET den_at=? WHERE ngan=? AND den_at IS NULL', now, ngan); const id = db.insert('luat_ngan', { ngan, tu_at: now, luat: JSON.stringify(tot.L), ly_do: ly }).id; return { moi_id: id, ket_luan: `Ngăn ${ten}: đổi luật. ${ly}.` }; });
}
export const ngayCua = (t: number, tz: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
export const donGia = (db: DB, now: number) => db.run('DELETE FROM tim_gia WHERE at<? AND token_id NOT IN (SELECT token_id FROM quy_vi_the WHERE dong_at IS NULL)', now - 60 * DAY).changes;

/** Tiến độ của đợt đang chạy. Vốn được so theo đường tăng đều theo cấp số nhân tới mục tiêu. */
export function chiTieu(db: DB, cfg: Config, now: number): Row | null {
  const d = db.get('SELECT * FROM quy_dot WHERE dong_at IS NULL ORDER BY id DESC LIMIT 1'), k = d && db.get('SELECT * FROM quy_ky WHERE dot_id=? AND cuoi IS NULL', d.id), c = cfg.quy_ao; if (!d || !k) return null;
  const phan = Math.min(1, (now - k.bat_dau) / (k.ket_thuc - k.bat_dau)), x = d.gia_tri / k.dau, x5 = db.get('SELECT count(DISTINCT token_id) n FROM tim_token WHERE dat=1 AND x5_at>=?', k.bat_dau)!.n, xCan = c.gia_tri_muc_tieu_x ** phan, x5Can = c.so_token_muc_tieu * phan;
  return { dot: d.id, ky: db.get('SELECT count(*) n FROM quy_ky WHERE dot_id=?', d.id)!.n, bat_dau: k.bat_dau, ket_thuc: k.ket_thuc, dau: k.dau, ngay_thu: Math.floor((now - k.bat_dau) / DAY) + 1, so_ngay: Math.round((k.ket_thuc - k.bat_dau) / DAY), gia_tri: d.gia_tri, x, x_muc_tieu: c.gia_tri_muc_tieu_x, x_can: xCan, x5, x5_muc_tieu: c.so_token_muc_tieu, x5_can: x5Can, kip: phan < 0.05 || x >= xCan && x5 >= Math.floor(x5Can) };
}

// ---- Dữ liệu cho trang Quỹ ảo ----
export function xemQuy(db: DB, cfg: Config, q: { tab?: string | null; loc?: string | null; dot?: number }, now: number): Row {
  const dots = db.all('SELECT d.*, (SELECT count(*) FROM quy_vi_the v WHERE v.dot_id=d.id) so_mua, (SELECT count(*) FROM quy_vi_the v WHERE v.dot_id=d.id AND v.dat_at IS NOT NULL) so_dat FROM quy_dot d ORDER BY id DESC'), d = dots.find(x => x.id === q.dot) ?? dots[0], tz = cfg.hien_thi.mui_gio;
  const out: Row = { cai_dat: cfg.quy_ao, dot: d ?? null, cac_dot: dots, bo_loc: db.get('SELECT * FROM bo_loc WHERE den_at IS NULL ORDER BY id DESC LIMIT 1') ?? null }, tk = 't.symbol, t.chain, t.address';
  if (!d) return out; const den = d.dong_at ?? now;
  out.dem = db.get('SELECT count(*) tim, count(DISTINCT token_id) token, count(DISTINCT CASE WHEN dat THEN token_id END) dat, count(DISTINCT CASE WHEN x2_at THEN token_id END) x2, count(DISTINCT CASE WHEN x5_at THEN token_id END) x5, count(DISTINCT CASE WHEN x5_at AND dat THEN token_id END) x5_dat FROM tim_token WHERE tim_at BETWEEN ? AND ?', d.bat_dau, den);
  if (q.tab === 'lenh') {
    out.lenh = db.all(`SELECT v.*, ${tk}, m.ly_do, m.gia gia_tim, m.von_hoa, m.thanh_khoan FROM quy_vi_the v JOIN tokens t ON t.id=v.token_id JOIN tim_token m ON m.id=v.tim_id WHERE v.dot_id=? ORDER BY v.id DESC LIMIT 400`, d.id).map(v => ({ ...v, ly_do: JSON.parse(v.ly_do), khop: db.all('SELECT * FROM quy_khop WHERE vi_the_id=? ORDER BY id', v.id) }));
  } else if (q.tab === 'tim') {
    const w = ({ dat: 'AND m.dat=1', x5: 'AND m.x5_at IS NOT NULL', lo: 'AND m.x5_at IS NOT NULL AND m.dat=0' } as Row)[q.loc ?? 'dat'] ?? '';
    out.tim = db.all(`SELECT m.*, ${tk} FROM tim_token m JOIN tokens t ON t.id=m.token_id WHERE m.tim_at BETWEEN ? AND ? ${w} ORDER BY m.id DESC LIMIT 300`, d.bat_dau, den).map(r => ({ ...r, ly_do: JSON.parse(r.ly_do) }));
  } else if (q.tab === 'loc') {
    out.cac_bo = db.all("SELECT b.*, (SELECT count(*) FROM quy_vi_the v WHERE v.ngan='ngay' AND v.bo_loc_id=b.id) so_mua, (SELECT count(*) FROM quy_vi_the v WHERE v.ngan='ngay' AND v.bo_loc_id=b.id AND v.dat_at IS NOT NULL) so_dat, (SELECT sum(lai) FROM quy_vi_the v WHERE v.ngan='ngay' AND v.bo_loc_id=b.id) lai FROM bo_loc b ORDER BY id DESC").map(b => ({ ...b, tham_so: { ...BO_LOC_GOC, ...JSON.parse(b.tham_so) } }));
    out.luat = db.all('SELECT * FROM luat_ngan ORDER BY id DESC LIMIT 20').map(x => ({ ...x, luat: JSON.parse(x.luat) }));
    out.toi_uu = db.all('SELECT * FROM toi_uu ORDER BY at DESC LIMIT 60').map(x => ({ ...x, chi_tiet: JSON.parse(x.chi_tiet) }));
    out.san_sang = { co: db.get('SELECT count(*) n FROM tim_token WHERE ngan=\'ngay\' AND tim_at<=? AND tim_at>?', now - DAY, now - 14 * DAY)!.n, can: TOI_THIEU.mau };
  } else if (q.tab === 'san') {
    out.san = xemDau(db);
  } else if (q.tab === 'smc') {
    out.smc = xemSmc(db, cfg, now);
    // Ngăn nghỉ khi lỗ 24 giờ qua vượt trần: tìm lúc đủ lệnh lỗ cũ ra khỏi cửa sổ.
    const gt = giaTriNgan(db, cfg, d.id).ngay.gia_tri * NGUNG_LO, lo = db.all("SELECT lai, dong_at FROM quy_vi_the WHERE dot_id=? AND ngan='ngay' AND dong_at>? ORDER BY dong_at", d.id, now - DAY); let t = -lo.reduce((s, v) => s + v.lai, 0); out.nghi_toi = null;
    for (const v of lo) { if (t <= gt) break; t += v.lai; out.nghi_toi = v.dong_at + DAY; }
  } else if (q.tab === 'dau') {
    out.bang = bangDau(db, now); out.duoi = doDuoi(db, cfg, now); out.tu = db.get('SELECT min(mua_at) a FROM cl_vi_the')!.a;
  } else if (q.tab !== 'tac-tu') {
    const p = phiCua(cfg); out.dang_giu = db.all(`SELECT v.*, ${tk}, g.gia gia_nay, g.thanh_khoan tk_nay, g.cuoi_at FROM quy_vi_the v JOIN tokens t ON t.id=v.token_id LEFT JOIN gia_theo_doi g ON g.token_id=v.token_id WHERE v.dot_id=? AND v.dong_at IS NULL ORDER BY v.id DESC`, d.id).map(v => { const b = khopBan(v.con_lai, v.gia_nay ?? v.gia_mua, v.tk_nay ?? 0, p).usd; return { ...v, dang_co: b, lai_tam: v.thu_ve + b - v.von, x_nay: v.gia_nay == null ? null : v.gia_nay / v.gia_mua }; });
    out.ngan = xemNgan(db, cfg, d); out.chuyen = db.all('SELECT * FROM quy_chuyen WHERE dot_id=? ORDER BY id DESC LIMIT 30', d.id); out.ky = db.all('SELECT * FROM quy_ky WHERE dot_id=? ORDER BY id DESC', d.id); out.chi_tieu = chiTieu(db, cfg, now);
    out.duong = db.all('SELECT at, gia_tri, tien_mat, vi_the FROM quy_gia_tri WHERE dot_id=? ORDER BY at', d.id);
    const ngay = new Map<string, Row>(), o = (t: number) => { const k = ngayCua(t, tz); return ngay.get(k) ?? ngay.set(k, { ngay: k, tim: 0, dat: 0, mua: 0, ban: 0, x5: 0, lai: 0, gia_tri: null }).get(k)!; };
    for (const r of db.all('SELECT tim_at, dat, x5_at FROM tim_token WHERE tim_at BETWEEN ? AND ?', d.bat_dau, den)) { const x = o(r.tim_at); x.tim++; x.dat += r.dat; }
    for (const v of db.all('SELECT mua_at, dong_at, dat_at, lai FROM quy_vi_the WHERE dot_id=?', d.id)) { o(v.mua_at).mua++; if (v.dat_at) o(v.dat_at).x5++; if (v.dong_at) { const x = o(v.dong_at); x.ban++; x.lai += v.lai; } }
    for (const g of out.duong) o(g.at).gia_tri = g.gia_tri; out.theo_ngay = [...ngay.values()].sort((a, b) => (a.ngay < b.ngay ? 1 : -1));
  }
  return out;
}
