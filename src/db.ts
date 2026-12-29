import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DATA } from './util.ts';

export type Row = Record<string, any>;
export const dbPath = (mode: 'live' | 'demo') => path.join(DATA, `${mode}.db`);

/** Mỗi phần tử là một phiên bản lược đồ. Chỉ thêm vào cuối, không sửa phần tử đã phát hành. */
export const MIGRATIONS = [`
CREATE TABLE tokens(
  id INTEGER PRIMARY KEY, chain TEXT NOT NULL, addr_key TEXT NOT NULL, address TEXT NOT NULL,
  symbol TEXT, name TEXT, decimals INTEGER, launchpad TEXT, creator TEXT,
  created_at INTEGER, created_ref TEXT, first_seen_at INTEGER NOT NULL, first_swap_at INTEGER, first_swap_ref TEXT,
  stage TEXT, stage_seen_at INTEGER, migrated_at INTEGER, migrated_ref TEXT, progress TEXT,
  ref_pool_id INTEGER, extra TEXT NOT NULL DEFAULT '{}', reverted INTEGER NOT NULL DEFAULT 0,
  UNIQUE(chain, addr_key));
CREATE INDEX tokens_seen ON tokens(first_seen_at DESC);
CREATE INDEX tokens_symbol ON tokens(symbol COLLATE NOCASE);
CREATE INDEX tokens_creator ON tokens(chain, creator);
CREATE TABLE pools(
  id INTEGER PRIMARY KEY, chain TEXT NOT NULL, addr_key TEXT NOT NULL, address TEXT NOT NULL,
  token_id INTEGER NOT NULL REFERENCES tokens(id), dex TEXT NOT NULL, kind TEXT NOT NULL, quote TEXT,
  created_at INTEGER, first_seen_at INTEGER NOT NULL, verified INTEGER NOT NULL DEFAULT 0, evidence TEXT, source TEXT,
  last_liq TEXT, last_price TEXT, last_at INTEGER, reverted INTEGER NOT NULL DEFAULT 0,
  UNIQUE(chain, addr_key));
CREATE INDEX pools_token ON pools(token_id);
CREATE TABLE pool_ref_log(id INTEGER PRIMARY KEY, token_id INTEGER NOT NULL, from_pool INTEGER, to_pool INTEGER, at INTEGER NOT NULL, reason TEXT NOT NULL);
CREATE TABLE sightings(
  id INTEGER PRIMARY KEY, source TEXT NOT NULL, source_ref TEXT, token_id INTEGER NOT NULL, pool_id INTEGER, stage TEXT NOT NULL DEFAULT '',
  event_at INTEGER, received_at INTEGER NOT NULL, last_at INTEGER NOT NULL, UNIQUE(source, token_id, stage));
CREATE TABLE chain_events(
  id INTEGER PRIMARY KEY, chain TEXT NOT NULL, tx TEXT NOT NULL, pos TEXT NOT NULL, type TEXT NOT NULL,
  token_id INTEGER, pool_id INTEGER, wallet TEXT, usd TEXT, slot INTEGER, event_at INTEGER, received_at INTEGER NOT NULL,
  source TEXT NOT NULL, commitment TEXT NOT NULL DEFAULT 'confirmed', reverted_at INTEGER, data TEXT NOT NULL DEFAULT '{}',
  UNIQUE(chain, tx, pos));
CREATE INDEX events_token ON chain_events(token_id, event_at);
CREATE INDEX events_commit ON chain_events(commitment, received_at);
CREATE TABLE observations(
  id INTEGER PRIMARY KEY, token_id INTEGER NOT NULL, pool_id INTEGER, source TEXT NOT NULL, source_ref TEXT, event_id INTEGER,
  observed_at INTEGER NOT NULL, received_at INTEGER NOT NULL,
  price_usd TEXT, mcap_usd TEXT, mcap_def TEXT, fdv_usd TEXT, liq_usd TEXT, liq_ok_usd TEXT,
  volume_usd TEXT, volume_window TEXT, txns INTEGER, buys INTEGER, sells INTEGER, buyers INTEGER, holders INTEGER,
  top10_pct TEXT, dev_pct TEXT, net_buy_usd TEXT, fx_rate TEXT, fx_pair TEXT, dev_state TEXT,
  missing TEXT NOT NULL DEFAULT '{}', reverted INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX obs_unique ON observations(source, token_id, ifnull(pool_id,0), observed_at);
CREATE INDEX obs_token ON observations(token_id, observed_at);
CREATE INDEX obs_event ON observations(event_id);
CREATE TABLE strategies(id INTEGER PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL, hash TEXT NOT NULL, config TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(name, version), UNIQUE(name, hash));
CREATE TABLE config_versions(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, hash TEXT NOT NULL, json TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(kind, hash));
CREATE TABLE calls(
  id INTEGER PRIMARY KEY, token_id INTEGER NOT NULL REFERENCES tokens(id), strategy TEXT NOT NULL, strategy_id INTEGER NOT NULL REFERENCES strategies(id),
  episode INTEGER NOT NULL, kind TEXT NOT NULL, pool_id INTEGER, source TEXT NOT NULL, source_ref TEXT, obs_id INTEGER,
  called_at INTEGER NOT NULL, decided_at INTEGER NOT NULL, price_usd TEXT, mcap_usd TEXT, mcap_def TEXT, fdv_usd TEXT, liq_usd TEXT,
  volume_usd TEXT, volume_window TEXT, holders INTEGER, age_ms INTEGER, age_basis TEXT, quality TEXT NOT NULL, reasons TEXT NOT NULL, features TEXT NOT NULL,
  expires_at INTEGER NOT NULL, closed_at INTEGER, invalid_reason TEXT, tg_sent_at INTEGER, tg_message_id INTEGER, tg_chat TEXT,
  UNIQUE(token_id, strategy, episode, kind));
CREATE INDEX calls_open ON calls(token_id, closed_at);
CREATE TRIGGER calls_baseline_immutable BEFORE UPDATE OF token_id, strategy, strategy_id, episode, kind, pool_id, source, source_ref, obs_id, called_at, decided_at, price_usd, mcap_usd, mcap_def, fdv_usd, liq_usd, volume_usd, volume_window, holders, age_ms, age_basis, quality, reasons, features ON calls
  BEGIN SELECT RAISE(ABORT, 'Baseline cua call la bat bien'); END;
CREATE TRIGGER calls_no_delete BEFORE DELETE ON calls BEGIN SELECT RAISE(ABORT, 'Khong xoa call'); END;
CREATE TABLE call_state(
  call_id INTEGER PRIMARY KEY REFERENCES calls(id), last_at INTEGER, samples INTEGER NOT NULL DEFAULT 0,
  price_usd TEXT, mcap_usd TEXT, liq_usd TEXT, x_price TEXT, x_mcap TEXT, last_quality TEXT, last_reason TEXT,
  peak_price TEXT, peak_x_price TEXT, peak_price_at INTEGER, peak_mcap TEXT, peak_x_mcap TEXT, peak_mcap_at INTEGER,
  low_price TEXT, low_x_price TEXT, low_price_at INTEGER, dd_call_pct TEXT, dd_peak_pct TEXT, dd_mcap_call_pct TEXT, dd_mcap_peak_pct TEXT,
  low_liq_streak INTEGER NOT NULL DEFAULT 0);
CREATE TABLE call_windows(
  call_id INTEGER NOT NULL, win TEXT NOT NULL, ends_at INTEGER NOT NULL, covered_ms INTEGER NOT NULL DEFAULT 0, samples INTEGER NOT NULL DEFAULT 0, max_gap_ms INTEGER NOT NULL DEFAULT 0,
  peak_x_price TEXT, peak_x_mcap TEXT, low_x_price TEXT, low_x_mcap TEXT, end_x_price TEXT, last_at INTEGER, PRIMARY KEY(call_id, win));
CREATE TABLE milestones(
  id INTEGER PRIMARY KEY, call_id INTEGER NOT NULL, metric TEXT NOT NULL, threshold REAL NOT NULL, status TEXT NOT NULL, reason TEXT,
  seen_at INTEGER NOT NULL, after_at INTEGER, confirmed_at INTEGER, x_value TEXT NOT NULL, obs_id INTEGER, gap INTEGER NOT NULL DEFAULT 0,
  UNIQUE(call_id, metric, threshold));
CREATE TABLE call_flags(
  id INTEGER PRIMARY KEY, call_id INTEGER NOT NULL, kind TEXT NOT NULL, level REAL NOT NULL DEFAULT 0, status TEXT NOT NULL, at INTEGER NOT NULL, obs_id INTEGER, event_id INTEGER, detail TEXT,
  UNIQUE(call_id, kind, level));
CREATE TABLE outbox(
  id INTEGER PRIMARY KEY, dedupe TEXT NOT NULL UNIQUE, grp TEXT NOT NULL, call_id INTEGER, body TEXT NOT NULL, status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, created_at INTEGER NOT NULL, sent_at INTEGER, message_id INTEGER, last_error TEXT);
CREATE INDEX outbox_status ON outbox(status, next_at);
CREATE TABLE source_status(source TEXT PRIMARY KEY, state TEXT NOT NULL, last_try_at INTEGER, last_ok_at INTEGER, last_count INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, retry_at INTEGER, lag_ms INTEGER, note TEXT);
CREATE TABLE source_gaps(id INTEGER PRIMARY KEY, source TEXT NOT NULL, from_at INTEGER NOT NULL, to_at INTEGER, reason TEXT NOT NULL, filled TEXT);
CREATE TABLE checkpoints(source TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE topics(id INTEGER PRIMARY KEY, chain TEXT NOT NULL, topic_id TEXT NOT NULL, list TEXT NOT NULL, snap_at INTEGER NOT NULL, name TEXT, type TEXT, summary TEXT, link TEXT, created_at INTEGER, inflow TEXT, inflow_1h TEXT, inflow_ath TEXT, token_count INTEGER, tokens TEXT NOT NULL, UNIQUE(chain, topic_id, list, snap_at));
CREATE INDEX topics_snap ON topics(chain, list, snap_at DESC);
CREATE TABLE candles(pool_id INTEGER NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL, o TEXT NOT NULL, h TEXT NOT NULL, l TEXT NOT NULL, c TEXT NOT NULL, v TEXT, v_unit TEXT NOT NULL, source TEXT NOT NULL, imported_at INTEGER NOT NULL, PRIMARY KEY(pool_id, tf, t));
CREATE TABLE scores(token_id INTEGER NOT NULL, pool_id INTEGER NOT NULL, day INTEGER NOT NULL, config_hash TEXT NOT NULL, computed_at INTEGER NOT NULL, price_state TEXT NOT NULL, reason TEXT, momentum REAL, sideways REAL, volatility REAL, components TEXT NOT NULL, PRIMARY KEY(pool_id, day, config_hash));
CREATE TABLE watchlist(token_id INTEGER PRIMARY KEY, added_at INTEGER NOT NULL, note TEXT);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE smoke(id INTEGER PRIMARY KEY, adapter TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL, endpoint TEXT NOT NULL, entity TEXT, url TEXT, fields TEXT, detail TEXT);
`, `ALTER TABLE pools ADD COLUMN token_side TEXT;`, `
CREATE TABLE bo_loc(id INTEGER PRIMARY KEY, tu_at INTEGER NOT NULL, den_at INTEGER, tham_so TEXT NOT NULL, tu_id INTEGER, ly_do TEXT NOT NULL);
CREATE TABLE tim_token(
  id INTEGER PRIMARY KEY, token_id INTEGER NOT NULL REFERENCES tokens(id), bo_loc_id INTEGER NOT NULL, tim_at INTEGER NOT NULL, bac INTEGER NOT NULL, giai_doan TEXT,
  gia REAL NOT NULL, von_hoa REAL, thanh_khoan REAL, volume REAL, holder INTEGER, top10 REAL, dev_pct REAL, mua_rong REAL, ty_le_mua REAL, tuoi_phut REAL,
  dat INTEGER NOT NULL, ly_do TEXT NOT NULL, muc_tieu_x REAL NOT NULL, quyet_dinh TEXT NOT NULL,
  x_nay REAL NOT NULL, dinh_x REAL NOT NULL, dinh_at INTEGER, day_x REAL NOT NULL, x2_at INTEGER, x5_at INTEGER, x10_at INTEGER, mau INTEGER NOT NULL, cuoi_at INTEGER, dong_at INTEGER, ket_qua TEXT);
CREATE INDEX tim_token_luc ON tim_token(tim_at);
CREATE INDEX tim_token_token ON tim_token(token_id, dong_at);
CREATE TABLE gia_theo_doi(token_id INTEGER PRIMARY KEY, tu_at INTEGER NOT NULL, den_at INTEGER NOT NULL, cuoi_at INTEGER NOT NULL, gia REAL NOT NULL, thanh_khoan REAL, cho_gia REAL, thieu INTEGER NOT NULL DEFAULT 0, luu_at INTEGER NOT NULL, luu_gia REAL NOT NULL);
CREATE TABLE tim_gia(token_id INTEGER NOT NULL, at INTEGER NOT NULL, gia REAL NOT NULL, thanh_khoan REAL, PRIMARY KEY(token_id, at));
CREATE TABLE quy_dot(id INTEGER PRIMARY KEY, bat_dau INTEGER NOT NULL, ket_thuc INTEGER NOT NULL, von REAL NOT NULL, tien_mat REAL NOT NULL, gia_tri REAL NOT NULL, dong_at INTEGER);
CREATE TABLE quy_vi_the(
  id INTEGER PRIMARY KEY, dot_id INTEGER NOT NULL REFERENCES quy_dot(id), tim_id INTEGER NOT NULL REFERENCES tim_token(id), token_id INTEGER NOT NULL, bo_loc_id INTEGER NOT NULL,
  mua_at INTEGER NOT NULL, gia_mua REAL NOT NULL, von REAL NOT NULL, so_luong REAL NOT NULL, con_lai REAL NOT NULL, muc_tieu_x REAL NOT NULL, dinh_x REAL NOT NULL, dinh_at INTEGER, dat_at INTEGER, buoc INTEGER NOT NULL,
  thu_ve REAL NOT NULL, dong_at INTEGER, lai REAL, ly_do_ban TEXT, UNIQUE(dot_id, token_id));
CREATE INDEX quy_vi_the_mo ON quy_vi_the(token_id, dong_at);
CREATE TABLE quy_khop(id INTEGER PRIMARY KEY, vi_the_id INTEGER NOT NULL REFERENCES quy_vi_the(id), at INTEGER NOT NULL, loai TEXT NOT NULL, gia_tt REAL NOT NULL, gia_khop REAL NOT NULL, so_luong REAL NOT NULL, usd REAL NOT NULL, phi REAL NOT NULL, ly_do TEXT NOT NULL);
CREATE INDEX quy_khop_vi_the ON quy_khop(vi_the_id);
CREATE TRIGGER quy_khop_bat_bien BEFORE UPDATE ON quy_khop BEGIN SELECT RAISE(ABORT, 'So lenh la bat bien'); END;
CREATE TRIGGER quy_khop_khong_xoa BEFORE DELETE ON quy_khop BEGIN SELECT RAISE(ABORT, 'Khong xoa so lenh'); END;
CREATE TABLE quy_gia_tri(dot_id INTEGER NOT NULL, at INTEGER NOT NULL, gia_tri REAL NOT NULL, tien_mat REAL NOT NULL, vi_the INTEGER NOT NULL, PRIMARY KEY(dot_id, at));
CREATE TABLE toi_uu(ngay TEXT PRIMARY KEY, at INTEGER NOT NULL, so_mau INTEGER NOT NULL, so_x5 INTEGER NOT NULL, cu_id INTEGER NOT NULL, moi_id INTEGER, ket_luan TEXT NOT NULL, chi_tiet TEXT NOT NULL);`, `
ALTER TABLE tim_token ADD COLUMN rui_ro TEXT;
ALTER TABLE tim_token ADD COLUMN ai_y_kien TEXT;
ALTER TABLE tim_token ADD COLUMN ai_diem REAL;
ALTER TABLE tim_token ADD COLUMN ai_ly_do TEXT;
CREATE TABLE tac_tu(id INTEGER PRIMARY KEY, ma TEXT NOT NULL, at INTEGER NOT NULL, viec TEXT NOT NULL, muc TEXT NOT NULL, token_vao INTEGER NOT NULL, token_ra INTEGER NOT NULL, chi_phi REAL NOT NULL);
CREATE INDEX tac_tu_ma ON tac_tu(ma, at);`, `
CREATE TABLE cl_vi_the(id INTEGER PRIMARY KEY, ma TEXT NOT NULL, token_id INTEGER NOT NULL, tim_id INTEGER NOT NULL, tham_so TEXT NOT NULL, mua_at INTEGER NOT NULL, gia_mua REAL NOT NULL, so_luong REAL NOT NULL, con_lai REAL NOT NULL, dinh_x REAL NOT NULL, buoc INTEGER NOT NULL, thu_ve REAL NOT NULL, dang_co REAL NOT NULL, dong_at INTEGER, ly_do_ban TEXT, UNIQUE(ma, token_id));
CREATE INDEX cl_mo ON cl_vi_the(token_id) WHERE dong_at IS NULL;
CREATE INDEX cl_ma ON cl_vi_the(ma, mua_at);
INSERT INTO bo_loc(tu_at, tham_so, tu_id, ly_do) SELECT unixepoch()*1000, json_set(tham_so, '$.giu_gio', 12), id, 'Bản 1.6.0: bán lệnh không tăng sau 12 giờ để vốn không bị kẹt' FROM bo_loc WHERE den_at IS NULL AND json_extract(tham_so, '$.giu_gio')=48;
UPDATE bo_loc SET den_at=unixepoch()*1000 WHERE den_at IS NULL AND json_extract(tham_so, '$.giu_gio')=48;`, `
CREATE TABLE quy_vi_the_moi(
  id INTEGER PRIMARY KEY, dot_id INTEGER NOT NULL REFERENCES quy_dot(id), tim_id INTEGER NOT NULL REFERENCES tim_token(id), token_id INTEGER NOT NULL, bo_loc_id INTEGER NOT NULL,
  mua_at INTEGER NOT NULL, gia_mua REAL NOT NULL, von REAL NOT NULL, so_luong REAL NOT NULL, con_lai REAL NOT NULL, muc_tieu_x REAL NOT NULL, dinh_x REAL NOT NULL, dinh_at INTEGER, dat_at INTEGER, buoc INTEGER NOT NULL,
  thu_ve REAL NOT NULL, dong_at INTEGER, lai REAL, ly_do_ban TEXT, ngan TEXT NOT NULL DEFAULT 'ngay', luat TEXT);
INSERT INTO quy_vi_the_moi SELECT id, dot_id, tim_id, token_id, bo_loc_id, mua_at, gia_mua, von, so_luong, con_lai, muc_tieu_x, dinh_x, dinh_at, dat_at, buoc, thu_ve, dong_at, lai, ly_do_ban, 'ngay', NULL FROM quy_vi_the;
DROP TABLE quy_vi_the; ALTER TABLE quy_vi_the_moi RENAME TO quy_vi_the;
CREATE INDEX quy_vi_the_mo ON quy_vi_the(token_id, dong_at);
CREATE INDEX quy_vi_the_ngan ON quy_vi_the(dot_id, ngan, mua_at);
ALTER TABLE tim_token ADD COLUMN ngan TEXT NOT NULL DEFAULT 'ngay';
ALTER TABLE tim_token ADD COLUMN diem REAL;
CREATE TABLE quy_ngan(dot_id INTEGER NOT NULL REFERENCES quy_dot(id), ma TEXT NOT NULL, tien_mat REAL NOT NULL, von_goc REAL NOT NULL, nhan REAL NOT NULL, chuyen REAL NOT NULL, lai_chot REAL NOT NULL, dinh_lai REAL NOT NULL, PRIMARY KEY(dot_id, ma));
CREATE TABLE quy_chuyen(id INTEGER PRIMARY KEY, dot_id INTEGER NOT NULL REFERENCES quy_dot(id), at INTEGER NOT NULL, tu TEXT NOT NULL, den TEXT NOT NULL, usd REAL NOT NULL);
CREATE TABLE quy_ky(id INTEGER PRIMARY KEY, dot_id INTEGER NOT NULL REFERENCES quy_dot(id), bat_dau INTEGER NOT NULL, ket_thuc INTEGER NOT NULL, dau REAL NOT NULL, cuoi REAL);
CREATE TABLE theo_dau(token_id INTEGER PRIMARY KEY REFERENCES tokens(id), ngan TEXT NOT NULL, lan_dau INTEGER NOT NULL, lan_cuoi INTEGER NOT NULL, so_lan INTEGER NOT NULL, gia_dau REAL NOT NULL, gia REAL NOT NULL, tk_dau REAL NOT NULL, thanh_khoan REAL NOT NULL, von_hoa REAL NOT NULL, tuoi_ngay REAL NOT NULL, diem REAL NOT NULL, ly_do TEXT NOT NULL, trang_thai TEXT NOT NULL);
UPDATE quy_dot SET ket_thuc=bat_dau+1296000000 WHERE dong_at IS NULL AND ket_thuc=bat_dau+604800000;
INSERT INTO quy_ky(dot_id, bat_dau, ket_thuc, dau) SELECT id, bat_dau, ket_thuc, von FROM quy_dot WHERE dong_at IS NULL;
INSERT INTO bo_loc(tu_at, tham_so, tu_id, ly_do) SELECT unixepoch()*1000, json_set(tham_so, '$.chot1_pt', 0.5, '$.chot2_x', 3, '$.giam_dinh2', 0.65, '$.co_lenh', 0.08, '$.toi_da_vi_the', 12, '$.moi_gio', 3), id, 'Bản 1.7.0: bộ này chỉ dùng cho ngăn ngày, chốt ở x2 và x3' FROM bo_loc WHERE den_at IS NULL;
UPDATE bo_loc SET den_at=unixepoch()*1000 WHERE den_at IS NULL AND id<(SELECT max(id) FROM bo_loc);`, `
ALTER TABLE theo_dau ADD COLUMN rui_ro TEXT;
ALTER TABLE theo_dau ADD COLUMN xet_at INTEGER;`, `
CREATE TABLE luat_ngan(id INTEGER PRIMARY KEY, ngan TEXT NOT NULL, tu_at INTEGER NOT NULL, den_at INTEGER, luat TEXT NOT NULL, ly_do TEXT NOT NULL);
CREATE TABLE thach_dau(id INTEGER PRIMARY KEY, tao_at INTEGER NOT NULL, ket_at INTEGER, tham_so TEXT NOT NULL, ly_do TEXT NOT NULL);
ALTER TABLE cl_vi_the ADD COLUMN dau_hieu TEXT;`, `
CREATE TABLE dt_lenh(id INTEGER PRIMARY KEY, luat TEXT NOT NULL, coin TEXT NOT NULL, chieu INTEGER NOT NULL, kieu TEXT NOT NULL, ly_do TEXT NOT NULL, tin_at INTEGER NOT NULL, vao REAL NOT NULL, sl REAL NOT NULL, tp REAL NOT NULL, het_cho INTEGER NOT NULL, giu REAL NOT NULL, tt TEXT NOT NULL, so_luong REAL NOT NULL, rui_ro_usd REAL NOT NULL, xet_den INTEGER NOT NULL, mo_at INTEGER, dong_at INTEGER, gia_dong REAL, ly_do_dong TEXT, lai_usd REAL, lai_r REAL, gia_cuoi REAL, cuoi_at INTEGER, UNIQUE(luat, coin, tin_at));
CREATE INDEX dt_lenh_tt ON dt_lenh(luat, tt, dong_at);
CREATE TABLE dt_gia_tri(at INTEGER PRIMARY KEY, gia_tri REAL NOT NULL);`, `
ALTER TABLE dt_gia_tri ADD COLUMN scalp REAL;`, `
ALTER TABLE dt_gia_tri ADD COLUMN lieu REAL;`, `
ALTER TABLE dt_gia_tri ADD COLUMN ngan REAL;`, `
ALTER TABLE dt_lenh ADD COLUMN cat REAL;`, `
ALTER TABLE cl_vi_the ADD COLUMN von REAL NOT NULL DEFAULT 40;`, `
CREATE TABLE btc_lenh(id INTEGER PRIMARY KEY, vao_ma TEXT NOT NULL, ra_ma TEXT NOT NULL, chieu INTEGER NOT NULL, ly_do TEXT NOT NULL, tin_at INTEGER NOT NULL, vao REAL NOT NULL, sl REAL NOT NULL, tp REAL NOT NULL, cat REAL, het_cho INTEGER NOT NULL, giu REAL NOT NULL, tt TEXT NOT NULL, ky_quy REAL NOT NULL, don_bay REAL NOT NULL, xet_den INTEGER NOT NULL, mo_at INTEGER, dong_at INTEGER, gia_dong REAL, ly_do_dong TEXT, lai_usd REAL, UNIQUE(vao_ma, ra_ma, tin_at));
CREATE INDEX btc_lenh_tt ON btc_lenh(tt, dong_at);
CREATE INDEX btc_lenh_tin ON btc_lenh(tin_at);`, `
CREATE TABLE btc_moi(id INTEGER PRIMARY KEY, vao_ma TEXT NOT NULL, ra_ma TEXT NOT NULL, chieu INTEGER NOT NULL, ly_do TEXT NOT NULL, tin_at INTEGER NOT NULL, vao REAL NOT NULL, sl REAL NOT NULL, tp REAL NOT NULL, cat REAL, het_cho INTEGER NOT NULL, giu REAL NOT NULL, tt TEXT NOT NULL, ky_quy REAL NOT NULL, don_bay REAL NOT NULL, xet_den INTEGER NOT NULL, mo_at INTEGER, dong_at INTEGER, gia_dong REAL, ly_do_dong TEXT, lai_usd REAL, UNIQUE(vao_ma, ra_ma, don_bay, tin_at));
INSERT INTO btc_moi(id, vao_ma, ra_ma, chieu, ly_do, tin_at, vao, sl, tp, cat, het_cho, giu, tt, ky_quy, don_bay, xet_den, mo_at, dong_at, gia_dong, ly_do_dong, lai_usd) SELECT id, vao_ma, ra_ma, chieu, ly_do, tin_at, vao, sl, tp, cat, het_cho, giu, tt, ky_quy, don_bay, xet_den, mo_at, dong_at, gia_dong, ly_do_dong, lai_usd FROM btc_lenh;
DROP TABLE btc_lenh;
ALTER TABLE btc_moi RENAME TO btc_lenh;
CREATE INDEX btc_lenh_tt ON btc_lenh(tt, dong_at);
CREATE INDEX btc_lenh_tin ON btc_lenh(tin_at);`];

export class DB {
  sql: DatabaseSync;
  file: string;
  private cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  private depth = 0;
  constructor(file: string) {
    this.file = file;
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    this.sql = new DatabaseSync(file);
    this.sql.exec('PRAGMA busy_timeout=15000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;');
    this.migrate();
  }
  private migrate(): void {
    if (Number(this.get('PRAGMA user_version')!.user_version) >= MIGRATIONS.length) return this.buoc();
    // Dựng lại một bảng đang được bảng khác trỏ tới thì phải tạm tắt kiểm tra khóa ngoại; kiểm tra lại toàn bộ trước khi ghi.
    this.sql.exec('PRAGMA foreign_keys=OFF'); try { this.buoc(); } finally { this.sql.exec('PRAGMA foreign_keys=ON'); }
  }
  private buoc(): void {
    this.tx(() => {
      const v = Number(this.get('PRAGMA user_version')!.user_version);
      if (v > MIGRATIONS.length) throw new Error(`Cơ sở dữ liệu thuộc phiên bản mới hơn ứng dụng (${v})`);
      for (let i = v; i < MIGRATIONS.length; i++) { this.sql.exec(MIGRATIONS[i]!); this.sql.exec(`PRAGMA user_version=${i + 1}`); }
      if (v && v < MIGRATIONS.length && this.sql.prepare('PRAGMA foreign_key_check').get()) throw new Error('Nâng cấp cơ sở dữ liệu làm lệch liên kết; đã giữ nguyên bản cũ');
    });
  }
  private st(q: string) { let s = this.cache.get(q); if (!s) { s = this.sql.prepare(q); this.cache.set(q, s); } return s; }
  get(q: string, ...p: unknown[]): Row | undefined { return this.st(q).get(...(p as SQLInputValue[])) as Row | undefined; }
  all(q: string, ...p: unknown[]): Row[] { return this.st(q).all(...(p as SQLInputValue[])) as Row[]; }
  run(q: string, ...p: unknown[]): { changes: number; id: number } { const r = this.st(q).run(...(p as SQLInputValue[])); return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }; }
  insert(table: string, o: Row, or = ''): { changes: number; id: number } {
    const k = Object.keys(o);
    return this.run(`INSERT ${or} INTO ${table}(${k.join(',')}) VALUES(${k.map(() => '?').join(',')})`, ...k.map(x => o[x] ?? null));
  }
  update(table: string, id: number, o: Row, key = 'id'): void {
    const k = Object.keys(o); if (k.length) this.run(`UPDATE ${table} SET ${k.map(x => x + '=?').join(',')} WHERE ${key}=?`, ...k.map(x => o[x] ?? null), id);
  }
  /** Giao dịch lồng nhau nhập vào giao dịch ngoài cùng. */
  tx<T>(f: () => T): T {
    if (this.depth > 0) return f();
    this.sql.exec('BEGIN IMMEDIATE'); this.depth++;
    try { const r = f(); this.sql.exec('COMMIT'); return r; }
    catch (e) { this.sql.exec('ROLLBACK'); throw e; }
    finally { this.depth--; }
  }
  setting(k: string): string | null { return this.get('SELECT value FROM settings WHERE key=?', k)?.value ?? null; }
  setSetting(k: string, v: string): void { this.run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v); }
  checkpoint<T>(s: string): T | null { const r = this.get('SELECT value FROM checkpoints WHERE source=?', s); return r ? JSON.parse(r.value) : null; }
  setCheckpoint(s: string, v: unknown, at: number): void { this.run('INSERT INTO checkpoints VALUES(?,?,?) ON CONFLICT(source) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', s, JSON.stringify(v), at); }
  close(): void { this.cache.clear(); this.sql.close(); }
}
