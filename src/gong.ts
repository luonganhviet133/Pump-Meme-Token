import { BO_LOC_GOC, chayLenh, khopBan, khopMua, type Phi, type ThamSo } from './quy.ts';
import type { Row } from './db.ts';
import { DAY, HOUR } from './util.ts';

/** Sau khi bán, giá vẫn được đo tiếp. Tệp này trả lời: nếu không bán thì ra sao, và cách thoát khác có tốt hơn không. */
export const THEO_SAU = 7 * DAY;
export const MOC_SAU = [HOUR, 6 * HOUR, DAY, 7 * DAY];
/** Lệnh vào: giá và thanh khoản đo được lúc mua, cùng toàn bộ đường giá xếp từng bộ ba giờ, giá, thanh khoản. */
export type Vao = { at: number; gia: number; tk: number; duong: Float64Array };
export const layVao = (duong: Float64Array, at: number): Vao | null => { for (let i = 0; i < duong.length; i += 3) if (duong[i] === at) return { at, gia: duong[i + 1]!, tk: duong[i + 2]!, duong }; return null; };

/** Số lãi nếu giữ nguyên cả lệnh sau lúc bán, đã trừ phí và trượt giá. moc theo thứ tự MOC_SAU, null khi chưa tới giờ đó.
 *  dinh chỉ biết được khi đã qua, nên không phải số có thể ăn trọn; nay và moc mới là kết quả làm được. */
export function sauBan(v: Vao, dong_at: number, lai: number, p: Phi, co: number, now: number): Row | null {
  const sl = khopMua(co, v.gia, v.tk, p).sl, D = v.duong, moc: (number | null)[] = MOC_SAU.map(() => null); let dinh = -Infinity, day = Infinity, hoi_at: number | null = null, nay = lai, cuoi = dong_at, so = 0;
  for (let i = 0; i < D.length; i += 3) {
    const at = D[i]!; if (at <= dong_at || at > dong_at + THEO_SAU || at > now) continue; const x = khopBan(sl, D[i + 1]!, D[i + 2]!, p).usd / co - 1; so++; nay = x; cuoi = at; if (x > dinh) dinh = x; if (x < day) day = x; if (hoi_at === null && x >= 0) hoi_at = at;
    MOC_SAU.forEach((h, k) => { if (at <= dong_at + h) moc[k] = x; });
  }
  if (!so) return null; MOC_SAU.forEach((h, k) => { if (now < dong_at + h) moc[k] = null; else moc[k] ??= lai; });
  const ket = lai <= 0 ? (hoi_at !== null ? 'cat_som' : nay > lai ? 'hoi_mot_phan' : 'cat_dung') : nay > lai ? 'chot_som' : 'chot_dung';
  return { nay, dinh, day, hoi_at, moc, ket, gio: cuoi - dong_at, tam: now < dong_at + DAY };
}

const GOC = { chot1_x: 1e9, chot1_pt: 1, chot2_x: 1e9, cat_lo: 0, tk_san: 0 }, KHOA = { chot1_x: 1.3, chot1_pt: 0.01, chot2_x: 1e9 };
/** Các cách thoát được thử trên cùng những lệnh đã vào. Nhóm cat và lai chỉ đổi một phần của luật đang dùng để thấy đúng tác dụng của phần đó. */
export const CACH: { ma: string; nhom: 'goc' | 'cat' | 'lai' | 'gong'; P: Partial<ThamSo> }[] = [
  { ma: 'luat_nay', nhom: 'goc', P: {} },
  ...[20, 30, 40, 50, 70].map(c => ({ ma: `cat_${c}`, nhom: 'cat' as const, P: { cat_lo: 1 - c / 100 } })), { ma: 'cat_khong', nhom: 'cat', P: { cat_lo: 0, tk_san: 0 } },
  ...[10, 20, 30, 50].map(c => ({ ma: `lui_${c}`, nhom: 'lai' as const, P: { ...KHOA, giam_dinh: c / 100 } })), { ma: 'lai_khong', nhom: 'lai', P: { chot1_x: 1e9 } },
  { ma: 'gong_het', nhom: 'gong', P: GOC },
];
export const HAN_THU = ['het_ngay', 'mot_ngay', 'bay_ngay'] as const;
const nho = new Map<string, number>();
/** Trung bình mỗi lệnh của từng cách thoát ở ba thời hạn. Thời hạn 24 giờ và 7 ngày chỉ tính lệnh đã đủ tuổi, để không trộn lệnh dở dang. */
export function thuCach(ds: { khoa: string; v: Vao; P: ThamSo }[], p: Phi, co: number, now: number): Row[] {
  if (nho.size > 2e5) nho.clear();
  return CACH.map(c => ({ ma: c.ma, nhom: c.nhom, han: HAN_THU.map((h, k) => {
    const r: number[] = []; for (const { khoa, v, P } of ds) {
      const het = k ? v.at + (k === 1 ? DAY : THEO_SAU) : P.het_han!; if (k && now < het) continue; const id = `${khoa}|${c.ma}|${k}|${co}|${p.phi}|${p.truot}`; let x = nho.get(id);
      if (x === undefined) { x = chayLenh({ gia: v.gia, thanh_khoan: v.tk, tim_at: v.at, duong: v.duong }, { ...BO_LOC_GOC, ...P, ...c.P, het_han: het }, p, Infinity, co).r - 1; if (now > het + HOUR) nho.set(id, x); } r.push(Math.min(9, x));
    }
    const n = r.length, tong = r.reduce((s, x) => s + x, 0); return { n, tb: n ? tong / n : null, bo: n > 1 ? (tong - Math.max(...r)) / (n - 1) : null, thang: r.filter(x => x > 0).length };
  }) }));
}
/** Gộp kết quả sau khi bán của các lệnh lỗ và các lệnh lãi. */
export function gopSau(lenh: Row[]): Row[] {
  const tb = (a: number[]) => (a.length ? a.reduce((s, x) => s + Math.min(9, x), 0) / a.length : null);
  return ([['cat', (v: Row) => v.lai <= 0], ['chot', (v: Row) => v.lai > 0]] as const).map(([nhom, f]) => { const a = lenh.filter(v => v.dong_at && v.sau && f(v)), dem: Record<string, number> = {}; for (const v of a) dem[v.sau.ket] = (dem[v.sau.ket] ?? 0) + 1;
    return { nhom, n: a.length, dem, lai: tb(a.map(v => v.lai)), nay: tb(a.map(v => v.sau.nay)), moc: MOC_SAU.map((_, k) => { const b = a.filter(v => v.sau.moc[k] !== null); return { n: b.length, ban: tb(b.map(v => v.lai)), giu: tb(b.map(v => v.sau.moc[k])) }; }) }; });
}
