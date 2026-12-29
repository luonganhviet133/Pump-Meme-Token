import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import { fetchJson, Limiter } from './adapters/http.ts';
import type { KhoNen, Nguon } from './day-trade.ts';
import { buoc, laiPhan, ngayVn, tinHieu, type Gia, type Lenh, type LuatSmc, type Nen, type TinSmc } from './smc.ts';
import { THU_BTC } from './btc-thu.ts';
import { MIN } from './util.ts';

/** Mua bán BTC đòn bẩy trên Aster, sàn hợp đồng chạy trên BNB Chain. Chỉ đọc giá công khai, mọi lệnh đều là giả lập.
 *  Phí bậc thường của Aster: lệnh chờ 0%, lệnh thị trường 0,04%. Trượt giá và funding là ước tính, luôn tính là chi phí. */
export const GIA_ASTER: Gia = { maker: 0, taker: 0.0004, truot: 0.0002, funding: 0.0001 };
/** Phần giá dành cho ký quỹ duy trì: giá thanh lý cách giá vào 1/đòn bẩy trừ mức này. Lấy cao hơn mức các nguồn ghi (0,33%) cho thận trọng. */
export const DUY_TRI = 0.005;
const A: LuatSmc = { khung: 15, huong: 1440, n: 3, quet: 0, vung: 'fvg', rr: 20, nua: false, phien: false, cho: 12, giu: 24, toi_thieu: 0.002 };
/** ngay: vào lệnh thị trường ở giá mở của phút kế tiếp, không chờ giá quay lại vùng. */
export type CachVao = { ten: string; mo_ta: string; L: LuatSmc; ngay?: boolean };
export const VAO: Record<string, CachVao> = {
  f15: { ten: 'FVG 15 phút', mo_ta: 'Phá cấu trúc nến 15 phút thuận xu hướng ngày, chờ giá về FVG', L: A },
  f15_quet: { ten: 'Quét rồi FVG 15 phút', mo_ta: 'Quét đỉnh đáy rồi phá cấu trúc nến 15 phút thuận xu hướng ngày, chờ giá về FVG', L: { ...A, quet: 12 } },
  k15: { ten: 'Khối lệnh có FVG 15 phút', mo_ta: 'Chờ giá về khối lệnh có FVG đi kèm, thuận xu hướng ngày', L: { ...A, vung: 'ob_fvg' } },
  f15_h4: { ten: 'Quét rồi FVG 15 phút, hướng 4 giờ', mo_ta: 'Thuận xu hướng 4 giờ, có cú quét đỉnh đáy, chờ về FVG', L: { ...A, huong: 240, quet: 12 } },
  k15_h4: { ten: 'Quét rồi khối lệnh 15 phút', mo_ta: 'Thuận xu hướng 4 giờ, có cú quét đỉnh đáy, chờ về khối lệnh', L: { ...A, huong: 240, quet: 12, vung: 'ob' } },
  k60: { ten: 'Khối lệnh 1 giờ', mo_ta: 'Phá cấu trúc nến 1 giờ thuận xu hướng ngày, chờ về khối lệnh', L: { ...A, khung: 60, n: 6, vung: 'ob', giu: 48 } },
  n60: { ten: 'Phá cấu trúc 1 giờ, vào ngay', mo_ta: 'Thuận xu hướng 4 giờ, vào lệnh thị trường ngay khi phá, không chờ giá quay lại', L: { ...A, khung: 60, huong: 240, n: 6, vung: 'ob', giu: 48 }, ngay: true },
  n15: { ten: 'Phá cấu trúc 15 phút, vào ngay', mo_ta: 'Thuận xu hướng ngày, vào lệnh thị trường ngay khi phá', L: { ...A, vung: 'ob' }, ngay: true },
  f5: { ten: 'FVG 5 phút', mo_ta: 'Thuận xu hướng 4 giờ, chờ giá về FVG nến 5 phút', L: { ...A, khung: 5, huong: 240 } },
  k5: { ten: 'Khối lệnh 5 phút', mo_ta: 'Thuận xu hướng 1 giờ, chờ về khối lệnh nến 5 phút', L: { ...A, khung: 5, huong: 60, n: 6, vung: 'ob' } },
  k1: { ten: 'Khối lệnh có FVG 1 phút', mo_ta: 'Thuận xu hướng 1 giờ, nến 1 phút', L: { ...A, khung: 1, huong: 60, n: 6, vung: 'ob_fvg', cho: 30 } },
};
/** rr: chốt theo số lần rủi ro. phan: chốt khi giá đi được bấy nhiêu phần. keo_phan: từ mốc rr thì khóa lãi, trả lại tối đa bấy nhiêu phần. khong_cat: không đặt cắt lỗ, giữ tới khi bị thanh lý. */
export type CachRa = { ten: string; nhom: 'chot' | 'phan' | 'khoa' | 'gong'; rr?: number; phan?: number; keo_phan?: number; khong_cat?: boolean };
export const RA: Record<string, CachRa> = {
  r05: { ten: 'Chốt 0,5R', nhom: 'chot', rr: 0.5 }, r1: { ten: 'Chốt 1R', nhom: 'chot', rr: 1 }, r15: { ten: 'Chốt 1,5R', nhom: 'chot', rr: 1.5 }, r2: { ten: 'Chốt 2R', nhom: 'chot', rr: 2 }, r3: { ten: 'Chốt 3R', nhom: 'chot', rr: 3 }, r5: { ten: 'Chốt 5R', nhom: 'chot', rr: 5 }, r10: { ten: 'Chốt 10R', nhom: 'chot', rr: 10 },
  p20: { ten: 'Chốt +20% ký quỹ', nhom: 'phan', phan: 0.01 }, p50: { ten: 'Chốt +50% ký quỹ', nhom: 'phan', phan: 0.025 }, p100: { ten: 'Chốt +100% ký quỹ', nhom: 'phan', phan: 0.05 },
  k1: { ten: 'Từ 1R khóa lãi, trả lại 30%', nhom: 'khoa', rr: 1, keo_phan: 0.3 }, k1x: { ten: 'Từ 1R khóa lãi, trả lại 50%', nhom: 'khoa', rr: 1, keo_phan: 0.5 }, k2x: { ten: 'Từ 2R khóa lãi, trả lại 50%', nhom: 'khoa', rr: 2, keo_phan: 0.5 },
  g20: { ten: 'Không cắt lỗ, chốt +20%', nhom: 'gong', phan: 0.01, khong_cat: true }, g50: { ten: 'Không cắt lỗ, chốt +50%', nhom: 'gong', phan: 0.025, khong_cat: true },
};
export const BO_CHINH = 'f15_quet:k2x';
const TRE = 5 * MIN;

export type LenhBtc = Lenh & { ngay: boolean; ra: CachRa; db: number };
const chot = (s: Pick<TinSmc, 'chieu' | 'sl'>, vao: number, x: CachRa): number => vao + s.chieu * (x.phan ? x.phan * vao : x.rr! * Math.abs(vao - s.sl));
const thanhLy = (chieu: number, vao: number, db: number): number => vao * (1 - chieu * (1 / db - DUY_TRI));
/** Kế hoạch lệnh từ một tín hiệu. Trả null khi mức cắt lỗ nằm ngoài giá thanh lý, vì lệnh sẽ cháy trước khi kịp cắt. */
export function lapLenh(s: TinSmc, v: CachVao, x: CachRa, db: number): LenhBtc | null {
  const tl = thanhLy(s.chieu, s.vao, db); if ((s.sl - tl) * s.chieu <= 0) return null;
  return { tt: 'cho', chieu: s.chieu, vao: s.vao, sl: x.khong_cat ? tl : s.sl, tp: chot(s, s.vao, x), cat: null, het_cho: s.t + v.L.cho * v.L.khung * MIN, giu: v.L.giu, mo_at: null, dong_at: null, gia_dong: null, ly_do_dong: null, ngay: !!v.ngay, ra: x, db };
}
/** Đưa một nến 1 phút qua lệnh. Lệnh vào ngay khớp ở giá mở của nến đầu tiên. */
export function buocBtc(l: LenhBtc, b: Nen): void {
  if (l.ngay && l.tt === 'cho') { const goc = l.sl; l.vao = b.o; if (l.ra.khong_cat) l.sl = thanhLy(l.chieu, b.o, l.db); if ((b.o - l.sl) * l.chieu <= 0 || (l.sl - thanhLy(l.chieu, b.o, l.db)) * l.chieu < 0) { l.tt = 'huy'; l.dong_at = b.t + MIN; l.ly_do_dong = 'lo_nhip'; return; } l.tp = chot({ chieu: l.chieu as 1 | -1, sl: goc }, b.o, l.ra); l.tt = 'mo'; l.mo_at = b.t; }
  buoc(l, b, 1, { keo_phan: l.ra.keo_phan }); if (l.tt === 'dong' && l.ra.khong_cat && l.ly_do_dong === 'cat_lo') l.ly_do_dong = 'thanh_ly';
}
/** Lãi lỗ theo phần ký quỹ. Bị thanh lý là mất hết ký quỹ, và không lệnh nào mất quá số đó. */
export function laiKyQuy(l: LenhBtc): number { return l.ly_do_dong === 'thanh_ly' ? -1 : Math.max(-1, (laiPhan(l, GIA_ASTER) - (l.ngay ? GIA_ASTER.taker + GIA_ASTER.truot : 0)) * l.db); }
/** Chạy một bộ trên cả chuỗi nến, mỗi lúc một lệnh, cùng đường tính với lúc chạy hằng ngày. */
export function thuBo(tin: TinSmc[], n1: Nen[], v: CachVao, x: CachRa, db: number): { mo_at: number; dong_at: number; lai: number; ly_do: string; chieu: number }[] {
  const r = []; let ban = 0; const t0 = n1[0]!.t;
  for (const s of tin) { if (s.t < ban) continue; const l = lapLenh(s, v, x, db); if (!l) continue; let k = Math.max(0, Math.round((s.t + MIN - t0) / MIN)); for (; k < n1.length && l.tt !== 'dong' && l.tt !== 'huy'; k++) buocBtc(l, n1[k]!); if (!l.dong_at) break; ban = l.dong_at; if (l.tt === 'dong') r.push({ mo_at: l.mo_at!, dong_at: l.dong_at, lai: laiKyQuy(l), ly_do: l.ly_do_dong!, chieu: l.chieu }); }
  return r;
}

const lim = new Limiter(120), F = 'https://fapi.asterdex.com/fapi/v1', TEN: Record<number, string> = { 1: '1m', 5: '5m', 15: '15m', 60: '1h', 240: '4h', 1440: '1d' };
/** Giá công khai của Aster, không cần khóa hay ví. */
export const aster = (signal?: AbortSignal): Nguon => ({
  nen: async (c, p, n, tu) => ((await fetchJson(`${F}/klines?symbol=${c}USDT&interval=${TEN[p]}&limit=${n}${tu ? `&startTime=${tu}` : ''}`, { signal, limiter: lim })) as any[]).map(x => ({ t: Number(x[0]), o: Number(x[1]), h: Number(x[2]), l: Number(x[3]), c: Number(x[4]) })),
  gia: async () => ({ BTC: Number(((await fetchJson(`${F}/ticker/price?symbol=BTCUSDT`, { signal, limiter: lim })) as Row).price) }),
});
type Bao = (khoa: string, tin: string) => void;
const CHU: Record<string, string> = { chot_loi: 'Chốt lời', cat_lo: 'Cắt lỗ', khoa_lai: 'Khóa lãi', het_gio: 'Hết giờ giữ', thanh_ly: 'Bị thanh lý' };

/** Một lượt mỗi phút: đưa nến mới qua các lệnh đang có rồi nhận tín hiệu ở nến vừa đóng cho mọi cách thoát. */
export async function chayBtc(db: DB, cfg: Config, kho: KhoNen, now: number, bao: Bao = () => {}): Promise<{ moi: number; mo: number }> {
  const q = cfg.quy_btc, dang = db.all("SELECT * FROM btc_lenh WHERE tt IN ('cho','mo')"); if (!db.setting('btc_tu')) db.setSetting('btc_tu', String(now)); let n1 = await kho.lay('BTC', 1, now), moi = 0;
  const cuoi = n1.at(-1); if (dang.length && n1.length) { const som = Math.min(...dang.map(d => d.xet_den)); if (n1[0]!.t > som) n1 = await kho.tu('BTC', 1, som, now); }
  const nen = new Map<number, Nen[]>(); for (const p of new Set(Object.values(VAO).flatMap(v => [v.L.khung, v.L.huong]))) nen.set(p, await kho.lay('BTC', p, now));
  db.tx(() => {
    if (cuoi) { db.setSetting('btc_gia', String(cuoi.c)); db.setSetting('btc_gia_at', String(cuoi.t + MIN)); }
    for (const d of dang) {
      const v = VAO[d.vao_ma], x = RA[d.ra_ma]; if (!v || !x) continue; const l = { ...d, ngay: !!v.ngay, ra: x, db: d.don_bay } as unknown as LenhBtc, truoc = l.tt; let den = d.xet_den;
      for (const b of n1) if (b.t >= den) { buocBtc(l, b); den = b.t + MIN; if (l.tt === 'dong' || l.tt === 'huy') break; }
      if (den === d.xet_den) continue; const u: Row = { tt: l.tt, vao: l.vao, sl: l.sl, tp: l.tp, cat: l.cat ?? null, mo_at: l.mo_at, dong_at: l.dong_at, gia_dong: l.gia_dong, ly_do_dong: l.ly_do_dong, xet_den: den }; if (l.tt === 'dong') u.lai_usd = laiKyQuy(l) * d.ky_quy; db.update('btc_lenh', d.id, u);
      if (`${d.vao_ma}:${d.ra_ma}` !== BO_CHINH) continue; const t = `BTC ${l.chieu > 0 ? 'mua' : 'bán khống'} x${d.don_bay}`, dau = '<b>BTC đòn bẩy (ảo)</b>\n';
      if (truoc === 'cho' && l.mo_at) bao(`btc:${d.id}:mo`, `${dau}Khớp ${t} ở ${l.vao.toFixed(1)}, cắt lỗ ${l.sl.toFixed(1)}, chốt lời ${l.tp.toFixed(1)}`);
      if (l.tt === 'dong') bao(`btc:${d.id}:dong`, `${dau}${CHU[l.ly_do_dong!]} ${t} ở ${l.gia_dong!.toFixed(1)}: ${u.lai_usd >= 0 ? '+' : ''}${u.lai_usd.toFixed(2)} USD`);
    }
    const ban = new Set(db.all("SELECT vao_ma, ra_ma FROM btc_lenh WHERE tt IN ('cho','mo')").map(x => `${x.vao_ma}:${x.ra_ma}`));
    for (const [vm, v] of Object.entries(VAO)) {
      // Chỉ nhận tín hiệu của nến vừa đóng. Máy tắt lúc có tín hiệu thì bỏ qua, không vào bù theo giá đã biết.
      const s = tinHieu(nen.get(v.L.khung)!, nen.get(v.L.huong)!, v.L).at(-1); if (!s || now < s.t || now - s.t > Math.min(TRE, v.L.khung * 2 * MIN)) continue;
      for (const [rm, x] of Object.entries(RA)) { if (ban.has(`${vm}:${rm}`)) continue; const l = lapLenh(s, v, x, q.don_bay); if (!l) continue;
        moi += db.insert('btc_lenh', { vao_ma: vm, ra_ma: rm, chieu: s.chieu, ly_do: s.ly_do, tin_at: s.t, vao: l.vao, sl: l.sl, tp: l.tp, het_cho: l.het_cho, giu: l.giu, tt: 'cho', ky_quy: q.ky_quy_usd, don_bay: q.don_bay, xet_den: (Math.floor(now / MIN) + 1) * MIN }, 'OR IGNORE').changes; }
    }
  });
  return { moi, mo: db.get("SELECT count(*) n FROM btc_lenh WHERE tt='mo'")!.n };
}

/** Số liệu cho tab BTC: bảng cách vào nhân cách thoát, các tín hiệu gần nhất và kết quả thử trên 2 năm nến cũ. */
export function xemBtc(db: DB, cfg: Config, now: number): Row {
  const q = cfg.quy_btc, gia = Number(db.setting('btc_gia')) || null, dau = ngayVn(now) * 864e5 - 252e5, bo: Row = {};
  for (const v of Object.keys(VAO)) for (const r of Object.keys(RA)) bo[`${v}:${r}`] = { n: 0, thang: 0, tong: 0, sut: 0, tl: 0, nay: 0, dinh: 0, bp: 0, dang: 0, ngay: [] };
  for (const l of db.all("SELECT vao_ma, ra_ma, dong_at, lai_usd u, ly_do_dong y FROM btc_lenh WHERE tt='dong' ORDER BY dong_at, id")) {
    const b = bo[`${l.vao_ma}:${l.ra_ma}`]; if (!b) continue; b.n++; if (l.u > 0) b.thang++; b.tong += l.u; b.bp += l.u * l.u; b.dinh = Math.max(b.dinh, b.tong); b.sut = Math.max(b.sut, b.dinh - b.tong); if (l.y === 'thanh_ly') b.tl++; if (l.dong_at > dau) b.nay += l.u;
    const k = ngayVn(l.dong_at - 1); if (b.ngay.at(-1)?.[0] !== k) b.ngay.push([k, 0, 0]); const g = b.ngay.at(-1); g[1] += l.u; g[2]++; if (b.ngay.length > 14) b.ngay.shift();
  }
  const tin = new Map<string, Row>(), tam = (l: Row): number | null => (l.tt === 'mo' && gia ? Math.max(-1, (((gia - l.vao) * l.chieu) / l.vao - GIA_ASTER.taker) * l.don_bay) * l.ky_quy : null);
  for (const l of db.all(`SELECT * FROM btc_lenh WHERE tin_at >= COALESCE((SELECT min(tin_at) FROM (SELECT DISTINCT vao_ma, tin_at FROM btc_lenh ORDER BY tin_at DESC LIMIT 200)), 0) ORDER BY tin_at DESC, id`)) {
    const k = `${l.vao_ma}:${l.tin_at}`; if (!tin.has(k)) tin.set(k, { vao_ma: l.vao_ma, tin_at: l.tin_at, chieu: l.chieu, ly_do: l.ly_do, ky_quy: l.ky_quy, don_bay: l.don_bay, ra: {} });
    const t = tam(l); if (l.tt === 'mo' && bo[`${l.vao_ma}:${l.ra_ma}`]) bo[`${l.vao_ma}:${l.ra_ma}`].dang += t ?? 0;
    tin.get(k)!.ra[l.ra_ma] = { tt: l.tt, vao: l.vao, sl: l.cat ?? l.sl, khoa: !!l.cat, tp: l.tp, mo_at: l.mo_at, dong_at: l.dong_at, dong: l.gia_dong, y: l.ly_do_dong, u: l.lai_usd ?? t };
  }
  for (const b of Object.values(bo)) { b.sai_so = b.n > 1 ? 2 * Math.sqrt(Math.max(0, b.bp / b.n - (b.tong / b.n) ** 2) / (b.n - 1)) : null; delete b.bp; delete b.dinh; }
  return { bat: q.bat, tu: Number(db.setting('btc_tu')) || null, gia, gia_at: Number(db.setting('btc_gia_at')) || null, ky_quy: q.ky_quy_usd, don_bay: q.don_bay, chinh: BO_CHINH,
    vao: Object.entries(VAO).map(([ma, v]) => ({ ma, ten: v.ten, mo_ta: v.mo_ta })), ra: Object.entries(RA).map(([ma, x]) => ({ ma, ten: x.ten, nhom: x.nhom })), bo, tin: [...tin.values()], thu: THU_BTC };
}
