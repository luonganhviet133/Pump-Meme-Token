import { spawn, spawnSync } from 'node:child_process';
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { dbPath } from './db.ts';
import { luuEnv } from './setup.ts';
import { ENV_FILE, ROOT, loadEnv } from './util.ts';

export const DICH = /^(?:[a-z_][\w-]*@)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;
/** Gói ứng dụng cho VPS: mã nguồn, bản chụp nhất quán của dữ liệu, cấu hình và tệp khóa. Trả về đường dẫn gói. */
export function dongGoi(tam: string): string {
  const g = path.join(tam, 'goi'); mkdirSync(path.join(g, 'data'), { recursive: true }); mkdirSync(path.join(g, 'node_modules'));
  for (const f of ['src', 'vps', 'fixtures', 'config', 'package.json', 'node_modules/decimal.js']) cpSync(path.join(ROOT, f), path.join(g, f), { recursive: true });
  const db = new DatabaseSync(dbPath('live'), { readOnly: true }); try { db.exec(`VACUUM INTO '${path.join(g, 'data', 'live.db').replaceAll("'", "''")}'`); } finally { db.close(); }
  if (existsSync(ENV_FILE)) cpSync(ENV_FILE, path.join(g, 'env.moi')); else writeFileSync(path.join(g, 'env.moi'), '');
  const r = spawnSync('tar', ['-czf', 'goi.tgz', '-C', 'goi', '.'], { cwd: tam, stdio: ['ignore', 'inherit', 'inherit'] }); if (r.status) throw new Error('Không đóng gói được'); return path.join(tam, 'goi.tgz');
}
/** Một kết nối SSH duy nhất, nên mật khẩu VPS chỉ hỏi một lần và do SSH tự hỏi. */
export const lenhXa = (v: string) => `set -e; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; tar -xzf - --no-same-owner -C "$T"; bash "$T/vps/cai-dat.sh" "$T" ${v}`;
async function lenVps(dich: string, cong: string): Promise<void> {
  if (!DICH.test(dich ?? '') || !/^\d{1,5}$/.test(cong)) throw new Error('Cách dùng: npm.cmd run len-vps root@địa-chỉ-VPS [cổng SSH]');
  const tam = mkdtempSync(path.join(os.tmpdir(), 'meme-radar-'));
  try {
    console.log('1/2 Đóng gói ứng dụng và dữ liệu'); const goi = dongGoi(tam); console.log('2/2 Gửi lên VPS và cài. Nhập mật khẩu VPS khi được hỏi, chữ gõ vào không hiện ra.');
    const p = spawn('ssh', ['-p', cong, '-o', 'ServerAliveInterval=15', dich, lenhXa(process.version)], { stdio: ['pipe', 'pipe', 'inherit'] }); let ra = '';
    p.stdout.on('data', d => { ra += d; process.stdout.write(d); }); p.stdin.on('error', () => {}); createReadStream(goi).pipe(p.stdin);
    const ma = await new Promise((ok, no) => { p.on('error', no); p.on('exit', ok); }); if (ma || !ra.includes('MEME-RADAR-CHAY')) throw new Error('Chưa cài xong lên VPS. Dữ liệu trên máy này vẫn nguyên.');
  } finally { rmSync(tam, { recursive: true, force: true }); }
  // Chỉ một nơi được gửi số liệu lên website, nếu không hai quỹ sẽ ghi đè nhau.
  if (process.env.ONLINE_URL) luuEnv({ ONLINE_URL: '' });
}
if (import.meta.main) { loadEnv(); lenVps(process.argv[2]!, process.argv[3] ?? '22').then(() => console.log('\nXong. VPS đang chạy 24/24 và tự chạy lại khi khởi động máy.\nTắt ứng dụng trên máy này bằng Ctrl+C để chỉ còn VPS làm việc.'), e => { console.error(`\n${e.message}`); process.exit(1); }); }
