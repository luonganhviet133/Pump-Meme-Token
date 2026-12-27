import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DB, Row } from './db.ts';
import { dauWeb } from './dung-web.ts';
import { capNhatWeb, datLaiMk } from './online.ts';
import { taoLoiTat, type Chay } from './setup.ts';
import { BAN } from './guide.ts';
import { DATA, ROOT, errText } from './util.ts';

export const TEP_NHAT_KY = path.join(DATA, 'nhat-ky.log');
const SRC = path.join(ROOT, 'src');
/** Dấu của mã máy chủ trên đĩa. Tệp giao diện được đọc trực tiếp nên không cần khởi động lại. */
export const dauMa = (dir = SRC) => createHash('sha256').update(readdirSync(dir).filter(f => f.endsWith('.ts')).sort().map(f => { const s = statSync(path.join(dir, f)); return `${f}:${s.size}:${s.mtimeMs}`; }).join('|')).digest('hex').slice(0, 16);
export function docNhatKy(tep = TEP_NHAT_KY, dong = 60): string[] {
  if (!existsSync(tep)) return []; const f = openSync(tep, 'r'); try { const n = fstatSync(f).size, k = Math.min(n, 32768), b = Buffer.alloc(k); readSync(f, b, 0, k, n - k); return b.toString('utf8').split(/\r?\n/).slice(n > k ? 1 : 0).filter(Boolean).slice(-dong); } finally { closeSync(f); }
}
/** Nạp thử mọi mô-đun ở tiến trình riêng. Mã hỏng thì không khởi động lại, bản đang chạy vẫn giữ. */
export const thuMa = (dir = SRC) => new Promise<void>((ok, no) => {
  const ds = readdirSync(dir).filter(f => f.endsWith('.ts'));
  execFile(process.execPath, ['--no-warnings', '--input-type=module', '-e', "const {pathToFileURL:u}=await import('node:url');for(const f of JSON.parse(process.argv[1]))await import(u(f).href);process.exit(0)", JSON.stringify(ds.map(f => path.join(dir, f)))], { timeout: 20000, windowsHide: true }, (e, _, err) => (e ? no(new Error(`Mã mới có lỗi nên chưa khởi động lại. ${(/^\w*Error.*$/m.exec(err)?.[0] ?? e.message).slice(0, 200)}`)) : ok()));
});

export type DieuKhien = { gui?: (m: string) => boolean; chay?: Chay; web?: () => Promise<string>; thu?: () => Promise<void>; dau?: () => string; banWeb?: (u: string) => Promise<string | null>; datLaiMk?: () => Promise<void> };
const hoiBan = async (u: string) => { try { const r = await fetch(`${u}/ban.txt?t=${Date.now()}`, { signal: AbortSignal.timeout(4000) }); return r.ok ? (await r.text()).trim() : null; } catch { return null; } };
export function bangDieuKhien(o: DieuKhien = {}) {
  const luc = Date.now(), dau = o.dau ?? dauMa, goc = dau(); let tamDung = false, dangWeb = false, ban = { luc: 0, d: null as string | null };
  const cuWeb = async () => { const u = process.env.ONLINE_URL; if (!u) return null; if (Date.now() - ban.luc > 30000) ban = { luc: Date.now(), d: await (o.banWeb ?? hoiBan)(u) }; return ban.d === null ? null : ban.d !== dauWeb(); };
  const gui = (m: string) => { if (!o.gui?.(m)) throw new Error('Ứng dụng được mở theo cách không hỗ trợ nút này. Mở bằng biểu tượng Meme Radar.'); };
  return {
    maMoi: () => dau() !== goc, luc,
    xem: async (db: DB): Promise<Row> => ({ ban: BAN, ban_dia: JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, chay_tu: luc, ma_moi: dau() !== goc, tam_dung: tamDung, dieu_khien_duoc: !!o.gui, windows: process.platform === 'win32', nhat_ky: docNhatKy(),
      web: { url: process.env.ONLINE_URL || null, cu: await cuWeb(), gui: db.get("SELECT state, last_ok_at, last_error, note FROM source_status WHERE source='online'") ?? null }, ai: !!process.env.AI_API_KEY }),
    lam: async (db: DB, viec: unknown): Promise<Row> => {
      switch (viec) {
        case 'khoi_dong_lai': await (o.thu ?? thuMa)(); gui('khoi-dong-lai'); return { ok: true, tin: 'Đang khởi động lại' };
        case 'tat': gui('tat'); return { ok: true, tin: 'Đang tắt ứng dụng' };
        case 'tam_dung': gui('dung-thu-thap'); tamDung = true; return { ok: true, tin: 'Đã tạm dừng thu thập và giao dịch ảo' };
        case 'chay_tiep': gui('chay-thu-thap'); tamDung = false; return { ok: true, tin: 'Bộ thu thập đang chạy lại' };
        case 'web_online': {
          if (dangWeb) throw new Error('Đang cập nhật website, chờ một chút'); dangWeb = true;
          try { const u = await (o.web ?? capNhatWeb)(); ban.luc = 0; return { ok: true, tin: `Đã cập nhật ${u}` }; } finally { dangWeb = false; }
        }
        // Chỉ trả về mật khẩu xem website do ứng dụng tự tạo, không bao giờ trả khóa API.
        case 'mat_khau': { const m = process.env.ONLINE_MAT_KHAU; if (!m) throw new Error('Chưa có mật khẩu website'); return { ok: true, chep: m, tin: 'Đã chép mật khẩu ban đầu của website' }; }
        case 'mat_khau_goc': await (o.datLaiMk ?? datLaiMk)(); return { ok: true, tin: 'Website dùng lại mật khẩu ban đầu. Mọi thiết bị phải đăng nhập lại.' };
        case 'loi_tat': await taoLoiTat(o.chay); return { ok: true, tin: 'Đã tạo biểu tượng Meme Radar ngoài màn hình' };
        default: throw new Error('Không có việc này');
      }
    },
  };
}
export const loiDk = (e: unknown): Row => ({ ok: false, loi: errText(e) });
