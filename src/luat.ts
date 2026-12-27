import type { DB } from './db.ts';
import type { ThamSo } from './quy.ts';

// Tệp này không nạp mã của tệp nào khác, để quỹ, ngăn và phần thi đấu cùng dùng được bất kể thứ tự nạp.
/** Quỹ chia ba ngăn. Ngăn ngày kiếm lãi nhanh; lãi đó nuôi ngăn tuần và ngăn tháng, nơi được phép chờ lâu để có x5, x10 hoặc hơn. */
export type Ngan = 'ngay' | 'tuan' | 'thang';
export const CAC_NGAN: Ngan[] = ['ngay', 'tuan', 'thang'];
export const MUC_TIEU: Record<Ngan, number> = { ngay: 2, tuan: 5, thang: 10 };
export type Luat = Pick<ThamSo, 'cat_lo' | 'chot1_x' | 'chot1_pt' | 'chot2_x' | 'chot2_pt' | 'giam_dinh' | 'giam_dinh2' | 'giu_gio' | 'co_lenh' | 'toi_da_vi_the'> & { moi_ngay?: number; moi_gio?: number; diem_min?: number };
/** Luật bán nới dần theo thời hạn: càng định giữ lâu càng chịu được dao động. giu_gio chỉ áp dụng khi lệnh chưa chốt lần nào. */
export const LUAT: Record<'tuan' | 'thang', Luat> = {
  tuan: { cat_lo: 0.6, chot1_x: 2, chot1_pt: 0.4, chot2_x: 5, chot2_pt: 0.3, giam_dinh: 0.5, giam_dinh2: 0.65, giu_gio: 336, co_lenh: 0.1, toi_da_vi_the: 10, moi_ngay: 3, diem_min: 60 },
  thang: { cat_lo: 0.5, chot1_x: 3, chot1_pt: 0.34, chot2_x: 10, chot2_pt: 0.3, giam_dinh: 0.6, giam_dinh2: 0.7, giu_gio: 720, co_lenh: 0.1, toi_da_vi_the: 10, moi_ngay: 2, diem_min: 65 },
};
/** Luật đang dùng của ngăn dài: bản tự tối ưu gần nhất, hoặc bản khởi đầu ở trên. */
export const luatCua = (db: DB, ngan: 'tuan' | 'thang'): Luat => { const r = db.get('SELECT luat FROM luat_ngan WHERE ngan=? AND den_at IS NULL ORDER BY id DESC LIMIT 1', ngan); return r ? { ...LUAT[ngan], ...JSON.parse(r.luat) } : LUAT[ngan]; };
