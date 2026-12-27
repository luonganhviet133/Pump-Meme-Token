// Dựng phần tĩnh của website. Vercel chạy tệp này khi nhận mã mới, nên chỉ dùng thư viện có sẵn của Node.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const GOC = path.resolve(import.meta.dirname, '..'), TRANG = ['index.html', 'app.js', 'style.css'];
/** Dấu của những tệp website dùng. Website công bố dấu này ở /ban.txt để biết đã nhận mã mới chưa. */
export const dauWeb = () => { const h = createHash('sha256'); for (const f of [...TRANG.map(x => `src/public/${x}`), 'api/index.js', 'vercel.json']) h.update(readFileSync(path.join(GOC, f), 'utf8').replaceAll('\r\n', '\n')); return h.digest('hex').slice(0, 16); };
export function dungTrang(dich = path.join(GOC, 'dist')): void { mkdirSync(dich, { recursive: true }); for (const f of TRANG) cpSync(path.join(GOC, 'src', 'public', f), path.join(dich, f)); writeFileSync(path.join(dich, 'ban.txt'), dauWeb()); }
if (import.meta.main) dungTrang();
