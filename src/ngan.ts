import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import type { TokenIn } from './core.ts';
import { dauDai, muonDai } from './dau-loai.ts';
import { CAC_NGAN, LUAT, luatCua, MUC_TIEU, type Luat, type Ngan } from './luat.ts';
import { ghiViec, type HoiRuiRo } from './tac-tu.ts';
import { boLoc, dotQuy, giaTriNgan, moTheoDoi, mua, type HoiGia } from './quy.ts';
import { DAY, HOUR, MIN, type Chain } from './util.ts';

export { CAC_NGAN, LUAT, luatCua, MUC_TIEU, type Luat, type Ngan };
/** Ngăn lỗ quá mức này trong 24 giờ thì ngừng mua, để một ngày xấu không ăn hết vốn. */
export const NGUNG_LO = 0.2;

// ---- Tiền của từng ngăn ----
export function moNgan(db: DB, cfg: Config, d: Row): void {
  if (db.get('SELECT 1 FROM quy_ngan WHERE dot_id=?', d.id)) return; const c = cfg.quy_ao.chia_von;
  // Quỹ đang chạy dở có thể đã dùng một phần tiền: phần đã mua được tính cho ngăn ngày.
  const tuan = Math.min(d.von * c.tuan / 100, d.tien_mat * 0.4), thang = Math.min(d.von * c.thang / 100, d.tien_mat * 0.3), chia: Record<Ngan, number> = { tuan, thang, ngay: d.tien_mat - tuan - thang };
  for (const ma of CAC_NGAN) db.insert('quy_ngan', { dot_id: d.id, ma, tien_mat: chia[ma], von_goc: ma === 'ngay' ? d.von - tuan - thang : chia[ma], nhan: 0, chuyen: 0, lai_chot: 0, dinh_lai: 0 });
}
/** Ghi tiền thu từ một lần bán. Chỉ phần lãi ròng vượt đỉnh lãi cũ mới được chuyển đi: đang gỡ lỗ thì ngăn giữ lại tiền. */
export function thuNgan(db: DB, cfg: Config, dot: number, ma: Ngan, usd: number, lai: number, at: number): void {
  db.run('UPDATE quy_ngan SET tien_mat=tien_mat+?, lai_chot=lai_chot+? WHERE dot_id=? AND ma=?', usd, lai, dot, ma);
  const n = db.get('SELECT * FROM quy_ngan WHERE dot_id=? AND ma=?', dot, ma); if (!n || n.lai_chot <= n.dinh_lai) return;
  const them = n.lai_chot - n.dinh_lai, c = cfg.quy_ao.nuoi; db.run('UPDATE quy_ngan SET dinh_lai=lai_chot WHERE dot_id=? AND ma=?', dot, ma); let con = n.tien_mat as number;
  for (const [den, pt] of (ma === 'ngay' ? [['tuan', c.ngay_sang_tuan], ['thang', c.ngay_sang_thang]] : ma === 'tuan' ? [['thang', c.tuan_sang_thang]] : []) as [Ngan, number][]) {
    const t = Math.min(con, them * pt / 100); if (t < 0.01) continue; con -= t;
    db.run('UPDATE quy_ngan SET tien_mat=tien_mat-?, chuyen=chuyen+? WHERE dot_id=? AND ma=?', t, t, dot, ma); db.run('UPDATE quy_ngan SET tien_mat=tien_mat+?, nhan=nhan+? WHERE dot_id=? AND ma=?', t, t, dot, den);
    db.insert('quy_chuyen', { dot_id: dot, at, tu: ma, den, usd: t });
  }
}
export function xemNgan(db: DB, cfg: Config, dot: Row): Row[] {
  const P = boLoc(db, dot.bat_dau).P;
  const g = giaTriNgan(db, cfg, dot.id); return db.all('SELECT * FROM quy_ngan WHERE dot_id=?', dot.id).map(n => ({ ...n, gia_tri: g[n.ma as Ngan].gia_tri, dang_giu: g[n.ma as Ngan].so, luat: n.ma === 'ngay' ? P : luatCua(db, n.ma as 'tuan' | 'thang'), muc_tieu_x: MUC_TIEU[n.ma as Ngan],
    ...db.get('SELECT count(*) so_mua, coalesce(sum(dong_at IS NOT NULL),0) so_ban, coalesce(sum(dong_at IS NOT NULL AND lai>0),0) so_thang, coalesce(sum(dat_at IS NOT NULL),0) so_dat FROM quy_vi_the WHERE dot_id=? AND ngan=?', dot.id, n.ma) })).sort((a: Row, b: Row) => CAC_NGAN.indexOf(a.ma) - CAC_NGAN.indexOf(b.ma));
}

// ---- Theo dấu token đã sống qua ngày đầu ----
export type XuHuong = { address: string; symbol: string; name: string; gia: number; tk: number; von_hoa: number; vol24: number; vol6: number; nguoi_mua: number; nguoi_ban: number; doi24: number; tuoi_ngay: number };
export function docXuHuong(chain: Chain, j: Row, now: number): XuHuong[] {
  const ten = new Map<string, Row>((j?.included ?? []).filter((x: Row) => x.type === 'token').map((x: Row) => [x.id, x.attributes])), out = new Map<string, XuHuong>(), so = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  for (const p of (j?.data ?? []) as Row[]) {
    const a = p.attributes ?? {}, id = String(p.relationships?.base_token?.data?.id ?? ''), t = ten.get(id), address = id.startsWith(`${chain}_`) ? id.slice(chain.length + 1) : '', tuoi = (now - Date.parse(a.pool_created_at)) / DAY; if (!address || !(so(a.base_token_price_usd) > 0) || !(tuoi >= 0)) continue;
    const x: XuHuong = { address, symbol: String(t?.symbol ?? a.name ?? '').split(' / ')[0]!, name: String(t?.name ?? ''), gia: so(a.base_token_price_usd), tk: so(a.reserve_in_usd), von_hoa: so(a.market_cap_usd) || so(a.fdv_usd), vol24: so(a.volume_usd?.h24), vol6: so(a.volume_usd?.h6), nguoi_mua: so(a.transactions?.h24?.buyers), nguoi_ban: so(a.transactions?.h24?.sellers), doi24: so(a.price_change_percentage?.h24), tuoi_ngay: tuoi };
    const cu = out.get(address); if (!cu || x.tk > cu.tk) out.set(address, x);
  }
  return [...out.values()];
}
export const DK = { tuan: { tuoi: [1, 45], tk: 30e3, mc: [100e3, 5e6], mua: 100, gio: 2, lan: 3 }, thang: { tuoi: [14, Infinity], tk: 100e3, mc: [300e3, 30e6], mua: 200, gio: 24, lan: 8 } } as const;
export function hangMuc(x: XuHuong): 'tuan' | 'thang' | null {
  // Giá gần như đứng yên thường là cổ phiếu hoặc đồng ổn định được mã hóa, không phải meme.
  if (Math.abs(x.doi24) < 0.5) return null; const vua = (d: (typeof DK)['tuan' | 'thang']) => x.tuoi_ngay >= d.tuoi[0] && x.tuoi_ngay <= d.tuoi[1] && x.tk >= d.tk && x.von_hoa >= d.mc[0] && x.von_hoa <= d.mc[1];
  return vua(DK.thang) ? 'thang' : vua(DK.tuan) ? 'tuan' : null;
}
/** Năm dấu hiệu, mỗi dấu hiệu tối đa 20 điểm. Trọng số là điểm khởi đầu, chưa được kiểm chứng; điểm lúc mua được lưu lại để đối chiếu sau. */
export function chamDiem(x: XuHuong, d: { lan_dau: number }, ngan: 'tuan' | 'thang', now: number): { diem: number; ly_do: Row[] } {
  const tl = (v: number, a: number, b: number) => 20 * Math.max(0, Math.min(1, (v - a) / (b - a))), gio = (now - d.lan_dau) / HOUR, mb = x.nguoi_mua / Math.max(1, x.nguoi_ban), nhip = x.vol24 ? x.vol6 * 4 / x.vol24 : 0, day = x.tk / x.von_hoa;
  const ly_do = [{ ma: 'nguoi_mua', gia_tri: mb, diem: tl(mb, 0.8, 1.3) }, { ma: 'nhip', gia_tri: nhip, diem: tl(nhip, 0.4, 1.2) }, { ma: 'do_day', gia_tri: day, diem: tl(day, 0.02, 0.1) }, { ma: 'ben', gia_tri: gio, diem: tl(gio, 0, ngan === 'tuan' ? 12 : 72) }, { ma: 'chua_chay', gia_tri: x.doi24, diem: x.doi24 < 0 ? tl(x.doi24, -50, -20) : 20 - tl(x.doi24, 60, 300) }];
  return { diem: ly_do.reduce((s, l) => s + l.diem, 0), ly_do };
}
/** Các chiến lược dài hạn chỉ mua token đã qua thẩm định, theo giá vừa hỏi lại. Mỗi lượt thẩm định tối đa 15 token mỗi mạng; phần còn lại chờ lượt sau. */
async function vaoThi(db: DB, cfg: Config, chain: Chain, ds: { id: number; u: Parameters<typeof dauDai>[3] }[], hoi: HoiGia, now: () => number, xetRuiRo?: HoiRuiRo): Promise<number> {
  const qua: typeof ds = []; let luot = 15;
  for (const c of ds.sort((a, b) => b.u.diem - a.u.diem)) {
    const d = db.get('SELECT rui_ro r, xet_at x FROM theo_dau WHERE token_id=?', c.id)!; let rr = d.r ? JSON.parse(d.r) : null;
    if (xetRuiRo && cfg.tac_tu.tham_dinh && (d.x == null || now() - d.x > DAY)) { if (luot-- <= 0) continue; rr = await xetRuiRo(chain, c.u.address); if (rr) db.run('UPDATE theo_dau SET rui_ro=?, xet_at=? WHERE token_id=?', JSON.stringify(rr), now(), c.id); }
    if (!rr?.chan.length) qua.push(c);
  }
  if (!qua.length) return 0; const g = await hoi(chain, qua.map(c => c.id)), at = now(); let k = 0;
  db.tx(() => { for (const c of qua) { const q = g.get(c.id); if (!q || Math.abs(q.gia / c.u.gia - 1) > 0.25) continue; const n = dauDai(db, cfg, c.id, c.u, q.gia, q.tk ?? c.u.tk, at); if (n) moTheoDoi(db, c.id, q.gia, q.tk ?? c.u.tk, at, 30 * DAY); k += n; } }); return k;
}
export type LayXuHuong = (chain: Chain, trang: number) => Promise<Row>;
export async function sanDai(db: DB, cfg: Config, taoToken: (t: TokenIn) => number, lay: LayXuHuong, hoi: HoiGia, now: () => number, xetRuiRo?: HoiRuiRo): Promise<{ xem: number; giu: number; mua: number; thi: number; loi: string[] }> {
  const kq = { xem: 0, giu: 0, mua: 0, thi: 0, loi: [] as string[] }; if (!cfg.quy_ao.bat) return kq; let hong: unknown;
  // Mỗi lượt bắt đầu từ một mạng khác: khi nguồn hết lượt hỏi giữa chừng thì không phải lúc nào cũng thiếu cùng một mạng.
  const mang = (['solana', 'bsc', 'base'] as Chain[]).filter(m => cfg.mang[m]), dau = Math.floor(now() / (30 * MIN)) % Math.max(1, mang.length);
  for (const chain of [...mang.slice(dau), ...mang.slice(0, dau)]) {
    const ds = new Map<string, XuHuong>(); try { for (const tr of [1, 2]) for (const x of docXuHuong(chain, await lay(chain, tr), now())) ds.set(x.address, x); } catch (e) { hong = e; kq.loi.push(chain); if (!ds.size) continue; }
    const at = now(), thi: { id: number; u: XuHuong & { ngan: 'tuan' | 'thang'; diem: number; gio: number } }[] = [], dat: { id: number; x: XuHuong; ngan: 'tuan' | 'thang'; diem: number; ly_do: Row[] }[] = []; kq.xem += ds.size;
    db.tx(() => {
      for (const x of ds.values()) {
        const ngan = hangMuc(x); if (!ngan) continue; let id: number; try { id = taoToken({ chain, address: x.address, symbol: x.symbol, name: x.name, source: 'geckoterminal', receivedAt: at }); } catch { continue; } kq.giu++;
        let d = db.get('SELECT * FROM theo_dau WHERE token_id=?', id); if (!d || at - d.lan_cuoi > 2 * DAY) { d = { lan_dau: at, lan_cuoi: 0, so_lan: 0, gia_dau: x.gia, tk_dau: x.tk, trang_thai: 'theo_doi' }; db.run('DELETE FROM theo_dau WHERE token_id=?', id); }
        const c = chamDiem(x, d as { lan_dau: number }, ngan, at), so_lan = d.so_lan + (at - d.lan_cuoi >= 20 * MIN ? 1 : 0), k = DK[ngan];
        db.insert('theo_dau', { token_id: id, ngan, lan_dau: d.lan_dau, lan_cuoi: at, so_lan, gia_dau: d.gia_dau, gia: x.gia, tk_dau: d.tk_dau, thanh_khoan: x.tk, von_hoa: x.von_hoa, tuoi_ngay: x.tuoi_ngay, diem: c.diem, ly_do: JSON.stringify(c.ly_do), trang_thai: d.trang_thai, rui_ro: d.rui_ro, xet_at: d.xet_at }, 'OR REPLACE');
        const u = { ...x, ngan, diem: c.diem, gio: (at - d.lan_dau) / HOUR }; if (muonDai(db, id, u).length) thi.push({ id, u });
        // Đủ thời gian quan sát, đủ người mua, giá và thanh khoản không sụp từ lần thấy đầu.
        if (so_lan >= k.lan && at - d.lan_dau >= k.gio * HOUR && x.nguoi_mua >= k.mua && c.diem >= luatCua(db, ngan).diem_min! && x.gia >= d.gia_dau * 0.7 && x.tk >= d.tk_dau * 0.8) dat.push({ id, x, ngan, ...c }); else db.run("UPDATE theo_dau SET trang_thai='theo_doi' WHERE token_id=?", id);
      }
    });
    kq.thi += await vaoThi(db, cfg, chain, thi, hoi, now, xetRuiRo);
    for (const c of dat.sort((a, b) => b.diem - a.diem).slice(0, 8)) {
      // Còn chỗ và còn tiền thì mới tốn lượt thẩm định.
      const dot = dotQuy(db, cfg, now()), dia = db.get('SELECT address a FROM tokens WHERE id=?', c.id)!.a, dau = (tt: string) => db.run('UPDATE theo_dau SET trang_thai=? WHERE token_id=?', tt, c.id), thu = mua(db, cfg, dot, c.ngan, null, c.id, c.x.gia, c.x.tk, now()); if (thu !== 'mua') { dau(thu); continue; }
      if (db.get("SELECT 1 FROM tim_token WHERE token_id=? AND ngan=? AND quyet_dinh='rui_ro' AND tim_at>?", c.id, c.ngan, now() - DAY)) { dau('rui_ro'); continue; }
      const rr = xetRuiRo && cfg.tac_tu.tham_dinh ? await xetRuiRo(chain, dia) : null, q = (await hoi(chain, [c.id])).get(c.id), t = now(); if (!q || Math.abs(q.gia / c.x.gia - 1) > 0.25) continue;
      db.tx(() => {
        const r: Row = { token_id: c.id, bo_loc_id: 0, ngan: c.ngan, diem: c.diem, tim_at: t, bac: 0, giai_doan: 'da_chuyen', gia: q.gia, von_hoa: c.x.von_hoa * q.gia / c.x.gia, thanh_khoan: q.tk ?? c.x.tk, volume: c.x.vol24, ty_le_mua: c.x.nguoi_mua / Math.max(1, c.x.nguoi_ban), tuoi_phut: c.x.tuoi_ngay * 1440, rui_ro: rr ? JSON.stringify(rr) : null, dat: 1, ly_do: JSON.stringify(c.ly_do), muc_tieu_x: MUC_TIEU[c.ngan], quyet_dinh: 'mua', x_nay: 1, dinh_x: 1, dinh_at: t, day_x: 1, mau: 1, cuoi_at: t };
        const id = db.insert('tim_token', r).id; moTheoDoi(db, c.id, r.gia, r.thanh_khoan, t, 30 * DAY); const m = rr?.chan.length ? 'rui_ro' : mua(db, cfg, dot, c.ngan, id, c.id, r.gia, r.thanh_khoan, t); db.update('tim_token', id, { quyet_dinh: m }); dau(m);
        if (m === 'rui_ro') ghiViec(db, 'rui_ro', `Chặn ${c.x.symbol} ở ngăn ${c.ngan === 'tuan' ? 'tuần' : 'tháng'}: ${rr!.chan.join(', ')}`, t); if (m === 'mua') kq.mua++;
      });
    }
  }
  if (!kq.xem && hong) throw hong;
  ghiViec(db, 'san_token', `Theo dấu dài hạn: xem ${kq.xem} token, giữ ${kq.giu} trong tầm ngắm, mua ảo ${kq.mua}`, now()); return kq;
}
export const donDau = (db: DB, now: number) => db.run('DELETE FROM theo_dau WHERE lan_cuoi<?', now - 30 * DAY).changes;
export const xemDau = (db: DB): Row[] => db.all('SELECT d.*, t.symbol, t.chain, t.address FROM theo_dau d JOIN tokens t ON t.id=d.token_id ORDER BY d.diem DESC LIMIT 200').map(r => ({ ...r, ly_do: JSON.parse(r.ly_do) }));
