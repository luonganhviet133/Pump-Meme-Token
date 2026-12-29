import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import { fetchJson, Limiter } from './adapters/http.ts';
import { buoc, cauTruc, laiPhan, ngayVn, tinHieu, type Gia, type Lenh, type LuatSmc, type Nen } from './smc.ts';
import { MIN } from './util.ts';
import { xemBtc } from './btc.ts';

/** Coin vốn hóa lớn, hợp đồng USDT trên Binance có thanh khoản dày. Cấu hình so_coin lấy từ đầu danh sách. */
export const COIN = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'LINK', 'ADA', 'AVAX', 'SUI'];
/** Phí Binance Futures bậc thường: 0,02% lệnh chờ, 0,05% lệnh thị trường. Trượt giá và funding là ước tính, luôn tính là chi phí. */
export const GIA: Gia = { maker: 0.0002, taker: 0.0005, truot: 0.0002, funding: 0.0001 };
export type Quy = 'day' | 'scalp' | 'lieu' | 'ngan';
/** Các quỹ dùng chung một máy khớp lệnh. buoc: phút của nến dùng để khớp và đóng lệnh. */
export const QUY: Record<Quy, { chinh: string; buoc: number; dat: string; ten: string }> = { day: { chinh: 'chinh', buoc: 15, dat: 'dt', ten: 'Quỹ Day Trade' }, scalp: { chinh: 's5', buoc: 1, dat: 'sc', ten: 'Quỹ Scalping' }, lieu: { chinh: 'r5_x5', buoc: 1, dat: 'lr', ten: 'Quỹ Scalping rủi ro' }, ngan: { chinh: 'a_linh', buoc: 1, dat: 'an', ten: 'Quỹ Ăn ngắn' } };
const S: LuatSmc = { khung: 5, huong: 60, n: 6, quet: 0, vung: 'fvg', rr: 2, nua: true, phien: false, cho: 12, giu: 6, toi_thieu: 0.004 };
const R: LuatSmc = { khung: 5, huong: 240, n: 10, quet: 12, vung: 'fvg', rr: 5, nua: false, phien: false, cho: 12, giu: 24, toi_thieu: 0.004 };
const N: LuatSmc = { khung: 5, huong: 60, n: 4, quet: 0, vung: 'ob', rr: 1, nua: false, phien: false, cho: 12, giu: 24, toi_thieu: 0.008, trong_ngay: true, dung_lai: 0.4 };
const G: LuatSmc = { khung: 60, huong: 1440, n: 6, quet: 0, vung: 'fvg', rr: 2.5, nua: true, phien: false, cho: 12, giu: 24 };
/** hoc và kiem: lãi trung bình mỗi lệnh theo R ở 16 tháng đầu và 8 tháng sau, thử trên nến 15 phút của 10 coin từ 28/12/2024 đến 28/12/2026.
 *  Các quỹ scalping và ăn ngắn: hoc là 5 tháng 03 đến 07/2026, kiem là 5 tháng 08 đến 12/2026, nến 1 phút của 6 coin, vào lệnh trễ 1 phút. */
export const LUAT_DT: Record<string, { quy: Quy; ten: string; mo_ta: string; L: LuatSmc; lenh: number; hoc: number; kiem: number }> = {
  chinh: { quy: 'day', ten: 'FVG 1 giờ', mo_ta: 'FVG ở nửa giá tốt của nhịp, thuận xu hướng ngày, chốt lời 2,5 lần rủi ro', L: G, lenh: 356, hoc: 0.181, kiem: 0.075 },
  rr2: { quy: 'day', ten: 'FVG 1 giờ, chốt sớm', mo_ta: 'Như luật chính, chốt lời 2 lần rủi ro', L: { ...G, rr: 2 }, lenh: 293, hoc: 0.162, kiem: 0.178 },
  giu2: { quy: 'day', ten: 'FVG 1 giờ, giữ 2 ngày', mo_ta: 'Như luật chính, giữ tối đa 48 giờ', L: { ...G, giu: 48 }, lenh: 353, hoc: 0.265, kiem: 0.096 },
  n5: { quy: 'day', ten: 'FVG 1 giờ, nhịp ngắn', mo_ta: 'Như luật chính, đỉnh đáy cần 5 nến xác nhận', L: { ...G, n: 5 }, lenh: 407, hoc: 0.113, kiem: 0.047 },
  ob_fvg: { quy: 'day', ten: 'Khối lệnh có FVG', mo_ta: 'Chờ giá về khối lệnh có FVG đi kèm, thuận xu hướng ngày', L: { ...G, vung: 'ob_fvg', nua: false }, lenh: 499, hoc: 0.062, kiem: 0.018 },
  h4: { quy: 'day', ten: 'FVG phiên Âu Mỹ', mo_ta: 'Xu hướng 4 giờ, chỉ vào trong phiên London và New York', L: { ...G, huong: 240, phien: true }, lenh: 263, hoc: 0.088, kiem: 0.072 },
  quet15: { quy: 'day', ten: 'Quét thanh khoản 15 phút', mo_ta: 'Quét đỉnh đáy rồi phá cấu trúc trên nến 15 phút, vào ở FVG, chốt lời 1,5 lần rủi ro', L: { khung: 15, huong: 240, n: 6, quet: 12, vung: 'fvg', rr: 1.5, nua: false, phien: false, cho: 24, giu: 12 }, lenh: 805, hoc: 0.046, kiem: -0.182 },
  ob15: { quy: 'day', ten: 'Khối lệnh 15 phút', mo_ta: 'Phá cấu trúc trên nến 15 phút, chờ về khối lệnh, thuận xu hướng 4 giờ', L: { khung: 15, huong: 240, n: 6, quet: 0, vung: 'ob', rr: 2.5, nua: false, phien: false, cho: 24, giu: 12 }, lenh: 4288, hoc: -0.087, kiem: -0.158 },
  s5: { quy: 'scalp', ten: 'FVG 5 phút', mo_ta: 'FVG ở nửa giá tốt của nhịp, thuận xu hướng 1 giờ, chốt lời 2 lần rủi ro', L: S, lenh: 307, hoc: -0.17, kiem: 0.088 },
  s5_nhieu: { quy: 'scalp', ten: 'FVG 5 phút, nhiều lệnh', mo_ta: 'Đỉnh đáy cần 3 nến, không đòi nửa giá tốt', L: { ...S, n: 3, nua: false }, lenh: 1087, hoc: -0.122, kiem: -0.079 },
  s5_phien: { quy: 'scalp', ten: 'FVG 5 phút, phiên Âu Mỹ', mo_ta: 'Xu hướng 4 giờ, chỉ vào trong phiên London và New York', L: { ...S, huong: 240, n: 3, nua: false, phien: true }, lenh: 634, hoc: -0.13, kiem: -0.044 },
  s5_ob: { quy: 'scalp', ten: 'Khối lệnh có FVG 5 phút', mo_ta: 'Chờ giá về khối lệnh có FVG đi kèm, thuận xu hướng 4 giờ', L: { ...S, huong: 240, n: 3, vung: 'ob_fvg', nua: false }, lenh: 651, hoc: -0.141, kiem: -0.025 },
  s1: { quy: 'scalp', ten: 'Khối lệnh có FVG 1 phút', mo_ta: 'Nến 1 phút, thuận xu hướng 1 giờ, chốt lời 3 lần rủi ro, giữ tối đa 2 giờ', L: { ...S, khung: 1, cho: 30, giu: 2, n: 10, vung: 'ob_fvg', rr: 3, nua: false }, lenh: 372, hoc: -0.329, kiem: 0.087 },
  s1_quet: { quy: 'scalp', ten: 'Quét thanh khoản 1 phút', mo_ta: 'Quét đỉnh đáy rồi phá cấu trúc trên nến 1 phút, giữ tối đa 2 giờ', L: { ...S, khung: 1, cho: 30, giu: 2, n: 3, quet: 12, vung: 'ob_fvg', nua: false }, lenh: 207, hoc: -0.338, kiem: 0.005 },
  r5_x5: { quy: 'lieu', ten: 'Quét thanh khoản 5 phút, chốt x5', mo_ta: 'Quét đỉnh đáy, phá cấu trúc rồi về FVG 5 phút, thuận xu hướng 4 giờ, chốt lời 5 lần rủi ro', L: R, lenh: 148, hoc: 0.398, kiem: 0.316 },
  r5: { quy: 'lieu', ten: 'Quét thanh khoản 5 phút, chốt x10', mo_ta: 'Như bộ chính, chốt lời 10 lần rủi ro', L: { ...R, rr: 10 }, lenh: 145, hoc: -0.002, kiem: 0.593 },
  r5_ngan: { quy: 'lieu', ten: 'Quét thanh khoản 5 phút, nhịp ngắn', mo_ta: 'Đỉnh đáy cần 3 nến, FVG ở nửa giá tốt, chốt lời 10 lần rủi ro', L: { ...R, n: 3, nua: true, rr: 10 }, lenh: 174, hoc: -0.322, kiem: 0.198 },
  r5_day: { quy: 'lieu', ten: 'FVG 5 phút, chốt x10', mo_ta: 'Không cần quét thanh khoản, FVG ở nửa giá tốt', L: { ...R, n: 3, quet: 0, nua: true, rr: 10 }, lenh: 357, hoc: -0.401, kiem: 0.111 },
  r1: { quy: 'lieu', ten: 'Khối lệnh có FVG 1 phút, chốt x10', mo_ta: 'Nến 1 phút, thuận xu hướng 1 giờ, chốt lời 10 lần rủi ro', L: { ...R, khung: 1, huong: 60, quet: 0, vung: 'ob_fvg', cho: 30, nua: true, rr: 10 }, lenh: 154, hoc: -0.131, kiem: 0.528 },
  r1_x5: { quy: 'lieu', ten: 'Khối lệnh có FVG 1 phút, chốt x5', mo_ta: 'Như bộ trên, chốt lời 5 lần rủi ro', L: { ...R, khung: 1, huong: 60, quet: 0, vung: 'ob_fvg', cho: 30, nua: true }, lenh: 158, hoc: -0.281, kiem: 0.449 },
  a_linh: { quy: 'ngan', ten: 'Linh hoạt, có trần lỗ', mo_ta: 'Khối lệnh 5 phút. Gồng lãi: trả lại tối đa 30% mức lãi tốt nhất. Gồng lỗ: tới 1,5 lần khoảng cắt lỗ thường, cấu trúc 15 phút đảo chiều thì cắt sớm. Không giới hạn số lệnh trong ngày', L: { ...N, dung_lai: undefined, keo_phan: 0.3, tran: 1.5, dao: [15, 3] }, lenh: 168, hoc: 0.051, kiem: 0.155 },
  a_keo: { quy: 'ngan', ten: 'Khóa lãi từ 1R, để chạy tiếp', mo_ta: 'Khối lệnh 5 phút, cắt lỗ từ 0,8%. Lãi tới 1R thì khóa lãi, giá quay đầu 0,5R thì đóng. Ngày đã lãi thì không vào thêm', L: { ...N, keo: 0.5 }, lenh: 131, hoc: 0.045, kiem: 0.308 },
  a_som: { quy: 'ngan', ten: 'Khóa lãi sớm từ 0,5R', mo_ta: 'Như bộ Khóa lãi từ 1R, lãi tới 0,5R là khóa, giá quay đầu 0,2R thì đóng, không giới hạn số lệnh trong ngày', L: { ...N, keo: 0.2, keo_tu: 0.5, dung_lai: undefined }, lenh: 171, hoc: -0.084, kiem: 0.173 },
  a_dai: { quy: 'ngan', ten: 'Khóa lãi từ 2R, giữ qua đêm', mo_ta: 'Như bộ Khóa lãi từ 1R, khóa lãi khi lãi tới 2R, giữ tối đa 24 giờ, ngày đã lãi vẫn vào tiếp', L: { ...N, rr: 2, keo: 0.5, trong_ngay: false, dung_lai: undefined }, lenh: 199, hoc: 0.118, kiem: 0.38 },
  a1: { quy: 'ngan', ten: 'Ăn 1R, xanh là nghỉ', mo_ta: 'Như bộ Khóa lãi từ 1R, chốt hết khi lãi 1R', L: N, lenh: 129, hoc: 0.007, kiem: 0.37 },
  a1_tiep: { quy: 'ngan', ten: 'Ăn 1R, đánh cả ngày', mo_ta: 'Như bộ Ăn 1R, ngày đã lãi vẫn vào tiếp', L: { ...N, dung_lai: undefined }, lenh: 169, hoc: -0.057, kiem: 0.295 },
  a15: { quy: 'ngan', ten: 'Ăn 1,5R, xanh là nghỉ', mo_ta: 'Như bộ Ăn 1R, chốt lời 1,5 lần rủi ro', L: { ...N, rr: 1.5 }, lenh: 148, hoc: 0.065, kiem: 0.424 },
  a05: { quy: 'ngan', ten: 'Ăn 0,5R, xanh là nghỉ', mo_ta: 'Như bộ Ăn 1R, chốt lời nửa rủi ro', L: { ...N, rr: 0.5 }, lenh: 78, hoc: -0.033, kiem: 0.155 },
  a1_nhieu: { quy: 'ngan', ten: 'Ăn 1R, nhiều lệnh', mo_ta: 'Như bộ Ăn 1R, nhận cả lệnh có cắt lỗ từ 0,4%', L: { ...N, toi_thieu: 0.004 }, lenh: 524, hoc: -0.157, kiem: -0.091 },
  a_gio: { quy: 'ngan', ten: 'Đóng sau 1 giờ', mo_ta: 'Kiểu binary option: không chốt lời, đúng 1 giờ là đóng', L: { ...N, rr: 20, giu: 1, dung_lai: undefined }, lenh: 220, hoc: -0.114, kiem: 0.132 },
};
const lim = new Limiter(120), F = 'https://fapi.binance.com/fapi/v1';
export type Nguon = { nen: (coin: string, phut: number, n: number, tu?: number) => Promise<Nen[]>; gia: () => Promise<Record<string, number>> };
const TEN: Record<number, string> = { 1: '1m', 5: '5m', 15: '15m', 60: '1h', 240: '4h', 1440: '1d' };
/** Dữ liệu giá công khai của Binance Futures, không cần khóa API. */
export const binance = (signal?: AbortSignal): Nguon => ({
  nen: async (c, p, n, tu) => ((await fetchJson(`${F}/klines?symbol=${c}USDT&interval=${TEN[p]}&limit=${n}${tu ? `&startTime=${tu}` : ''}`, { signal, limiter: lim })) as any[]).map(x => ({ t: Number(x[0]), o: Number(x[1]), h: Number(x[2]), l: Number(x[3]), c: Number(x[4]) })),
  gia: async () => Object.fromEntries(((await fetchJson(`${F}/ticker/price`, { signal, limiter: lim })) as Row[]).map(x => [String(x.symbol).replace(/USDT$/, ''), Number(x.price)])),
});
/** Nến đã đóng của một coin, giữ trong bộ nhớ và chỉ tải phần còn thiếu. */
export class KhoNen {
  private kho = new Map<string, Nen[]>(); private ng: Nguon; constructor(ng: Nguon) { this.ng = ng; }
  async lay(c: string, phut: number, now: number): Promise<Nen[]> {
    const k = `${c}:${phut}`, ms = phut * MIN, cu = this.kho.get(k) ?? [], cuoi = cu.at(-1)?.t ?? 0, thieu = Math.floor(now / ms) - 1 - cuoi / ms; if (cu.length && thieu <= 0) return cu;
    const day = !cu.length || thieu > 90, moi = (await this.ng.nen(c, phut, day ? (phut >= 240 ? 500 : 1000) : 99)).filter(x => x.t + ms <= now && (day || x.t > cuoi)), r = (day ? moi : [...cu, ...moi]).slice(-1000); this.kho.set(k, r); return r;
  }
  /** Nến đã đóng từ một mốc cũ hơn phần đang giữ, dùng khi máy vừa tắt lâu. */
  async tu(c: string, phut: number, tu: number, now: number): Promise<Nen[]> { return (await this.ng.nen(c, phut, 1000, tu)).filter(x => x.t + phut * MIN <= now); }
}
const soDu = (db: DB, luat: string, von: number): number => von + Number(db.get("SELECT COALESCE(sum(lai_usd),0) s FROM dt_lenh WHERE luat=? AND tt='dong'", luat)!.s);
const COT = 'tt, chieu, vao, sl, tp, cat, het_cho, giu, mo_at, dong_at, gia_dong, ly_do_dong';
type Bao = (khoa: string, tin: string) => void;
const so = (v: number): string => v >= 1000 ? v.toFixed(1) : v >= 10 ? v.toFixed(2) : v.toPrecision(4), LY: Record<string, string> = { chot_loi: 'Chốt lời', cat_lo: 'Cắt lỗ', dao_chieu: 'Đảo chiều', khoa_lai: 'Khóa lãi', het_gio: 'Hết giờ giữ', het_ngay: 'Đóng cuối ngày' };

/** Một lượt: đưa nến mới qua các lệnh đang có, tìm tín hiệu ở nến vừa đóng, ghi giá hiện tại. Mọi lệnh đều là giả lập. */
export async function chayDay(db: DB, cfg: Config, kho: KhoNen, ng: Nguon, now: number, bao: Bao = () => {}, ds: Quy[] = ['day']): Promise<{ moi: number; mo: number; cho: number; loi: string[] }> {
  const loi = new Set<string>(); let moi = 0;
  for (const ma of ds) {
    const Q = QUY[ma], q = caiDat(cfg, ma), luat = Object.entries(LUAT_DT).filter(([, x]) => x.quy === ma), ten = luat.map(x => x[0]), dau = ten.map(() => '?').join(',');
    if (!db.setting(`${Q.dat}_tu`)) { db.setSetting(`${Q.dat}_tu`, String(now)); db.setSetting(`${Q.dat}_von`, String(q.von_usd)); }
    const von = Number(db.setting(`${Q.dat}_von`)), ms = Q.buoc * MIN; let hong = 0;
    for (const coin of COIN) {
      const dang = db.all(`SELECT id, luat, xet_den, so_luong, rui_ro_usd, ${COT} FROM dt_lenh WHERE coin=? AND tt IN ('cho','mo') AND luat IN (${dau})`, coin, ...ten), trong = COIN.indexOf(coin) < q.so_coin; if (!dang.length && !trong) continue;
      try {
        const nen = new Map<number, Nen[]>(); let nho: Nen[] = [];
        if (dang.length) { nho = await kho.lay(coin, Q.buoc, now); const som = Math.min(...dang.map(d => d.xet_den)); if (nho.length && nho[0]!.t > som) nho = await kho.tu(coin, Q.buoc, som, now); }
        if (trong) for (const p of new Set(luat.flatMap(([, x]) => [x.L.khung, x.L.huong]))) nen.set(p, await kho.lay(coin, p, now));
        // Lúc nào cấu trúc bị phá, ghi theo giờ đóng nến, để cắt lệnh ở giá mở của phút kế tiếp.
        const dao = new Map<string, Map<number, number>>(); for (const d of dang) { const v = LUAT_DT[d.luat]!.L.dao; if (!v || dao.has(v.join())) continue; const a = await kho.lay(coin, v[0], now), p = cauTruc(a, v[1]).pha; dao.set(v.join(), new Map(a.flatMap((x, i) => p[i] ? [[x.t + v[0] * MIN, Math.sign(p[i]!)] as [number, number]] : []))); }
        db.tx(() => {
          for (const d of dang) {
            const l = d as unknown as Lenh & Row, truoc = l.tt, L = LUAT_DT[d.luat]!.L; let den = d.xet_den; for (const b of nho) if (b.t >= den) { buoc(l, b, Q.buoc, L, !!L.dao && dao.get(L.dao.join())!.get(b.t) === -l.chieu); den = b.t + ms; if (l.tt === 'dong' || l.tt === 'huy') break; }
            if (den === d.xet_den) continue; const u: Row = { tt: l.tt, mo_at: l.mo_at, dong_at: l.dong_at, gia_dong: l.gia_dong, ly_do_dong: l.ly_do_dong, cat: l.cat ?? null, xet_den: den };
            if (l.tt === 'dong') { u.lai_usd = laiPhan(l, GIA) * l.vao * d.so_luong; u.lai_r = u.lai_usd / d.rui_ro_usd; }
            db.update('dt_lenh', d.id, u); if (d.luat !== Q.chinh) continue; const t = `${coin} ${l.chieu > 0 ? 'mua' : 'bán khống'}`, dauTin = `<b>${Q.ten} (ảo)</b>\n`;
            if (truoc === 'cho' && (l.tt === 'mo' || l.tt === 'dong')) bao(`dt:${d.id}:mo`, `${dauTin}Khớp ${t} ở ${so(l.vao)}, cắt lỗ ${so(l.sl)}, ${L.keo || L.keo_phan ? 'khóa lãi từ' : 'chốt lời'} ${so(l.tp)}`);
            if (l.tt === 'dong') bao(`dt:${d.id}:dong`, `${dauTin}${LY[l.ly_do_dong!]} ${t} ở ${so(l.gia_dong!)}: ${u.lai_usd >= 0 ? '+' : ''}${u.lai_usd.toFixed(2)} USD`);
          }
          if (trong) for (const [m, { L }] of luat) {
            let s = tinHieu(nen.get(L.khung)!, nen.get(L.huong)!, L).at(-1); if (s && L.tran) s = { ...s, sl: s.vao - (s.vao - s.sl) * L.tran };
            // Chỉ nhận tín hiệu của nến vừa đóng. Máy tắt lúc có tín hiệu thì bỏ qua, không vào bù theo giá đã biết.
            if (!s || now - s.t > Math.min(5, L.khung * 2) * MIN || now < s.t) continue;
            const mo = db.all("SELECT coin, vao*so_luong g FROM dt_lenh WHERE luat=? AND tt IN ('cho','mo')", m); if (mo.length >= q.toi_da_lenh || mo.some(x => x.coin === coin)) continue;
            if (L.dung_lai && db.get("SELECT COALESCE(sum(lai_r),0) s FROM dt_lenh WHERE luat=? AND tt='dong' AND dong_at>? AND dong_at<=?", m, ngayVn(now) * 864e5 - 252e5, now)!.s >= L.dung_lai) continue;
            const du = soDu(db, m, von), con = du * q.don_bay_toi_da - mo.reduce((a, x) => a + x.g, 0), rr = (du * q.rui_ro_phan_tram) / 100, sl = Math.min(rr / Math.abs(s.vao - s.sl), con / s.vao); if (!(sl * s.vao >= 10)) continue;
            // Khớp lệnh bằng nến 1 phút thì bắt đầu từ phút sau lúc thấy tín hiệu, không nhận phần giá đã chạy trước đó.
            const r = db.insert('dt_lenh', { luat: m, coin, chieu: s.chieu, kieu: s.kieu, ly_do: s.ly_do, tin_at: s.t, vao: s.vao, sl: s.sl, tp: s.tp, het_cho: s.t + L.cho * L.khung * MIN, giu: L.giu, tt: 'cho', so_luong: sl, rui_ro_usd: sl * Math.abs(s.vao - s.sl), xet_den: Q.buoc === 1 ? (Math.floor(now / MIN) + 1) * MIN : s.t }, 'OR IGNORE'); moi += r.changes;
          }
        });
      } catch (e) { loi.add(coin); if (++hong === q.so_coin || (e as Row).status === 418) throw e; }
    }
  }
  const gia = await ng.gia(); db.tx(() => {
    for (const l of db.all("SELECT id, coin FROM dt_lenh WHERE tt IN ('cho','mo')")) if (gia[l.coin]) db.run('UPDATE dt_lenh SET gia_cuoi=?, cuoi_at=? WHERE id=?', gia[l.coin], now, l.id);
    const c = db.get('SELECT max(at) a FROM dt_gia_tri')!.a, v = (m: Quy): number | null => { const x = db.setting(`${QUY[m].dat}_von`); return x ? giaTri(db, Number(x), QUY[m].chinh) : null; }; if (!c || now - c >= 10 * MIN) db.insert('dt_gia_tri', { at: now, gia_tri: v('day') ?? 0, scalp: v('scalp'), lieu: v('lieu'), ngan: v('ngan') }, 'OR IGNORE');
  });
  const d = (tt: string): number => ds.reduce((s, m) => s + db.get('SELECT count(*) n FROM dt_lenh WHERE tt=? AND luat=?', tt, QUY[m].chinh)!.n, 0); return { moi, mo: d('mo'), cho: d('cho'), loi: [...loi] };
}
const caiDat = (cfg: Config, ma: Quy) => ma === 'day' ? cfg.quy_day_trade : ma === 'scalp' ? cfg.quy_scalping : ma === 'lieu' ? cfg.quy_scalping_rui_ro : cfg.quy_an_ngan;
/** Các quỹ đang bật trong cấu hình. */
export const quyBat = (cfg: Config): Quy[] => (Object.keys(QUY) as Quy[]).filter(m => caiDat(cfg, m).bat);
const tam = (l: Row): number => l.tt === 'mo' && l.gia_cuoi ? ((l.gia_cuoi - l.vao) * l.chieu - l.vao * (GIA.maker + GIA.taker)) * l.so_luong : 0;
function giaTri(db: DB, von: number, luat: string): number { return soDu(db, luat, von) + db.all("SELECT * FROM dt_lenh WHERE luat=? AND tt='mo'", luat).reduce((s, l) => s + tam(l), 0); }

export function xemDay(db: DB, cfg: Config, now: number): Row { return { now, quy: { day: xemQuyNay(db, cfg, 'day'), scalp: xemQuyNay(db, cfg, 'scalp'), lieu: xemQuyNay(db, cfg, 'lieu'), ngan: xemQuyNay(db, cfg, 'ngan') }, btc: xemBtc(db, cfg, now) }; }
function xemQuyNay(db: DB, cfg: Config, ma: Quy): Row {
  const Q = QUY[ma], q = caiDat(cfg, ma), tu = Number(db.setting(`${Q.dat}_tu`)) || null, von = Number(db.setting(`${Q.dat}_von`)) || q.von_usd, gon = (l: Row): Row => ({ ...l, lai_tam: tam(l) });
  const bang = Object.entries(LUAT_DT).filter(([, x]) => x.quy === ma).map(([m, x]) => {
    const r = db.all("SELECT lai_r r, lai_usd u, dong_at-mo_at g, dong_at d FROM dt_lenh WHERE luat=? AND tt='dong' ORDER BY dong_at", m), n = r.length, tb = n ? r.reduce((s, y) => s + y.r, 0) / n : null, sd = n > 1 ? Math.sqrt(r.reduce((s, y) => s + (y.r - tb!) ** 2, 0) / (n - 1)) : null; let v = von, dinh = von, sut = 0; for (const y of r) { v += y.u; dinh = Math.max(dinh, v); sut = Math.max(sut, 1 - v / dinh); }
    const ngay = new Map<number, number>(); for (const y of r) { const k = ngayVn(y.d - 1); ngay.set(k, (ngay.get(k) ?? 0) + y.u); }
    return { ma: m, ten: x.ten, ngay: ngay.size, ngay_lai: [...ngay.values()].filter(u => u > 0).length, mo_ta: x.mo_ta, thu: { lenh: x.lenh, hoc: x.hoc, kiem: x.kiem }, n, thang: r.filter(y => y.u > 0).length, tb, sai_so: sd === null ? null : (2 * sd) / Math.sqrt(n), sut, giu_tb: n ? r.reduce((s, y) => s + y.g, 0) / n : null, gia_tri: giaTri(db, von, m) };
  });
  const mo = db.all("SELECT * FROM dt_lenh WHERE luat=? AND tt IN ('mo','cho') ORDER BY tt DESC, tin_at DESC", Q.chinh).map(gon), xong = db.all("SELECT * FROM dt_lenh WHERE luat=? AND tt='dong' ORDER BY dong_at DESC LIMIT 60", Q.chinh);
  const all = db.all(ma === 'day' ? 'SELECT at, gia_tri FROM dt_gia_tri WHERE at>=? ORDER BY at' : `SELECT at, ${ma} gia_tri FROM dt_gia_tri WHERE at>=? AND ${ma} IS NOT NULL ORDER BY at`, tu ?? 0), b = Math.max(1, Math.ceil(all.length / 400));
  return { ma, bat: q.bat, tu, von, cai_dat: { ...q, coin: COIN.slice(0, q.so_coin) }, chinh: bang.find(x => x.ma === Q.chinh), bang, mo, xong, duong: all.filter((_, i) => i % b === 0 || i === all.length - 1) };
}
