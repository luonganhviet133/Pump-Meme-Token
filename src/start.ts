import { spawn } from 'node:child_process';
import path from 'node:path';

/** Vỏ ngoài: giữ ứng dụng chạy và mở lại bằng mã mới khi bảng điều khiển yêu cầu (mã thoát 75). Tệp này cố ý rất ngắn để hiếm khi phải sửa. */
export const NAP_LAI = 75;
if (import.meta.main) {
  let con: ReturnType<typeof spawn> | undefined, dung = false;
  const chay = () => { con = spawn(process.execPath, ['--no-warnings', path.join(import.meta.dirname, 'phien.ts'), ...process.argv.slice(2)], { stdio: 'inherit' }); con.on('exit', c => { if (c === NAP_LAI && !dung) chay(); else process.exit(c ?? 1); }); };
  process.on('SIGINT', () => { dung = true; }); process.on('SIGTERM', () => { dung = true; con?.kill('SIGTERM'); }); chay();
}
