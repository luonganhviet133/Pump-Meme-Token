import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DB, dbPath } from './db.ts';
import { CONFIG_PATH, parseConfig } from './config.ts';
import { DATA } from './util.ts';

/** Ảnh chụp nhất quán bằng VACUUM INTO, chạy được khi bộ thu thập đang ghi. Tệp .env không bao giờ được chép. */
export async function backup(db: DB, mode: 'live' | 'demo', root = path.join(DATA, 'backups'), tuDong = false): Promise<string> {
  const dir = path.join(root, `${new Date().toISOString().replace(/[:.]/g, '-')}-${mode}`);
  mkdirSync(dir, { recursive: true });
  const size = db.file !== ':memory:' && existsSync(db.file) ? statSync(db.file).size : 0, d = statfsSync(dir);
  if (d.bavail * d.bsize < size * 1.5 + 1e9) { rmSync(dir, { recursive: true }); throw new Error('Ổ đĩa không đủ chỗ để sao lưu'); }
  db.sql.exec(`VACUUM INTO '${path.join(dir, 'radar.db').replaceAll("'", "''")}'`);
  if (existsSync(CONFIG_PATH)) copyFileSync(CONFIG_PATH, path.join(dir, 'cau-hinh.jsonc'));
  writeFileSync(path.join(dir, 'thong-tin.json'), JSON.stringify({ mode, tu_dong: tuDong, tao_luc: new Date().toISOString(), schema: db.get('PRAGMA user_version')!.user_version }, null, 2));
  return dir;
}

/** Các bản sao lưu dữ liệu thật đã hoàn tất, mới nhất trước. */
export function cacBan(root = path.join(DATA, 'backups')): { dir: string; luc: number; tu_dong: boolean }[] {
  if (!existsSync(root)) return [];
  return readdirSync(root).filter(x => x.endsWith('-live')).flatMap(x => { try { const i = JSON.parse(readFileSync(path.join(root, x, 'thong-tin.json'), 'utf8')); return [{ dir: path.join(root, x), luc: Date.parse(i.tao_luc), tu_dong: i.tu_dong === true }]; } catch { return []; } }).sort((a, b) => b.luc - a.luc);
}
/** Chỉ xóa bản tự động cũ; bản người dùng tự tạo được giữ. */
export function donBan(giu: number, root?: string): number { const cu = cacBan(root).filter(x => x.tu_dong).slice(giu); for (const x of cu) rmSync(x.dir, { recursive: true, force: true }); return cu.length; }

/** Kiểm tra bản sao lưu trước, giữ lại bản hiện tại rồi mới thay. */
export function restore(dir: string, file?: string, configFile = CONFIG_PATH): { kept: string | null } {
  const src = path.join(dir, 'radar.db'), info = JSON.parse(readFileSync(path.join(dir, 'thong-tin.json'), 'utf8')), dst = file ?? dbPath(info.mode === 'demo' ? 'demo' : 'live');
  const t = new DatabaseSync(src, { readOnly: true });
  try { if (t.prepare('PRAGMA integrity_check').get()!.integrity_check !== 'ok') throw new Error('Bản sao lưu bị hỏng'); } finally { t.close(); }
  const cfg = path.join(dir, 'cau-hinh.jsonc'); if (existsSync(cfg)) parseConfig(readFileSync(cfg, 'utf8'));
  let kept: string | null = null;
  if (existsSync(dst)) {
    const cur = new DB(dst), hb = Number(cur.setting('collector_heartbeat') ?? 0);
    if (Date.now() - hb < 30000) { cur.close(); throw new Error('Bộ thu thập đang chạy. Dừng ứng dụng rồi khôi phục lại.'); }
    cur.sql.exec('PRAGMA wal_checkpoint(TRUNCATE)'); cur.close();
    kept = `${dst}.truoc-khoi-phuc-${Date.now()}`; renameSync(dst, kept);
    for (const s of ['-wal', '-shm']) rmSync(dst + s, { force: true });
  }
  copyFileSync(src, dst);
  if (existsSync(cfg)) { if (existsSync(configFile)) copyFileSync(configFile, `${configFile}.truoc-khoi-phuc`); copyFileSync(cfg, configFile); }
  return { kept };
}
