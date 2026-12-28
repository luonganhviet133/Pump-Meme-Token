import { AI_MAC_DINH, hoiAi } from './tac-tu.ts';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DB, Row } from './db.ts';
import { loadConfig, saveConfig, type Config } from './config.ts';
import { TEN_SMC } from './dau-loai.ts';
import { backup } from './backup.ts';
import { fetchJson } from './adapters/http.ts';
import { ENV_FILE, ROOT, errText } from './util.ts';

type Patch = Record<string, number | boolean>;
/** Bộ cấu hình có sẵn. Chỉ đổi các khóa nêu ở đây; mọi khóa khác giữ nguyên lựa chọn của người dùng. */
export const BO: { ma: string; ten: string; mo: string; goi_y?: boolean; doi: Patch }[] = [
  { ma: 'can_bang', ten: 'Cân bằng', mo: 'Bỏ pool mỏng và token quá tập trung, vẫn giữ token báo sớm.', goi_y: true, doi: nguong(12000, 15000, 150, 35, false) },
  { ma: 'it_tin', ten: 'Ít tin', mo: 'Chỉ báo token có pool sâu và nhiều holder. Telegram chỉ gửi tin quan trọng.', doi: nguong(20000, 25000, 300, 30, true) },
  { ma: 'san_som', ten: 'Báo sớm', mo: 'Ngưỡng thấp, nhiều call và nhiều nhiễu hơn.', doi: nguong(8000, 10000, 50, 50, false) },
];
function nguong(liq: number, mc: number, holder: number, top10: number, it: boolean): Patch {
  return { 'phat_hien.thanh_khoan_toi_thieu.solana': liq, 'phat_hien.thanh_khoan_toi_thieu.bsc': liq, 'phat_hien.thanh_khoan_toi_thieu.base': liq, 'phat_hien.von_hoa_toi_thieu': mc, 'phat_hien.holder_toi_thieu': holder, 'phat_hien.top10_toi_da_phan_tram': top10, 'canh_bao.che_do_it_tin': it };
}
const get = (o: Row, p: string): any => p.split('.').reduce<any>((x, k) => x?.[k], o);
export function patched(cfg: Config, doi: Patch): Config {
  const out = structuredClone(cfg) as Row;
  for (const [p, v] of Object.entries(doi)) { const ks = p.split('.'), last = ks.pop()!; get(out, ks.join('.'))[last] = v; }
  return out as Config;
}
const khop = (cfg: Config, doi: Patch) => Object.entries(doi).every(([p, v]) => get(cfg, p) === v);

/** Mỗi bộ kèm thay đổi so với hiện tại và số call đã có sẽ còn được báo, để chọn dựa trên dữ liệu thật của máy này. */
export function boCauHinh(db: DB, cfg: Config): Row[] {
  const calls = db.all("SELECT c.liq_usd, c.mcap_usd, c.holders, c.features, t.chain FROM calls c JOIN tokens t ON t.id=c.token_id WHERE c.kind='live' ORDER BY c.id DESC LIMIT 2000").map(c => ({ ...c, top10: JSON.parse(c.features).top10 }) as Row);
  return BO.map(({ doi, ...b }) => {
    const p = patched(cfg, doi).phat_hien;
    const qua = calls.filter(c => Number(c.liq_usd) >= get(p.thanh_khoan_toi_thieu, c.chain) && Number(c.mcap_usd) >= p.von_hoa_toi_thieu && c.holders != null && c.holders >= p.holder_toi_thieu && (c.top10 == null || Number(c.top10) <= p.top10_toi_da_phan_tram)).length;
    return { ...b, dang_dung: khop(cfg, doi), qua, tong: calls.length, doi: Object.entries(doi).map(([k, v]) => ({ k, cu: get(cfg, k), moi: v })).filter(x => x.cu !== x.moi) };
  });
}

// --- Tệp .env ---
export const HOP_LE: Record<string, RegExp> = { TELEGRAM_BOT_TOKEN: /^\d{5,}:[\w-]{30,}$/, TELEGRAM_CHAT_ID: /^-?\d{3,}$/, SOLANA_RPC_URL: /^https:\/\/[^\s"'#\\]+$/, SOLANA_WS_URL: /^wss:\/\/[^\s"'#\\]+$/, AI_API_KEY: /^[\w.\-]{16,}$/, AI_BASE_URL: /^https:\/\/[^\s"'#\\?]+$/, AI_MODEL: /^[\w.:\/\-]{2,80}$/, ONLINE_URL: /^https:\/\/[\w.\-]+$/, ONLINE_KEY: /^[\w\-]{32,}$/, ONLINE_MAT_KHAU: /^[\w\-]{12,}$/ };
/** Sửa đúng các dòng cần đổi, giữ nguyên chú thích và khóa khác. Chuỗi rỗng là xóa giá trị. */
export function luuEnv(v: Record<string, string>, file = ENV_FILE): void {
  for (const [k, x] of Object.entries(v)) if (!(k in HOP_LE) || (x && !HOP_LE[k]!.test(x))) throw new Error(`${k}: giá trị không đúng dạng`);
  const mau = path.join(ROOT, '.env.example'); let s = existsSync(file) ? readFileSync(file, 'utf8') : existsSync(mau) ? readFileSync(mau, 'utf8') : '';
  for (const [k, x] of Object.entries(v)) {
    const lines = s.split(/\r?\n/), i = lines.findIndex(l => new RegExp(`^\\s*(?:export\\s+)?${k}\\s*=`).test(l));
    if (i >= 0) lines[i] = `${k}=${x}`; else lines.push(`${k}=${x}`); s = lines.join('\n');
  }
  writeFileSync(file + '.tmp', s.endsWith('\n') ? s : s + '\n', { encoding: 'utf8', mode: 0o600 }); renameSync(file + '.tmp', file);
  for (const [k, x] of Object.entries(v)) if (x) process.env[k] = x; else delete process.env[k];
}
const giau = (e: unknown, ...bi: string[]) => bi.filter(Boolean).reduce((s, b) => s.replaceAll(b, '[ẩn]'), errText(e));

// --- Telegram ---
async function tg(base: string, token: string, method: string, body: Row): Promise<any> {
  let j: Row; try { j = (await (await fetch(`${base}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) })).json()) as Row; } catch (e) { throw new Error(`Không kết nối được Telegram: ${giau(e, token)}`); }
  if (j.ok) return j.result;
  if (j.error_code === 401 || j.error_code === 404) throw new Error('Telegram không nhận token này. Chép lại token từ @BotFather.');
  if (j.error_code === 409) throw new Error('Bot này đang được chương trình khác dùng. Dừng chương trình đó hoặc tạo bot mới.');
  throw new Error(`Telegram báo: ${giau(j.description, token)}`);
}
export async function telegram(b: Row, base = 'https://api.telegram.org'): Promise<Row> {
  const token = String(b.token ?? '').trim(), chat = String(b.chat ?? '').trim();
  if (!HOP_LE.TELEGRAM_BOT_TOKEN!.test(token)) throw new Error('Token không đúng dạng. Token có dạng 123456789:AA...');
  const bot = (await tg(base, token, 'getMe', {})).username as string;
  if (!chat) {
    const seen = new Map<string, Row>();
    for (const u of (await tg(base, token, 'getUpdates', { timeout: 0, allowed_updates: ['message'] })) as Row[]) { const c = u.message?.chat; if (c?.type === 'private') seen.set(String(c.id), { id: String(c.id), ten: [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Không tên', user: c.username ?? null }); }
    return { ok: true, bot, nguoi: [...seen.values()] };
  }
  if (!HOP_LE.TELEGRAM_CHAT_ID!.test(chat)) throw new Error('Chat ID phải là số');
  await tg(base, token, 'sendMessage', { chat_id: chat, text: 'Meme Radar đã kết nối. Gửi /trangthai để xem tình trạng nguồn.' });
  luuEnv({ TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat }); return { ok: true, bot, xong: true };
}

// --- RPC Solana ---
const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const thuWs = (url: string) => new Promise<void>((ok, no) => {
  const ws = new WebSocket(url), t = setTimeout(() => xong(new Error('quá thời gian chờ')), 12000);
  const xong = (e?: Error) => { clearTimeout(t); try { ws.close(); } catch { /* đã đóng */ } if (e) no(e); else ok(); };
  ws.onopen = () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'slotSubscribe' })); ws.onmessage = m => { const j = JSON.parse(String(m.data)); if (j.id === 1) xong(j.error ? new Error(j.error.message) : undefined); }; ws.onerror = () => xong(new Error('không mở được kết nối'));
});
export async function rpc(b: Row, ws: (u: string) => Promise<void> = thuWs, call: (u: string) => Promise<any> = u => fetchJson(u, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'getGenesisHash' }, tries: 1 })): Promise<Row> {
  const url = String(b.url ?? '').trim(), wsUrl = String(b.ws ?? '').trim() || url.replace(/^https/, 'wss');
  if (!HOP_LE.SOLANA_RPC_URL!.test(url)) throw new Error('Địa chỉ RPC phải bắt đầu bằng https://');
  if (!HOP_LE.SOLANA_WS_URL!.test(wsUrl)) throw new Error('Địa chỉ WebSocket phải bắt đầu bằng wss://');
  let j: Row; try { j = await call(url); } catch (e) { throw new Error(`RPC không trả lời đúng: ${giau(e, url, wsUrl)}`); }
  if (j.result !== MAINNET) throw new Error(j.error ? `RPC báo lỗi: ${giau(j.error.message, url)}` : 'RPC này không phải mạng Solana mainnet');
  try { await ws(wsUrl); } catch (e) { throw new Error(`RPC chạy được nhưng WebSocket thì không (${giau(e, url, wsUrl)}). Điền thêm địa chỉ WSS của nhà cung cấp.`); }
  luuEnv({ SOLANA_RPC_URL: url, SOLANA_WS_URL: wsUrl });
  const cfg = loadConfig(); if (cfg.vi.so_pool_nghe_truc_tiep < 25) saveConfig(patched(cfg, { 'vi.so_pool_nghe_truc_tiep': 25 }));
  return { ok: true, xong: true };
}

// --- Windows ---
export type Chay = (file: string, args: string[], env?: Record<string, string>, ms?: number) => Promise<string>;
const chayThat: Chay = (file, args, env = {}, ms = 30000) => new Promise((ok, no) => execFile(file, args, { env: { ...process.env, ...env }, timeout: ms, windowsHide: true }, (e, out, err) => (e ? no(new Error((err || e.message).trim().split('\n')[0])) : ok(out))));
const ps = (chay: Chay, script: string, env = {}, ms?: number) => chay('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `$ErrorActionPreference='Stop'; ${script}`], env, ms);
export const LOI_TAT = 'Meme Radar.lnk';
export const thuMucStartup = () => path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
/** Giây chờ trước khi máy ngủ lúc cắm điện; 0 là không ngủ, null là không đọc được. */
export async function giayNgu(chay: Chay = chayThat): Promise<number | null> {
  if (process.platform !== 'win32') return null;
  try { const h = (await chay('powercfg.exe', ['/q', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE'], {}, 5000)).match(/0x[0-9a-f]{8}/gi); return h && h.length >= 2 ? parseInt(h.at(-2)!, 16) : null; } catch { return null; }
}
// Chạy với quyền quản trị: Windows hiện hộp xác nhận, người dùng bấm Yes thì mới tiếp tục.
const DONG_BO = "Set-Service w32time -StartupType Automatic; Start-Service w32time; w32tm /config /manualpeerlist:'time.windows.com,0x9' /syncfromflags:manual /update; Start-Sleep 2; w32tm /resync /force; exit $LASTEXITCODE";

/** Biểu tượng ngoài màn hình; bấm đúp là mở ứng dụng và bảng điều khiển. */
export async function taoLoiTat(chay: Chay = chayThat): Promise<void> {
  if (process.platform !== 'win32') throw new Error('Việc này chỉ làm được trên Windows');
  await ps(chay, "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'Meme Radar.lnk')); $s.TargetPath=$env:MR_CMD; $s.WorkingDirectory=$env:MR_DIR; $s.WindowStyle=7; $s.IconLocation=\"$env:SystemRoot\\System32\\shell32.dll,13\"; $s.Save()", { MR_CMD: path.join(ROOT, 'khoi-dong.cmd'), MR_DIR: ROOT });
}
export type Viec = { chay?: Chay; startup?: string; nap?: () => boolean; tgBase?: string; hoiAi?: typeof hoiAi };
/** Mỗi việc chỉ chạy khi người dùng bấm nút tương ứng trên trang Quản trị. */
export async function lamViec(db: DB, b: Row, o: Viec = {}): Promise<Row> {
  const chay = o.chay ?? chayThat, dir = o.startup ?? thuMucStartup(), lnk = path.join(dir, LOI_TAT), nap = () => (o.nap?.() ? '' : ' Khởi động lại ứng dụng để áp dụng.');
  const win = () => { if (process.platform !== 'win32') throw new Error('Việc này chỉ làm được trên Windows'); };
  // Chỉ nhớ các khóa mà bộ cấu hình đổi, để quay lại không xóa mất chỉnh sửa khác làm sau đó.
  const luuCu = (cu: Config) => db.setSetting('cau_hinh_truoc', JSON.stringify(Object.fromEntries(Object.keys(BO[0]!.doi).map(k => [k, get(cu, k)]))));
  switch (b.viec) {
    case 'cau_hinh': {
      const m = BO.find(x => x.ma === (b.bo ?? 'can_bang')); if (!m) throw new Error('Không có bộ cấu hình này');
      const cu = loadConfig(); if (!khop(cu, m.doi)) { luuCu(cu); saveConfig(patched(cu, m.doi)); } db.setSetting('bo_cau_hinh', m.ma); return { ok: true, tin: `Đang dùng bộ ${m.ten}` };
    }
    case 'smc_chon': {
      const ma = String(b.bo ?? ''); if (ma !== 'tu_dong' && !TEN_SMC[ma]) throw new Error('Không có bộ SMC này'); db.setSetting('smc_chon', ma === 'tu_dong' ? '' : ma);
      return { ok: true, tin: ma === 'tu_dong' ? 'Hệ thống sẽ tự chọn bộ cho ngăn ngày' : `Ngăn ngày mua theo ${TEN_SMC[ma]}` };
    }
    case 'hoan_tac': {
      const s = db.setting('cau_hinh_truoc'); if (!s) throw new Error('Chưa có cấu hình trước đó để quay lại');
      const cu = loadConfig(), moi = patched(cu, JSON.parse(s)); luuCu(cu); saveConfig(moi); db.setSetting('bo_cau_hinh', ''); return { ok: true, tin: 'Đã quay lại cấu hình trước' };
    }
    case 'sao_luu': {
      const cfg = loadConfig(); if (!cfg.sao_luu.tu_dong) saveConfig(patched(cfg, { 'sao_luu.tu_dong': true }));
      await backup(db, 'live', undefined, true); return { ok: true, tin: 'Đã sao lưu và bật sao lưu tự động' };
    }
    case 'tu_chay': {
      win(); if (!existsSync(dir)) throw new Error('Không tìm thấy thư mục Startup của Windows');
      await ps(chay, '$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:MR_LNK); $s.TargetPath=$env:MR_CMD; $s.WorkingDirectory=$env:MR_DIR; $s.WindowStyle=7; $s.Save()', { MR_LNK: lnk, MR_CMD: path.join(ROOT, 'khoi-dong.cmd'), MR_DIR: ROOT });
      if (!existsSync(lnk)) throw new Error('Windows không tạo được lối tắt'); return { ok: true, tin: 'Ứng dụng sẽ tự chạy khi đăng nhập Windows' };
    }
    case 'tat_tu_chay': rmSync(lnk, { force: true }); return { ok: true, tin: 'Đã tắt tự chạy' };
    case 'khong_ngu': {
      win(); const cu = await giayNgu(chay); if (cu) db.setSetting('ngu_truoc', String(cu)); await chay('powercfg.exe', ['/change', 'standby-timeout-ac', '0']);
      if (await giayNgu(chay) !== 0) throw new Error('Windows không cho đổi chế độ ngủ'); return { ok: true, tin: 'Máy sẽ không ngủ khi cắm điện' };
    }
    case 'tra_ngu': { win(); const cu = Number(db.setting('ngu_truoc') ?? 0); if (!cu) throw new Error('Không có cài đặt ngủ trước đó'); await chay('powercfg.exe', ['/change', 'standby-timeout-ac', String(Math.max(1, Math.round(cu / 60)))]); db.setSetting('ngu_truoc', '0'); return { ok: true, tin: 'Đã trả lại chế độ ngủ trước đó' }; }
    case 'dong_ho': {
      win(); const ma = Buffer.from(DONG_BO, 'utf16le').toString('base64');
      try { await ps(chay, `$p=Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-EncodedCommand','${ma}'; if($p.ExitCode -ne 0){throw "Windows không đồng bộ được giờ, mã $($p.ExitCode)"}`, {}, 90000); }
      catch (e) { throw new Error(`Chưa đồng bộ được giờ. Bấm lại và chọn Yes ở hộp xác nhận của Windows. ${errText(e).slice(0, 160)}`); }
      db.setSetting('dong_ho_moi', '1'); return { ok: true, tin: 'Đã đồng bộ giờ Windows.' + nap() };
    }
    case 'telegram': { const r = await telegram(b, o.tgBase); return r.xong ? { ...r, tin: `Đã gửi tin thử tới Telegram.${nap()}` } : r; }
    case 'tat_telegram': luuEnv({ TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' }); return { ok: true, tin: 'Đã ngắt Telegram.' + nap() };
    case 'rpc': { const r = await rpc(b); return { ...r, tin: 'RPC chạy tốt và đã được lưu.' + nap() }; }
    case 'ai': {
      const key = String(b.key ?? '').trim(), url = String(b.url ?? '').trim().replace(/\/+$/, '') || AI_MAC_DINH.url, model = String(b.model ?? '').trim() || AI_MAC_DINH.model;
      if (!HOP_LE.AI_API_KEY!.test(key)) throw new Error('Khóa AI không đúng dạng'); if (!HOP_LE.AI_BASE_URL!.test(url)) throw new Error('Địa chỉ phải bắt đầu bằng https://'); if (!HOP_LE.AI_MODEL!.test(model)) throw new Error('Tên mô hình không đúng dạng');
      try { await (o.hoiAi ?? hoiAi)({ key, url, model }, '{"ticker":"THU","thanh_khoan_usd":10000,"von_hoa_usd":20000,"holder":100}'); } catch (e) { throw new Error(giau(e, key)); }
      luuEnv({ AI_API_KEY: key, AI_BASE_URL: url, AI_MODEL: model }); return { ok: true, tin: 'AI trả lời tốt và khóa đã được lưu.' + nap() };
    }
    case 'tat_ai': luuEnv({ AI_API_KEY: '', AI_BASE_URL: '', AI_MODEL: '' }); return { ok: true, tin: 'Đã xóa khóa AI.' + nap() };
    case 'tat_rpc': luuEnv({ SOLANA_RPC_URL: '', SOLANA_WS_URL: '' }); saveConfig(patched(loadConfig(), { 'vi.so_pool_nghe_truc_tiep': 8 })); return { ok: true, tin: 'Đã quay về RPC công khai.' + nap() };
    default: throw new Error('Không có việc này');
  }
}
