import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import { fetchJson, Limiter } from './adapters/http.ts';
import type { KhoNen, Nguon } from './day-trade.ts';
import { atr, buoc, cauTruc, laiPhan, ngayVn, tinHieu, type Gia, type Lenh, type LuatSmc, type Nen, type TinSmc } from './smc.ts';
import { THU_BTC } from './btc-thu.ts';
import { MIN } from './util.ts';

/** Mua bán BTC đòn bẩy trên Aster, sàn hợp đồng chạy trên BNB Chain. Chỉ đọc giá công khai, mọi lệnh đều là giả lập.
 *  Phí bậc thường của Aster: lệnh chờ 0%, lệnh thị trường 0,04%. Trượt giá và funding là ước tính, luôn tính là chi phí. */
export const GIA_ASTER: Gia = { maker: 0, taker: 0.0004, truot: 0.0002, funding: 0.0001 };
/** Phần giá dành cho ký quỹ duy trì: giá thanh lý cách giá vào 1/đòn bẩy trừ mức này. Lấy cao hơn mức các nguồn ghi (0,33%) cho thận trọng. */
export const DUY_TRI = 0.005;
const A: LuatSmc = { khung: 15, huong: 1440, n: 3, quet: 0, vung: 'fvg', rr: 20, nua: false, phien: false, cho: 12, giu: 24, toi_thieu: 0.002, trong_ngay: true };
/** Mức giá trong ngày: hom_qua là đỉnh đáy hôm trước, phien_a là đỉnh đáy từ 7 đến 14 giờ Việt Nam, dinh_day là đỉnh đáy đã đủ 12 nến xác nhận.
 *  pha: đóng cửa vượt mức thì đi theo. quet: râu nến vượt mức rồi đóng cửa quay lại thì đi ngược. */
export type Muc = { muc: 'hom_qua' | 'phien_a' | 'dinh_day'; kieu: 'pha' | 'quet'; thuan: boolean };
/** ngay: vào lệnh thị trường ở giá mở của phút kế tiếp, không chờ giá quay lại vùng. */
export type CachVao = { ten: string; mo_ta: string; L: LuatSmc; ngay?: boolean; M?: Muc };
export const VAO: Record<string, CachVao> = {
  n_f15: { ten: 'FVG 15 phút, hướng ngày', mo_ta: 'Phá cấu trúc nến 15 phút thuận xu hướng ngày, chờ giá về FVG', L: A },
  n_f15_h4: { ten: 'FVG 15 phút, hướng 4 giờ', mo_ta: 'Phá cấu trúc nến 15 phút thuận xu hướng 4 giờ, chờ giá về FVG', L: { ...A, huong: 240 } },
  n_f15_h1: { ten: 'FVG 15 phút, hướng 1 giờ', mo_ta: 'Phá cấu trúc nến 15 phút thuận xu hướng 1 giờ, chờ giá về FVG', L: { ...A, huong: 60 } },
  n_k15: { ten: 'Khối lệnh 15 phút', mo_ta: 'Phá cấu trúc nến 15 phút thuận xu hướng ngày, chờ giá về khối lệnh', L: { ...A, vung: 'ob' } },
  n_f5: { ten: 'FVG 5 phút, hướng 1 giờ', mo_ta: 'Phá cấu trúc nến 5 phút thuận xu hướng 1 giờ, chờ giá về FVG', L: { ...A, khung: 5, huong: 60, n: 6 } },
  n_f5_ng: { ten: 'FVG 5 phút, hướng ngày', mo_ta: 'Phá cấu trúc nến 5 phút thuận xu hướng ngày, chờ giá về FVG', L: { ...A, khung: 5, n: 6 } },
  n_k1: { ten: 'Khối lệnh có FVG 1 phút', mo_ta: 'Nến 1 phút thuận xu hướng 1 giờ', L: { ...A, khung: 1, huong: 60, n: 6, vung: 'ob_fvg' } },
  n_hq_pha: { ten: 'Phá đỉnh đáy hôm qua', mo_ta: 'Nến 30 phút đóng cửa vượt đỉnh hoặc đáy hôm qua, thuận xu hướng 4 giờ, vào ngay', L: { ...A, khung: 30, huong: 240 }, ngay: true, M: { muc: 'hom_qua', kieu: 'pha', thuan: true } },
  n_hq_quet: { ten: 'Quét đỉnh đáy hôm qua', mo_ta: 'Râu nến 15 phút vượt đỉnh hoặc đáy hôm qua rồi quay lại, vào ngược chiều cú quét', L: { ...A, huong: 240 }, ngay: true, M: { muc: 'hom_qua', kieu: 'quet', thuan: false } },
  n_a_pha: { ten: 'Phá biên độ phiên Á', mo_ta: 'Nến 15 phút đóng cửa vượt biên độ từ 7 đến 14 giờ, vào ngay theo chiều phá', L: { ...A, huong: 240 }, ngay: true, M: { muc: 'phien_a', kieu: 'pha', thuan: false } },
  n_a_quet: { ten: 'Quét biên độ phiên Á', mo_ta: 'Râu nến 15 phút vượt biên độ từ 7 đến 14 giờ rồi quay lại, vào ngược chiều cú quét', L: { ...A, huong: 240 }, ngay: true, M: { muc: 'phien_a', kieu: 'quet', thuan: false } },
  n_q60: { ten: 'Quét đỉnh đáy 1 giờ', mo_ta: 'Râu nến 1 giờ vượt đỉnh hoặc đáy gần nhất rồi quay lại, vào ngược chiều cú quét', L: { ...A, khung: 60, huong: 240 }, ngay: true, M: { muc: 'dinh_day', kieu: 'quet', thuan: false } },
};
/** Gói chạy nhiều cách vào trên cùng một sổ để ngày nào cũng có lệnh. Lãi lỗ của gói là tổng các cách vào. */
export const GOI: Record<string, { ten: string; gom: string[] }> = {
  g_ngay: { ten: 'Gói mỗi ngày', gom: ['n_f15', 'n_k15', 'n_hq_pha'] },
  g_fvg: { ten: 'Gói FVG 15 phút', gom: ['n_f15', 'n_f15_h4', 'n_f15_h1'] },
  g_nhieu: { ten: 'Gói nhiều lệnh', gom: ['n_f15', 'n_k15', 'n_f15_h1', 'n_f5', 'n_hq_pha', 'n_q60'] },
};
/** Sau giờ này theo giờ Việt Nam thì không vào lệnh mới, để lệnh còn thời gian chạy trước nửa đêm. */
export const GIO_NGUNG = 22;
const gioVn = (t: number): number => ((t + 252e5) % 864e5) / 36e5;
/** Tín hiệu theo mức giá trong ngày. Mỗi ngày mỗi chiều chỉ lấy lần đầu, riêng dinh_day lấy mọi lần. */
function tinMuc(a: Nen[], lon: Nen[], L: LuatSmc, M: Muc): TinSmc[] {
  const T = atr(a), ms = L.khung * MIN, MS = L.huong * MIN, C = M.muc === 'dinh_day' ? cauTruc(a, 12) : null, X = cauTruc(lon, 3), r: TinSmc[] = [], da = new Set<string>(); let j = -1, d = -1, H = 0, D = Infinity, pH = 0, pD = 0;
  for (let i = 0; i < a.length; i++) {
    const b = a[i]!, dong = b.t + ms, x = ngayVn(b.t), g = gioVn(b.t); if (x !== d) { pH = H; pD = D; H = 0; D = Infinity; d = x; } while (j + 1 < lon.length && lon[j + 1]!.t + MS <= dong) j++;
    let cao = 0, thap = 0; if (C) { if (i) { cao = C.dinh[i - 1]!; thap = C.day[i - 1]!; } } else if (M.muc === 'hom_qua') { cao = pH; thap = pD; } else if (g >= 14) { cao = H; thap = D; }
    if (M.muc === 'hom_qua' || g >= 7 && g < 14) { H = Math.max(H, b.h); D = Math.min(D, b.l); }
    if (i < 40 || !cao || !Number.isFinite(thap)) continue; const pc = a[i - 1]!.c;
    const c = M.kieu === 'pha' ? (b.c > cao && pc <= cao ? 1 : b.c < thap && pc >= thap ? -1 : 0) : b.l < thap && b.c > thap ? 1 : b.h > cao && b.c < cao ? -1 : 0; if (!c || (M.thuan && (j < 0 || X.huong[j] !== c))) continue;
    if (!C) { const k = `${x}:${c}`; if (da.has(k)) continue; da.add(k); }
    const giua = (cao + thap) / 2, sl = M.kieu === 'quet' ? (c > 0 ? b.l : b.h) - c * 0.1 * T[i]! : c > 0 ? Math.max(giua, b.c - 2 * T[i]!) : Math.min(giua, b.c + 2 * T[i]!); if ((b.c - sl) * c <= 0) continue;
    r.push({ i, t: dong, chieu: c as 1 | -1, vao: b.c, sl, tp: b.c, kieu: 'BOS', quet: M.kieu === 'quet', ly_do: `${M.kieu === 'pha' ? 'Phá' : 'Quét'} ${(M.kieu === 'pha') === c > 0 ? 'đỉnh' : 'đáy'} ${M.muc === 'hom_qua' ? 'hôm qua' : M.muc === 'phien_a' ? 'phiên Á' : 'gần nhất'}` });
  }
  return r;
}
export const tinVao = (v: CachVao, a: Nen[], lon: Nen[]): TinSmc[] => v.M ? tinMuc(a, lon, v.L, v.M) : tinHieu(a, lon, v.L);
/** rr: chốt theo số lần rủi ro. phan: chốt khi giá đi được bấy nhiêu phần. keo_phan: từ mốc rr thì khóa lãi, trả lại tối đa bấy nhiêu phần. khong_cat: không đặt cắt lỗ, giữ tới khi bị thanh lý. */
export type CachRa = { ten: string; nhom: 'chot' | 'phan' | 'khoa' | 'gong'; rr?: number; phan?: number; keo_phan?: number; khong_cat?: boolean };
export const RA: Record<string, CachRa> = {
  r05: { ten: 'Chốt 0,5R', nhom: 'chot', rr: 0.5 }, r1: { ten: 'Chốt 1R', nhom: 'chot', rr: 1 }, r15: { ten: 'Chốt 1,5R', nhom: 'chot', rr: 1.5 }, r2: { ten: 'Chốt 2R', nhom: 'chot', rr: 2 }, r3: { ten: 'Chốt 3R', nhom: 'chot', rr: 3 }, r5: { ten: 'Chốt 5R', nhom: 'chot', rr: 5 }, r10: { ten: 'Chốt 10R', nhom: 'chot', rr: 10 },
  p20: { ten: 'Chốt +20% ký quỹ', nhom: 'phan', phan: 0.01 }, p50: { ten: 'Chốt +50% ký quỹ', nhom: 'phan', phan: 0.025 }, p100: { ten: 'Chốt +100% ký quỹ', nhom: 'phan', phan: 0.05 },
  k1: { ten: 'Từ 1R khóa lãi, trả lại 30%', nhom: 'khoa', rr: 1, keo_phan: 0.3 }, k1x: { ten: 'Từ 1R khóa lãi, trả lại 50%', nhom: 'khoa', rr: 1, keo_phan: 0.5 }, k2x: { ten: 'Từ 2R khóa lãi, trả lại 50%', nhom: 'khoa', rr: 2, keo_phan: 0.5 },
  g20: { ten: 'Không cắt lỗ, chốt +20%', nhom: 'gong', phan: 0.01, khong_cat: true }, g50: { ten: 'Không cắt lỗ, chốt +50%', nhom: 'gong', phan: 0.025, khong_cat: true },
};
export const BO_CHINH = 'g_ngay:p100';
const TRE = 5 * MIN;

export type LenhBtc = Lenh & { ngay: boolean; ra: CachRa; db: number };
const chot = (s: Pick<TinSmc, 'chieu' | 'sl'>, vao: number, x: CachRa): number => vao + s.chieu * (x.phan ? x.phan * vao : x.rr! * Math.abs(vao - s.sl));
const thanhLy = (chieu: number, vao: number, db: number): number => vao * (1 - chieu * (1 / db - DUY_TRI));
/** Kế hoạch lệnh từ một tín hiệu. Trả null khi đã quá giờ ngừng vào lệnh, cắt lỗ quá sát, hoặc mức cắt lỗ nằm ngoài giá thanh lý vì lệnh sẽ cháy trước khi kịp cắt. */
export function lapLenh(s: TinSmc, v: CachVao, x: CachRa, db: number): LenhBtc | null {
  if (gioVn(s.t) >= GIO_NGUNG || Math.abs(s.vao - s.sl) / s.vao < 0.002) return null; const tl = thanhLy(s.chieu, s.vao, db); if ((s.sl - tl) * s.chieu <= 0) return null;
  return { tt: 'cho', chieu: s.chieu, vao: s.vao, sl: x.khong_cat ? tl : s.sl, tp: chot(s, s.vao, x), cat: null, het_cho: s.t + v.L.cho * v.L.khung * MIN, giu: v.L.giu, mo_at: null, dong_at: null, gia_dong: null, ly_do_dong: null, ngay: !!v.ngay, ra: x, db };
}
/** Đưa một nến 1 phút qua lệnh. Lệnh vào ngay khớp ở giá mở của nến đầu tiên. */
export function buocBtc(l: LenhBtc, b: Nen): void {
  if (l.ngay && l.tt === 'cho') { const goc = l.sl; l.vao = b.o; if (l.ra.khong_cat) l.sl = thanhLy(l.chieu, b.o, l.db); if ((b.o - l.sl) * l.chieu <= 0 || (l.sl - thanhLy(l.chieu, b.o, l.db)) * l.chieu < 0) { l.tt = 'huy'; l.dong_at = b.t + MIN; l.ly_do_dong = 'lo_nhip'; return; } l.tp = chot({ chieu: l.chieu as 1 | -1, sl: goc }, b.o, l.ra); l.tt = 'mo'; l.mo_at = b.t; }
  buoc(l, b, 1, { keo_phan: l.ra.keo_phan, trong_ngay: true }); if (l.tt === 'dong' && l.ra.khong_cat && l.ly_do_dong === 'cat_lo') l.ly_do_dong = 'thanh_ly';
}
/** Lãi lỗ theo phần ký quỹ. Bị thanh lý là mất hết ký quỹ, và không lệnh nào mất quá số đó. */
export function laiKyQuy(l: LenhBtc): number { return l.ly_do_dong === 'thanh_ly' ? -1 : Math.max(-1, (laiPhan(l, GIA_ASTER) - (l.ngay ? GIA_ASTER.taker + GIA_ASTER.truot : 0)) * l.db); }
/** Chạy một bộ trên cả chuỗi nến, mỗi lúc một lệnh, cùng đường tính với lúc chạy hằng ngày. */
export function thuBo(tin: TinSmc[], n1: Nen[], v: CachVao, x: CachRa, db: number): { mo_at: number; dong_at: number; lai: number; ly_do: string; chieu: number }[] {
  const r = []; let ban = 0; const t0 = n1[0]!.t;
  for (const s of tin) { if (s.t < ban) continue; const l = lapLenh(s, v, x, db); if (!l) continue; let k = Math.max(0, Math.round((s.t + MIN - t0) / MIN)); for (; k < n1.length && l.tt !== 'dong' && l.tt !== 'huy'; k++) buocBtc(l, n1[k]!); if (!l.dong_at) break; ban = l.dong_at; if (l.tt === 'dong') r.push({ mo_at: l.mo_at!, dong_at: l.dong_at, lai: laiKyQuy(l), ly_do: l.ly_do_dong!, chieu: l.chieu }); }
  return r;
}

const lim = new Limiter(120), F = 'https://fapi.asterdex.com/fapi/v1', TEN: Record<number, string> = { 1: '1m', 5: '5m', 15: '15m', 30: '30m', 60: '1h', 240: '4h', 1440: '1d' };
/** Giá công khai của Aster, không cần khóa hay ví. */
export const aster = (signal?: AbortSignal): Nguon => ({
  nen: async (c, p, n, tu) => ((await fetchJson(`${F}/klines?symbol=${c}USDT&interval=${TEN[p]}&limit=${n}${tu ? `&startTime=${tu}` : ''}`, { signal, limiter: lim })) as any[]).map(x => ({ t: Number(x[0]), o: Number(x[1]), h: Number(x[2]), l: Number(x[3]), c: Number(x[4]) })),
  gia: async () => ({ BTC: Number(((await fetchJson(`${F}/ticker/price?symbol=BTCUSDT`, { signal, limiter: lim })) as Row).price) }),
});
type Bao = (khoa: string, tin: string) => void;
const CHU: Record<string, string> = { chot_loi: 'Chốt lời', cat_lo: 'Cắt lỗ', khoa_lai: 'Khóa lãi', het_gio: 'Hết giờ giữ', thanh_ly: 'Bị thanh lý', het_ngay: 'Đóng cuối ngày' };

/** Một lượt mỗi phút: đưa nến mới qua các lệnh đang có rồi nhận tín hiệu ở nến vừa đóng cho mọi cách thoát. */
export async function chayBtc(db: DB, cfg: Config, kho: KhoNen, now: number, bao: Bao = () => {}): Promise<{ moi: number; mo: number }> {
  // Lệnh chưa khớp thì theo mức ký quỹ mới nhất, lệnh đã mở giữ mức cũ.
  db.run("UPDATE btc_lenh SET ky_quy=? WHERE tt='cho' AND ky_quy<>?", cfg.quy_btc.ky_quy_usd, cfg.quy_btc.ky_quy_usd);
  const q = cfg.quy_btc, dang = db.all("SELECT * FROM btc_lenh WHERE tt IN ('cho','mo')"); if (!db.setting('btc_ngay_tu')) db.setSetting('btc_ngay_tu', String(now)); const [chinhVao, chinhRa] = BO_CHINH.split(':') as [string, string], gomChinh = GOI[chinhVao]?.gom ?? [chinhVao]; let n1 = await kho.lay('BTC', 1, now), moi = 0;
  const cuoi = n1.at(-1); if (dang.length && n1.length) { const som = Math.min(...dang.map(d => d.xet_den)); if (n1[0]!.t > som) n1 = await kho.tu('BTC', 1, som, now); }
  const nen = new Map<number, Nen[]>(); for (const p of new Set(Object.values(VAO).flatMap(v => [v.L.khung, v.L.huong]))) nen.set(p, await kho.lay('BTC', p, now));
  db.tx(() => {
    if (cuoi) { db.setSetting('btc_gia', String(cuoi.c)); db.setSetting('btc_gia_at', String(cuoi.t + MIN)); }
    for (const d of dang) {
      const v = VAO[d.vao_ma], x = RA[d.ra_ma]; if (!v || !x) { db.update('btc_lenh', d.id, { tt: 'huy', dong_at: now, ly_do_dong: 'doi_bo' }); continue; } const l = { ...d, ngay: !!v.ngay, ra: x, db: d.don_bay } as unknown as LenhBtc, truoc = l.tt; let den = d.xet_den;
      for (const b of n1) if (b.t >= den) { buocBtc(l, b); den = b.t + MIN; if (l.tt === 'dong' || l.tt === 'huy') break; }
      if (den === d.xet_den) continue; const u: Row = { tt: l.tt, vao: l.vao, sl: l.sl, tp: l.tp, cat: l.cat ?? null, mo_at: l.mo_at, dong_at: l.dong_at, gia_dong: l.gia_dong, ly_do_dong: l.ly_do_dong, xet_den: den }; if (l.tt === 'dong') u.lai_usd = laiKyQuy(l) * d.ky_quy; db.update('btc_lenh', d.id, u);
      if (d.ra_ma !== chinhRa || !gomChinh.includes(d.vao_ma)) continue; const t = `BTC ${l.chieu > 0 ? 'mua' : 'bán khống'} x${d.don_bay}`, dau = '<b>BTC đòn bẩy (ảo)</b>\n';
      if (truoc === 'cho' && l.mo_at) bao(`btc:${d.id}:mo`, `${dau}Khớp ${t} ở ${l.vao.toFixed(1)}, cắt lỗ ${l.sl.toFixed(1)}, chốt lời ${l.tp.toFixed(1)}`);
      if (l.tt === 'dong') bao(`btc:${d.id}:dong`, `${dau}${CHU[l.ly_do_dong!]} ${t} ở ${l.gia_dong!.toFixed(1)}: ${u.lai_usd >= 0 ? '+' : ''}${u.lai_usd.toFixed(2)} USD`);
    }
    // Sang ngày mới thì báo sổ hôm qua của bộ chính một lần.
    const nay = ngayVn(now), truocDo = Number(db.setting('btc_ngay_bao')) || nay; if (truocDo !== nay || !db.setting('btc_ngay_bao')) db.setSetting('btc_ngay_bao', String(nay));
    if (truocDo < nay) { const x = db.get(`SELECT count(*) n, COALESCE(sum(lai_usd),0) s FROM btc_lenh WHERE tt='dong' AND ra_ma=? AND vao_ma IN (${gomChinh.map(() => '?').join(',')}) AND dong_at>? AND dong_at<=?`, chinhRa, ...gomChinh, truocDo * 864e5 - 252e5, (truocDo + 1) * 864e5 - 252e5)!; bao(`btc:ngay:${truocDo}`, `<b>BTC đòn bẩy (ảo)</b>\nHết ngày: ${x.n} lệnh, nạp ${q.von_ngay_usd} USD, rút ${(q.von_ngay_usd + x.s).toFixed(2)} USD`); }
    const ban = new Set(db.all("SELECT vao_ma, ra_ma FROM btc_lenh WHERE tt IN ('cho','mo')").map(x => `${x.vao_ma}:${x.ra_ma}`));
    for (const [vm, v] of Object.entries(VAO)) {
      // Chỉ nhận tín hiệu của nến vừa đóng. Máy tắt lúc có tín hiệu thì bỏ qua, không vào bù theo giá đã biết.
      const s = tinVao(v, nen.get(v.L.khung)!, nen.get(v.L.huong)!).at(-1); if (!s || now < s.t || now - s.t > Math.min(TRE, v.L.khung * 2 * MIN)) continue;
      for (const [rm, x] of Object.entries(RA)) { if (ban.has(`${vm}:${rm}`)) continue; const l = lapLenh(s, v, x, q.don_bay); if (!l) continue;
        moi += db.insert('btc_lenh', { vao_ma: vm, ra_ma: rm, chieu: s.chieu, ly_do: s.ly_do, tin_at: s.t, vao: l.vao, sl: l.sl, tp: l.tp, het_cho: l.het_cho, giu: l.giu, tt: 'cho', ky_quy: q.ky_quy_usd, don_bay: q.don_bay, xet_den: (Math.floor(now / MIN) + 1) * MIN }, 'OR IGNORE').changes; }
    }
  });
  return { moi, mo: db.get("SELECT count(*) n FROM btc_lenh WHERE tt='mo'")!.n };
}

/** Số liệu cho tab BTC theo ngày: bảng cách vào nhân cách thoát, các tín hiệu gần nhất và kết quả thử trên 2 năm nến cũ. */
export function xemBtc(db: DB, cfg: Config, now: number): Row {
  // Kết quả thử tính với ký quỹ 100 USD, đổi sang mức ký quỹ đang dùng.
  const q = cfg.quy_btc, h = q.ky_quy_usd / 100, gia = Number(db.setting('btc_gia')) || null, nay = ngayVn(now), tu = Number(db.setting('btc_ngay_tu')) || null, bo: Row = {}, thuoc = (v: string): string[] => [v, ...Object.keys(GOI).filter(g => GOI[g]!.gom.includes(v))];
  for (const v of [...Object.keys(GOI), ...Object.keys(VAO)]) for (const r of Object.keys(RA)) bo[`${v}:${r}`] = { n: 0, thang: 0, tong: 0, tl: 0, nay: 0, dang: 0, so_ngay: 0, ngay_lai: 0, ngay: [] };
  const chotNgay = (b: Row): void => { const g = b.ngay.at(-1); if (g) { b.so_ngay++; if (g[1] > 0) b.ngay_lai++; } };
  for (const l of db.all("SELECT vao_ma, ra_ma, dong_at, lai_usd u, ly_do_dong y FROM btc_lenh WHERE tt='dong' ORDER BY dong_at, id")) for (const v of thuoc(l.vao_ma)) {
    const b = bo[`${v}:${l.ra_ma}`]; if (!b) continue; b.n++; if (l.u > 0) b.thang++; b.tong += l.u; if (l.y === 'thanh_ly') b.tl++;
    const k = ngayVn(l.dong_at - 1); if (k === nay) b.nay += l.u; if (b.ngay.at(-1)?.[0] !== k) { chotNgay(b); b.ngay.push([k, 0, 0]); } const g = b.ngay.at(-1); g[1] += l.u; g[2]++; if (b.ngay.length > 14) b.ngay.shift();
  }
  for (const b of Object.values(bo)) chotNgay(b);
  const tin = new Map<string, Row>(), tam = (l: Row): number | null => (l.tt === 'mo' && gia ? Math.max(-1, (((gia - l.vao) * l.chieu) / l.vao - GIA_ASTER.taker) * l.don_bay) * l.ky_quy : null);
  for (const l of db.all(`SELECT * FROM btc_lenh WHERE vao_ma LIKE 'n!_%' ESCAPE '!' AND tin_at >= COALESCE((SELECT min(tin_at) FROM (SELECT DISTINCT vao_ma, tin_at FROM btc_lenh WHERE vao_ma LIKE 'n!_%' ESCAPE '!' ORDER BY tin_at DESC LIMIT 200)), 0) ORDER BY tin_at DESC, id`)) {
    const k = `${l.vao_ma}:${l.tin_at}`; if (!tin.has(k)) tin.set(k, { vao_ma: l.vao_ma, tin_at: l.tin_at, chieu: l.chieu, ly_do: l.ly_do, ky_quy: l.ky_quy, don_bay: l.don_bay, ra: {} });
    const t = tam(l); if (l.tt === 'mo') for (const v of thuoc(l.vao_ma)) if (bo[`${v}:${l.ra_ma}`]) bo[`${v}:${l.ra_ma}`].dang += t ?? 0;
    tin.get(k)!.ra[l.ra_ma] = { tt: l.tt, vao: l.vao, sl: l.cat ?? l.sl, khoa: !!l.cat, tp: l.tp, mo_at: l.mo_at, dong_at: l.dong_at, dong: l.gia_dong, y: l.ly_do_dong, u: l.lai_usd ?? t };
  }
  return { bat: q.bat, tu, nay, qua: tu ? Math.max(1, nay - ngayVn(tu) + 1) : 0, gia, gia_at: Number(db.setting('btc_gia_at')) || null, von: q.von_ngay_usd, ky_quy: q.ky_quy_usd, don_bay: q.don_bay, chinh: BO_CHINH, gio_ngung: GIO_NGUNG,
    vao: [...Object.entries(GOI).map(([ma, g]) => ({ ma, ten: g.ten, goi: true, gom: g.gom, mo_ta: `Gồm ${g.gom.map(x => VAO[x]!.ten).join('; ')}` })), ...Object.entries(VAO).map(([ma, v]) => ({ ma, ten: v.ten, mo_ta: v.mo_ta, gom: [ma] }))], ra: Object.entries(RA).map(([ma, x]) => ({ ma, ten: x.ten, nhom: x.nhom })), bo, tin: [...tin.values()], thu: { ...THU_BTC, bo: Object.fromEntries(Object.entries(THU_BTC.bo).map(([k, t]) => [k, { ...t, ngay: t.ngay * h, xau: t.xau * h, sut: t.sut * h, ky: t.ky.map(x => x * h) }])) } };
}
