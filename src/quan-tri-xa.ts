import { webcrypto as W } from 'node:crypto';
import type { DB, Row } from './db.ts';
import { lamViec, type Viec } from './setup.ts';
import { BAN } from './guide.ts';
import { MIN, clock, errText, log } from './util.ts';

/** Chỉ những việc này làm được từ website. Việc đụng tới Windows, tệp hay cấu hình quỹ chỉ làm trên máy. */
export const VIEC_XA = ['telegram', 'tat_telegram', 'rpc', 'tat_rpc', 'ai', 'tat_ai'];
const HAN = 10 * MIN, b64 = (s: unknown) => Buffer.from(String(s ?? ''), 'base64'), co = (k: string) => !!process.env[k];
type Kq = { id: string; ok: boolean; tin?: string; loi?: string; bot?: string; nguoi?: Row[]; xong?: boolean };

/** Nhận khóa API do người quản trị nhập trên website. Trình duyệt mã hóa bằng khóa công khai của lần chạy này;
 *  khóa giải mã chỉ nằm trong bộ nhớ của máy, nên website và nơi lưu không đọc được nội dung. */
export async function taoCuaXa(o: { goc?: string; khoa?: string; viec?: Viec; lam?: typeof lamViec } = {}) {
  const cap = await W.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, false, ['encrypt', 'decrypt']);
  const khoa = Buffer.from(await W.subtle.exportKey('spki', cap.publicKey)).toString('base64'); let guiLuc = 0, daLam = new Set<string>();
  // Khi sắp chạy lại, khóa này hết hiệu lực nên gửi khóa rỗng để website biết phải chờ khóa mới.
  const may = (chayLai = false): Row => ({ khoa: chayLai ? null : khoa, at: clock(), ban: BAN, telegram: co('TELEGRAM_BOT_TOKEN') && co('TELEGRAM_CHAT_ID'), rpc: co('SOLANA_RPC_URL'), ai: co('AI_API_KEY') ? process.env.AI_MODEL || 'mặc định' : null });
  const gui = async (b: Row): Promise<Row[]> => {
    const r = await fetch(`${o.goc ?? process.env.ONLINE_URL}/api/lay`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', authorization: `Bearer ${o.khoa ?? process.env.ONLINE_KEY}` }, body: JSON.stringify(b), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`Website trả HTTP ${r.status}`); return ((await r.json()) as Row).lenh ?? [];
  };
  const mo = async (l: Row): Promise<Row> => {
    try {
      const aes = await W.subtle.importKey('raw', await W.subtle.decrypt({ name: 'RSA-OAEP' }, cap.privateKey, b64(l.goi?.k)), 'AES-GCM', false, ['decrypt']);
      return JSON.parse(Buffer.from(await W.subtle.decrypt({ name: 'AES-GCM', iv: b64(l.goi.iv), additionalData: Buffer.from(String(l.id)) }, aes, b64(l.goi.d))).toString('utf8'));
    } catch { throw new Error('Ứng dụng vừa khởi động lại nên không mở được nội dung cũ. Tải lại trang rồi gửi lại.'); }
  };
  /** Trả về true khi có thiết lập đã đổi và bộ thu thập cần chạy lại. */
  const luot = async (db: DB): Promise<{ lam: number; nap: boolean }> => {
    const moi = clock() - guiLuc >= 2 * MIN, ds = await gui(moi ? { may: may() } : {}); if (moi) guiLuc = clock();
    const kq: Kq[] = []; let nap = false;
    for (const l of ds) {
      const id = String(l.id); if (daLam.has(id)) continue; daLam.add(id);
      try {
        const { luc, ...b } = await mo(l); if (!(Math.abs(clock() - luc) < HAN)) throw new Error('Yêu cầu đã quá 10 phút. Gửi lại.');
        if (!VIEC_XA.includes(b.viec)) throw new Error('Việc này chỉ làm được trên máy đang chạy ứng dụng');
        const r = await (o.lam ?? lamViec)(db, b, { ...o.viec, nap: () => (nap = true) }); kq.push({ id, ok: true, tin: r.tin, bot: r.bot, nguoi: r.nguoi, xong: r.xong }); log('quan_tri_xa', `Đã làm việc ${b.viec} từ website`);
      } catch (e) { kq.push({ id, ok: false, loi: errText(e) }); }
    }
    if (daLam.size > 500) daLam = new Set(); if (kq.length) await gui({ may: may(nap), kq }); return { lam: kq.length, nap };
  };
  return { luot, khoa };
}
