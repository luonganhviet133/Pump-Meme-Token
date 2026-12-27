import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'node:path';
import { dbPath } from './db.ts';
import { seedDemo } from './demo.ts';
import { TEP_NHAT_KY } from './dieu-khien.ts';
import { NAP_LAI } from './start.ts';
import { DATA, ENV_FILE, ROOT, loadEnv, redact } from './util.ts';

const KHOA = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'SOLANA_RPC_URL', 'SOLANA_WS_URL', 'AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL', 'ONLINE_URL', 'ONLINE_KEY', 'ONLINE_MAT_KHAU'];
/** Một phiên chạy: web và bộ thu thập. Bảng điều khiển gửi lệnh qua web. */
function phien(): void {
  loadEnv(); mkdirSync(DATA, { recursive: true }); if (existsSync(TEP_NHAT_KY) && statSync(TEP_NHAT_KY).size > 2e6) writeFileSync(TEP_NHAT_KY, '');
  const ghi = (s: string) => { const x = redact(s); try { appendFileSync(TEP_NHAT_KY, x); } catch { /* nhật ký không được làm dừng ứng dụng */ } process.stdout.write(x); }, bao = (s: string) => ghi(`${new Date().toISOString()} [start] ${s}\n`);
  process.stdout.on('error', () => {});
  const demo = process.argv.includes('--demo'); if (!existsSync(dbPath('demo')) || demo) { const r = seedDemo(); bao(`Đã nạp dữ liệu mẫu: ${r.calls} call`); }
  let ma = 0, stopping = false, nap = false, tamDung = false, thuThap: ChildProcess | undefined; const kids: ChildProcess[] = [];
  const stop = (c = 0) => { if (stopping) return; stopping = true; ma = c; for (const k of kids) if (k.connected) k.send('stop'); else k.kill(); setTimeout(() => { kids.forEach(k => k.kill()); process.exit(ma); }, 8000).unref(); if (!kids.length) process.exit(ma); };
  const thu = () => run('collector.ts', [], true);
  const lenh = (m: unknown) => {
    // Trang Quản trị vừa đổi .env: nạp lại khóa rồi chỉ khởi động lại bộ thu thập.
    if (m === 'nap-env') { const e = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {}; for (const k of KHOA) if (e[k]) process.env[k] = e[k]; else delete process.env[k]; if (thuThap?.connected) { nap = true; thuThap.send('stop'); } }
    // Chờ một nhịp để web kịp trả lời trang trước khi dừng.
    if (m === 'khoi-dong-lai') { bao('Khởi động lại theo bảng điều khiển'); setTimeout(() => stop(NAP_LAI), 300); }
    if (m === 'tat') { bao('Tắt theo bảng điều khiển'); setTimeout(() => stop(), 300); }
    if (m === 'dung-thu-thap') { tamDung = true; bao('Tạm dừng thu thập'); if (thuThap?.connected) thuThap.send('stop'); }
    if (m === 'chay-thu-thap') { tamDung = false; if (!thuThap) thu(); }
  };
  function run(file: string, args: string[], restart: boolean): void {
    const p = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'src', file), ...args], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }), began = Date.now();
    for (const s of [p.stdout!, p.stderr!]) { s.setEncoding('utf8'); s.on('data', ghi); }
    kids.push(p); if (file === 'web.ts') p.on('message', lenh); else thuThap = p;
    p.on('exit', code => {
      kids.splice(kids.indexOf(p), 1); if (p === thuThap) thuThap = undefined;
      if (stopping) { if (!kids.length) process.exit(ma); return; }
      if (restart && tamDung) { nap = false; return; }
      if (restart && nap) { nap = false; bao('Nạp lại thiết lập, chạy lại bộ thu thập'); run(file, args, true); }
      else if (restart && code !== 2) { bao(`${file} dừng với mã ${code}, chạy lại`); setTimeout(() => { if (!stopping && !tamDung && !thuThap) run(file, args, true); }, Date.now() - began > 60000 ? 1000 : 10000); }
      else { bao(`${file} dừng với mã ${code}`); stop(code ?? 1); }
    });
  }
  process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());
  run('web.ts', demo ? ['--demo'] : [], false); if (!demo) thu();
}
if (import.meta.main) phien();
