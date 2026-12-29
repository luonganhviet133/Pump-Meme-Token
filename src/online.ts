import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { DB, Row } from './db.ts';
import type { Config } from './config.ts';
import { xemQuy } from './quy.ts';
import { xemDay } from './day-trade.ts';
import { xemBtc } from './btc.ts';
import { xemTacTu } from './tac-tu.ts';
import { luuEnv } from './setup.ts';
import { ROOT, loadEnv } from './util.ts';

/** Bản chụp chỉ gồm số liệu quỹ ảo và token công khai. Không có khóa, địa chỉ RPC hay cấu hình của máy. */
export function banChup(db: DB, cfg: Config, now: number): Row {
  const q: Row = {}, gon = (o: Row, k: string, n: number) => ({ ...o, ...(o[k] && { [k]: o[k].slice(0, n) }) }), thua = (a: Row[], n: number) => { const b = Math.max(1, Math.ceil(a.length / n)); return a.filter((_, i) => i % b === 0 || i === a.length - 1); };
  const t = xemQuy(db, cfg, { tab: 'tong-quan' }, now); if (t.duong) t.duong = thua(t.duong, 400); q['tong-quan'] = t;
  q.lenh = gon(xemQuy(db, cfg, { tab: 'lenh' }, now), 'lenh', 80); for (const l of ['dat', 'x5', 'lo', 'tat']) q[`tim:${l}`] = gon(xemQuy(db, cfg, { tab: 'tim', loc: l }, now), 'tim', 60);
  q.san = xemQuy(db, cfg, { tab: 'san' }, now); q.dau = xemQuy(db, cfg, { tab: 'dau' }, now); q.smc = xemQuy(db, cfg, { tab: 'smc' }, now); q.loc = xemQuy(db, cfg, { tab: 'loc' }, now); q['tac-tu'] = { ...xemQuy(db, cfg, { tab: 'tac-tu' }, now), tac_tu: xemTacTu(db, cfg, now) }; return { at: now, tz: cfg.hien_thi.mui_gio, quy: q, day: xemDay(db, cfg, now), btc: xemBtc(db, cfg, now) };
}
/** Gửi bản chụp lên website; trả về số KB, hoặc null khi chưa thiết lập. */
export async function dayLen(db: DB, cfg: Config, now: number, goc = process.env.ONLINE_URL, khoa = process.env.ONLINE_KEY): Promise<number | null> {
  if (!goc || !khoa) return null; const b = gzipSync(JSON.stringify(banChup(db, cfg, now)));
  const r = await fetch(`${goc}/api/nhan`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${khoa}` }, body: b, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Website online trả HTTP ${r.status}`); return Math.max(1, Math.round(b.length / 1024));
}

/** Bỏ mật khẩu đã đổi trên website, quay về mật khẩu trong .env. Dùng khi quên mật khẩu mới. */
export async function datLaiMk(goc = process.env.ONLINE_URL, khoa = process.env.ONLINE_KEY): Promise<void> {
  if (!goc || !khoa) throw new Error('Website chưa được thiết lập'); const r = await fetch(`${goc}/api/dat-lai-mk`, { method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${khoa}` }, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`Website trả HTTP ${r.status}`);
}

export type ChayVercel = (args: string[], o?: { vao?: string; lay?: boolean }) => Promise<{ ma: number; ra: string }>;
const vercel: ChayVercel = (args, o = {}) => new Promise((ok, no) => {
  const p = spawn('npx', ['--yes', 'vercel@latest', ...args], { cwd: ROOT, shell: process.platform === 'win32', stdio: [o.vao === undefined ? 'inherit' : 'pipe', o.lay ? 'pipe' : 'inherit', 'inherit'] }); let ra = '';
  p.stdout?.on('data', d => { ra += d; }); p.on('error', no); p.on('exit', c => ok({ ma: c ?? 1, ra })); if (o.vao !== undefined) p.stdin!.end(o.vao);
});
/** Đưa bản mới lên dự án đã có, không hỏi gì. Dùng cho nút trên bảng điều khiển. */
export async function capNhatWeb(vc: ChayVercel = vercel): Promise<string> {
  const u = process.env.ONLINE_URL; if (!u) throw new Error('Website chưa được thiết lập');
  if ((await vc(['whoami'], { vao: '', lay: true })).ma) throw new Error('Máy này chưa đăng nhập Vercel');
  if ((await vc(['deploy', '--prod', '--yes'], { vao: '', lay: true })).ma) throw new Error('Vercel không nhận bản mới. Xem nhật ký phía dưới.'); return u;
}
/** Đưa website lên Vercel. Đăng nhập, điều khoản và gói cơ sở dữ liệu do chủ tài khoản tự bấm trong lúc lệnh chạy. */
export async function lenOnline(o: { vc?: ChayVercel; noi?: (s: string) => void; thu?: (u: string) => Promise<boolean> } = {}): Promise<string> {
  const vc = o.vc ?? vercel, noi = o.noi ?? (s => console.log(`\n${s}`)), can = async (a: string[], x?: { vao?: string; lay?: boolean }) => { const r = await vc(a, x); if (r.ma) throw new Error(`Lệnh vercel ${a[0]} không thành công`); return r.ra; };
  const thu = o.thu ?? (async u => { try { const r = await fetch(`${u}/api/meta`, { redirect: 'manual', signal: AbortSignal.timeout(15000) }); return r.headers.get('x-meme-radar') === '1' && r.status === 401; } catch { return false; } });
  noi('1/5 Tài khoản Vercel'); if ((await vc(['whoami'], { lay: true })).ma) await can(['login']);
  noi('2/5 Dự án'); await can(['link', '--yes', '--project', 'meme-radar-quy-ao']);
  noi('3/5 Khóa của website'); if (!process.env.ONLINE_KEY) luuEnv({ ONLINE_KEY: randomBytes(32).toString('base64url') }); if (!process.env.ONLINE_MAT_KHAU) luuEnv({ ONLINE_MAT_KHAU: randomBytes(12).toString('base64url') });
  for (const k of ['ONLINE_KEY', 'ONLINE_MAT_KHAU']) await can(['env', 'add', k, '--environment', 'production', '--force', '--sensitive', '--yes'], { vao: process.env[k]! });
  noi('4/5 Nơi lưu số liệu (chọn gói Free khi được hỏi)'); if (!(await can(['env', 'ls', 'production'], { lay: true })).includes('KV_REST_API_URL')) { if ((await vc(['integration', 'add', 'upstash/upstash-kv', '--environment', 'production', '--no-env-pull'])).ma) throw new Error('Chưa tạo được nơi lưu. Mở https://vercel.com/marketplace/upstash/upstash-kv, cài gói Free, nối với dự án meme-radar-quy-ao rồi chạy lại lệnh này.'); }
  noi('5/5 Đưa website lên'); const ra = await can(['deploy', '--prod', '--yes'], { lay: true }), dep = /[\w-]+\.vercel\.app/.exec(ra)?.[0]; if (!dep) throw new Error('Không đọc được địa chỉ website');
  const tin = await can(['inspect', dep, '--json'], { lay: true }), ds = [...new Set([...tin.matchAll(/[\w-]+\.vercel\.app/g)].map(m => m[0]))].sort((a, b) => +(a === dep) - +(b === dep) || a.length - b.length);
  for (const h of ds.length ? ds : [dep]) if (await thu(`https://${h}`)) { luuEnv({ ONLINE_URL: `https://${h}` }); return `https://${h}`; }
  throw new Error('Website đã lên nhưng chưa trả lời đúng. Mở dự án trên Vercel, xem mục Deployment Protection và nhật ký.');
}
if (import.meta.main) { loadEnv(); lenOnline().then(u => { console.log(`\nXong: ${u}\nMật khẩu xem nằm ở dòng ONLINE_MAT_KHAU trong tệp .env.\nMở trang Điều khiển, bấm Khởi động lại để bắt đầu gửi số liệu.`); process.exit(0); }, e => { console.error(`\n${e.message}`); process.exit(1); }); }
