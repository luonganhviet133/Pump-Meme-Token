/** Nhận diện Smart Money Concepts chỉ bằng nến đã đóng. Đỉnh và đáy chỉ được dùng sau khi có đủ n nến xác nhận,
 *  nên kết quả thử trên quá khứ và khi chạy thật đi cùng một đường tính. */
export type Nen = { t: number; o: number; h: number; l: number; c: number };
/** khung: phút của nến vào lệnh. huong: phút của nến xét xu hướng lớn. n: số nến xác nhận đỉnh đáy. quet: số nến gần nhất phải có cú quét thanh khoản, 0 là không cần.
 *  vung: vùng đặt lệnh chờ. rr: chốt lời gấp mấy lần rủi ro. nua: chỉ mua ở nửa dưới, bán ở nửa trên của nhịp. phien: chỉ vào trong phiên London và New York. cho: lệnh chờ sống mấy nến. giu: giữ tối đa mấy giờ. toi_thieu: khoảng cắt lỗ nhỏ nhất theo phần giá, vì cắt lỗ quá sát thì phí ăn hết lãi.
 *  trong_ngay: hủy lệnh chờ và đóng lệnh đang mở lúc nửa đêm giờ Việt Nam. dung_lai: ngày đã lãi từ mấy R thì không vào lệnh mới.
 *  keo: tới mốc chốt lời thì không đóng mà khóa lãi, mức khóa cách giá tốt nhất bấy nhiêu R và chỉ dời theo chiều có lãi.
 *  keo_tu: bắt đầu khóa từ mấy R, bỏ trống là từ mốc chốt lời. keo_phan: thay cho keo, trả lại tối đa bấy nhiêu phần của mức lãi tốt nhất, nên lệnh chạy càng xa càng được thở.
 *  tran: trần lỗ bằng mấy lần khoảng cắt lỗ của cấu trúc. dao: [phút, n], lệnh chưa khóa lãi mà cấu trúc nến này phá ngược chiều thì đóng ngay, không chờ tới trần. */
export type LuatSmc = { khung: number; huong: number; n: number; quet: number; vung: 'ob' | 'fvg' | 'ob_fvg'; rr: number; nua: boolean; phien: boolean; cho: number; giu: number; toi_thieu?: number; trong_ngay?: boolean; dung_lai?: number; keo?: number; keo_tu?: number; keo_phan?: number; tran?: number; dao?: [number, number] };
export type TinSmc = { i: number; t: number; chieu: 1 | -1; vao: number; sl: number; tp: number; kieu: 'BOS' | 'CHoCH'; quet: boolean; ly_do: string };
export type Gia = { maker: number; taker: number; truot: number; funding: number };

/** Gộp nến nhỏ thành nến lớn, chỉ trả nến đã đủ. */
export function gop(a: Nen[], phut: number, goc = 15): Nen[] {
  if (phut === goc) return a; const ms = phut * 6e4, can = phut / goc, r: Nen[] = []; let x: Nen | null = null, dem = 0;
  for (const b of a) { const t = Math.floor(b.t / ms) * ms; if (!x || x.t !== t) { x = { t, o: b.o, h: b.h, l: b.l, c: b.c }; dem = 0; } else { x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); x.c = b.c; } if (++dem === can) r.push(x); }
  return r;
}
type Cau = { huong: Int8Array; pha: Int8Array; dinh: Float64Array; day: Float64Array; iDinh: Int32Array; iDay: Int32Array };
/** Cấu trúc thị trường tại từng nến: xu hướng, cú phá cấu trúc (1 BOS, 2 CHoCH, dấu là chiều) và đỉnh đáy xác nhận gần nhất trước cú phá. */
export function cauTruc(a: Nen[], n: number): Cau {
  const N = a.length, r: Cau = { huong: new Int8Array(N), pha: new Int8Array(N), dinh: new Float64Array(N).fill(NaN), day: new Float64Array(N).fill(NaN), iDinh: new Int32Array(N).fill(-1), iDay: new Int32Array(N).fill(-1) };
  let H = NaN, L = NaN, iH = -1, iL = -1, hH = false, hL = false, d = 0;
  for (let i = 0; i < N; i++) {
    const k = i - n; if (k >= n) { let laH = true, laL = true; for (let j = k - n; j <= i && (laH || laL); j++) { if (j === k) continue; if (a[j]!.h >= a[k]!.h) laH = false; if (a[j]!.l <= a[k]!.l) laL = false; } if (laH) { H = a[k]!.h; iH = k; hH = true; } if (laL) { L = a[k]!.l; iL = k; hL = true; } }
    r.dinh[i] = H; r.day[i] = L; r.iDinh[i] = iH; r.iDay[i] = iL;
    if (hH && a[i]!.c > H) { r.pha[i] = d === 1 ? 1 : 2; d = 1; hH = false; } else if (hL && a[i]!.c < L) { r.pha[i] = d === -1 ? -1 : -2; d = -1; hL = false; }
    r.huong[i] = d;
  }
  return r;
}
export function atr(a: Nen[], n = 14): Float64Array { const r = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { const x = a[i]!, p = a[i - 1]?.c ?? x.o, tr = Math.max(x.h, p) - Math.min(x.l, p); r[i] = i ? r[i - 1]! + (tr - r[i - 1]!) / Math.min(n, i + 1) : tr; } return r; }

/** Mọi điểm vào lệnh trong chuỗi nến của khung vào lệnh. Tín hiệu ở nến i chỉ dùng dữ liệu tới lúc nến i đóng. */
export function tinHieu(a: Nen[], lon: Nen[], L: LuatSmc): TinSmc[] {
  const s = cauTruc(a, L.n), S = cauTruc(lon, 3), A = atr(a), r: TinSmc[] = [], ms = L.khung * 6e4, MS = L.huong * 6e4; let j = -1;
  let qLen = -1e9, qXuong = -1e9;
  for (let i = 30; i < a.length; i++) {
    const b = a[i]!, dong = b.t + ms, p = i - 1; while (j + 1 < lon.length && lon[j + 1]!.t + MS <= dong) j++;
    // Quét thanh khoản: râu nến vượt đáy (đỉnh) đã xác nhận rồi đóng cửa quay lại.
    if (b.l < s.day[p]! && b.c > s.day[p]!) qLen = i; if (b.h > s.dinh[p]! && b.c < s.dinh[p]!) qXuong = i;
    const f = s.pha[i]!; if (!f || j < 0) continue; const c = (f > 0 ? 1 : -1) as 1 | -1; if (S.huong[j] !== c) continue;
    const coQuet = i - (c > 0 ? qLen : qXuong) <= (L.quet || 20); if (L.quet && !coQuet) continue;
    if (L.phien) { const g = new Date(dong).getUTCHours(); if (g < 7 || g >= 20) continue; }
    // Gốc của nhịp: đáy (đỉnh) thấp nhất từ đỉnh (đáy) vừa bị phá tới nay.
    const tu = Math.max(0, c > 0 ? s.iDinh[i]! : s.iDay[i]!); let g = tu; for (let k = tu; k <= i; k++) if (c > 0 ? a[k]!.l <= a[g]!.l : a[k]!.h >= a[g]!.h) g = k; const goc = c > 0 ? a[g]!.l : a[g]!.h;
    // Khối lệnh: nến ngược chiều cuối cùng trước nhịp đẩy. FVG: khoảng trống giữa nến k-2 và nến k gần gốc nhịp nhất.
    let ob: [number, number] | null = null, fvg: [number, number] | null = null; for (let k = Math.min(g + 1, i); k >= Math.max(0, g - 5); k--) if ((a[k]!.c - a[k]!.o) * c < 0) { ob = [a[k]!.l, a[k]!.h]; break; }
    for (let k = Math.max(g + 2, 2); k <= i; k++) { const lo = c > 0 ? a[k - 2]!.h : a[k]!.h, hi = c > 0 ? a[k]!.l : a[k - 2]!.l; if (hi - lo > 0.1 * A[i]!) { fvg = [lo, hi]; break; } }
    if ((L.vung !== 'fvg' && !ob) || (L.vung !== 'ob' && !fvg)) continue; const v = L.vung === 'fvg' ? fvg! : ob!;
    const vao = c > 0 ? v[1] : v[0], sl = goc - c * 0.1 * A[i]!, R = (vao - sl) * c; if (!(R > 0) || (b.c - vao) * c <= 0 || R / vao < (L.toi_thieu ?? 0.002) || R / vao > 0.05) continue;
    if (L.nua && (vao - goc) / ((c > 0 ? b.h : b.l) - goc) > 0.5) continue;
    r.push({ i, t: dong, chieu: c, vao, sl, tp: vao + c * L.rr * R, kieu: Math.abs(f) === 2 ? 'CHoCH' : 'BOS', quet: coQuet, ly_do: `${Math.abs(f) === 2 ? 'CHoCH' : 'BOS'} ${c > 0 ? 'tăng' : 'giảm'}, thuận xu hướng ${L.huong / 60} giờ${coQuet ? ', vừa quét thanh khoản' : ''}, chờ giá về ${L.vung === 'fvg' ? 'FVG' : L.vung === 'ob' ? 'khối lệnh' : 'khối lệnh có FVG'}` });
  }
  return r;
}
export type Lenh = { tt: 'cho' | 'mo' | 'dong' | 'huy'; chieu: number; vao: number; sl: number; tp: number; cat?: number | null; het_cho: number; giu: number; mo_at: number | null; dong_at: number | null; gia_dong: number | null; ly_do_dong: string | null };
/** Ngày theo giờ Việt Nam. */
export const ngayVn = (t: number): number => Math.floor((t + 252e5) / 864e5);
/** Đưa một nến nhỏ vừa đóng qua một lệnh. Nến chạm cả hai đầu thì tính là lỗ; nến vừa khớp không được tính chốt lời. */
export function buoc(l: Lenh, b: Nen, phut: number, L: Pick<LuatSmc, 'trong_ngay' | 'keo' | 'keo_tu' | 'keo_phan'> = {}, nguoc = false): void {
  const het = b.t + phut * 6e4, c = l.chieu, hetNgay = !!L.trong_ngay && ngayVn(het) > ngayVn(b.t); let vuaKhop = false; if (l.tt === 'dong' || l.tt === 'huy') return;
  // Phải đi xuyên qua giá chờ mới tính là khớp, vì chạm đúng giá thì chưa chắc tới lượt.
  if (l.tt === 'cho') { if (c > 0 ? b.l < l.vao : b.h > l.vao) { l.tt = 'mo'; l.mo_at = b.t; vuaKhop = true; } else { if ((c > 0 ? b.h >= l.tp : b.l <= l.tp) || het >= l.het_cho || hetNgay) { l.tt = 'huy'; l.dong_at = het; l.ly_do_dong = het >= l.het_cho || hetNgay ? 'het_cho' : 'lo_nhip'; } return; } }
  const dong = (g: number, y: string): void => { l.tt = 'dong'; l.dong_at = het; l.gia_dong = g; l.ly_do_dong = y; };
  const sl = l.cat ?? l.sl, khoa = L.keo || L.keo_phan; if (nguoc && !vuaKhop && !l.cat) return dong(b.o, 'dao_chieu');
  if (c > 0 ? b.l <= sl : b.h >= sl) dong(vuaKhop ? sl : c > 0 ? Math.min(sl, b.o) : Math.max(sl, b.o), l.cat ? 'khoa_lai' : 'cat_lo'); else if (!khoa && !vuaKhop && (c > 0 ? b.h > l.tp : b.l < l.tp)) dong(l.tp, 'chot_loi'); else if (hetNgay) dong(b.c, 'het_ngay'); else if (het - l.mo_at! >= l.giu * 36e5) dong(b.c, 'het_gio');
  // Mức khóa dời sau khi xét xong nến, nên chỉ có tác dụng từ nến kế tiếp.
  if (khoa && !vuaKhop && l.tt === 'mo') { const R = Math.abs(l.vao - l.sl), tot = c > 0 ? b.h : b.l, k = L.keo_phan ? l.vao + (tot - l.vao) * (1 - L.keo_phan) : tot - c * L.keo! * R; if ((tot - (L.keo_tu ? l.vao + c * L.keo_tu * R : l.tp)) * c <= 0) return; l.cat = c > 0 ? Math.max(l.cat ?? k, k) : Math.min(l.cat ?? k, k); }
}
/** Lãi lỗ theo phần trăm giá vào, đã trừ phí hai chiều, trượt giá khi cắt lỗ và phí funding ước tính. */
export function laiPhan(l: Lenh, g: Gia): number {
  const cham = l.ly_do_dong !== 'chot_loi', gia = l.gia_dong! * (1 - l.chieu * (cham ? g.truot : 0)); return ((gia - l.vao) * l.chieu) / l.vao - g.maker - (cham ? g.taker : g.maker) - (g.funding * (l.dong_at! - l.mo_at!)) / 288e5;
}
