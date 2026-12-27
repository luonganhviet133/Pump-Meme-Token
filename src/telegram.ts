import { DB, type Row } from './db.ts';
import { loadConfig, saveConfig, type Config } from './config.ts';
import { lastClosedDay } from './history.ts';
import { MIN, clock, errText, fmtTime, fmtUsd, fmtX, html, log, sleep } from './util.ts';
import { hashOf } from './config.ts';

const GROUPS: Record<string, keyof Config['canh_bao']> = { call: 'call_moi', moc: 'moc_x', sut: 'sut_giam', thanhkhoan: 'mat_thanh_khoan', dev: 'vi_dev', cavoi: 'ca_voi', phi: 'phi', tokenmoi: 'token_moi', chuyendex: 'chuyen_dex', quyao: 'quy_ao' };

/** Gửi hàng đợi và nhận lệnh từ đúng chat ID được phép. */
export class Telegram {
  db: DB; token: string; chat: string; base: string; getCfg: () => Config; configFile?: string; timeoutMs: number;
  private sent: number[] = []; private pauseUntil = 0;
  constructor(db: DB, getCfg: () => Config, o: { token?: string; chat?: string; base?: string; configFile?: string; timeoutMs?: number } = {}) {
    this.db = db; this.getCfg = getCfg; this.token = o.token ?? process.env.TELEGRAM_BOT_TOKEN ?? ''; this.chat = String(o.chat ?? process.env.TELEGRAM_CHAT_ID ?? ''); this.base = o.base ?? 'https://api.telegram.org'; this.configFile = o.configFile; this.timeoutMs = o.timeoutMs ?? 15000;
  }
  get on(): boolean { return !!(this.token && this.chat); }
  /** Tin đang gửi dở khi ứng dụng tắt có thể đã tới nơi: giữ ở "không xác định", không tự gửi lại. */
  recover(): number { return this.db.run("UPDATE outbox SET status='unknown', last_error='Ứng dụng dừng khi đang gửi; có thể đã tới nơi' WHERE status='sending'").changes; }

  private async call(method: string, body: Row, timeout = this.timeoutMs, signal?: AbortSignal): Promise<{ status: number; j: Row }> {
    const r = await fetch(`${this.base}/bot${this.token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]) });
    return { status: r.status, j: (await r.json()) as Row };
  }

  /** Gửi tối đa một tin; trả về false khi không còn gì tới hạn. */
  async sendNext(now = clock()): Promise<boolean> {
    if (!this.on || now < this.pauseUntil) return false;
    this.sent = this.sent.filter(t => now - t < MIN); if (this.sent.length >= this.getCfg().canh_bao.toi_da_moi_phut) return false;
    const m = this.db.get("SELECT * FROM outbox WHERE status='pending' AND next_at<=? ORDER BY id LIMIT 1", now); if (!m) return false;
    const c = m.call_id ? this.db.get('SELECT tg_message_id, tg_chat FROM calls WHERE id=?', m.call_id) : undefined, tz = this.getCfg().hien_thi.mui_gio;
    this.db.run("UPDATE outbox SET status='sending', attempts=attempts+1 WHERE id=?", m.id); this.sent.push(now);
    const fail = (status: string, err: string, wait = 0) => this.db.run('UPDATE outbox SET status=?, last_error=?, next_at=? WHERE id=?', status, err, now + wait, m.id);
    try {
      const { status, j } = await this.call('sendMessage', { chat_id: this.chat, text: `${m.body}\nGửi lúc ${fmtTime(now, tz)}`, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...(c?.tg_message_id && c.tg_chat === this.chat && { reply_parameters: { message_id: c.tg_message_id, allow_sending_without_reply: true } }) });
      if (j.ok) this.db.tx(() => {
        this.db.run("UPDATE outbox SET status='sent', sent_at=?, message_id=?, last_error=NULL WHERE id=?", now, j.result.message_id, m.id);
        if (m.grp === 'call_moi' && m.call_id) this.db.update('calls', m.call_id, { tg_sent_at: now, tg_message_id: j.result.message_id, tg_chat: this.chat });
      });
      else if (status === 429) { const w = (j.parameters?.retry_after ?? 30) * 1000; this.pauseUntil = now + w; fail('pending', `Telegram yêu cầu chờ ${w / 1000} giây`, w); }
      else if (status >= 500) fail(m.attempts >= 4 ? 'error' : 'pending', `HTTP ${status}`, 30000 * 2 ** m.attempts);
      else fail('error', errText(`HTTP ${status}: ${j.description ?? ''}`));
    } catch (e) {
      // Lỗi phân giải tên hoặc từ chối kết nối xảy ra trước khi gửi; mọi lỗi khác có thể đã tới máy chủ.
      const code = (e as { cause?: { code?: string } }).cause?.code ?? '', before = ['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(code);
      if (before) fail(m.attempts >= 9 ? 'error' : 'pending', `Chưa kết nối được Telegram (${code})`, 30000 * 2 ** Math.min(m.attempts, 5)); else fail('unknown', `Có thể đã gửi: ${errText(e)}`);
    }
    return true;
  }

  reply(text: string): string {
    const [cmd, ...args] = text.trim().split(/\s+/), c = cmd!.toLowerCase().replace(/@.*$/, ''), db = this.db, cfg = this.getCfg(), tz = cfg.hien_thi.mui_gio;
    const setCfg = (f: (c: Config) => void) => { const n = loadConfig(this.configFile); f(n); saveConfig(n, this.configFile); };
    switch (c) {
      case '/trangthai': return '<b>Nguồn dữ liệu</b>\n' + (db.all('SELECT * FROM source_status ORDER BY source').map(s => `${html(s.source)}: ${({ ok: 'đang chạy', rong: 'không có kết quả', loi: 'lỗi', cho: 'chờ hạn mức', khong_ho_tro: 'không hỗ trợ', tat: 'tắt', mot_phan: 'độ phủ một phần' } as Row)[s.state] ?? html(s.state)}, ${s.last_ok_at ? fmtTime(s.last_ok_at, tz) : 'chưa có'}`).join('\n') || 'Chưa có nguồn nào chạy');
      case '/xephang': {
        const day = lastClosedDay(clock()), rows = db.all('SELECT s.momentum m, t.symbol, t.chain FROM scores s JOIN tokens t ON t.id=s.token_id WHERE s.day=? AND s.config_hash=? AND s.momentum IS NOT NULL ORDER BY s.momentum DESC LIMIT 10', day, hashOf(cfg.xep_hang));
        return `<b>Động lượng ngày ${new Date(day).toISOString().slice(0, 10)} UTC</b>\n` + (rows.map((r, i) => `${i + 1}. ${html(r.symbol)} (${r.chain}): ${r.m.toFixed(1)}`).join('\n') || 'Chưa có token đủ 8 nến ngày');
      }
      case '/theodoi': { const rows = db.all("SELECT t.symbol, t.chain, s.x_price, s.x_mcap, s.peak_x_price, s.price_usd FROM watchlist w JOIN tokens t ON t.id=w.token_id LEFT JOIN calls c ON c.id=(SELECT id FROM calls WHERE token_id=t.id AND kind<>'simulated' ORDER BY called_at DESC LIMIT 1) LEFT JOIN call_state s ON s.call_id=c.id ORDER BY w.added_at DESC LIMIT 30"); return '<b>Đang theo dõi</b>\n' + (rows.map(r => `${html(r.symbol)} (${r.chain}): giá ${fmtUsd(r.price_usd)}, x giá ${fmtX(r.x_price)}, x vốn hóa ${fmtX(r.x_mcap)}, đỉnh ${fmtX(r.peak_x_price)}`).join('\n') || 'Danh sách trống. Thêm token bằng nút Theo dõi trên web.'); }
      case '/bat': case '/tat': { const g = GROUPS[args[0]?.toLowerCase() ?? '']; if (!g) return `Chọn một nhóm: ${Object.keys(GROUPS).join(', ')}`; setCfg(n => { (n.canh_bao as Row)[g] = c === '/bat'; }); return `Đã ${c === '/bat' ? 'bật' : 'tắt'} nhóm ${args[0]!.toLowerCase()}`; }
      case '/ittin': { const v = !cfg.canh_bao.che_do_it_tin; setCfg(n => { n.canh_bao.che_do_it_tin = v; }); return v ? 'Đã bật chế độ ít tin: x10 trở lên, sụt mạnh, mất thanh khoản, ví dev' : 'Đã tắt chế độ ít tin'; }
      default: return `/trangthai\n/xephang\n/theodoi\n/bat nhóm\n/tat nhóm\n/ittin\n\nNhóm: ${Object.keys(GROUPS).map(k => `${k} (${cfg.canh_bao[GROUPS[k]!] ? 'bật' : 'tắt'})`).join(', ')}`;
    }
  }

  async poll(signal: AbortSignal, wait = 25): Promise<number> {
    const off = this.db.checkpoint<number>('telegram') ?? 0, { status, j } = await this.call('getUpdates', { offset: off, timeout: wait, allowed_updates: ['message'] }, (wait + 10) * 1000, signal); let n = 0;
    if (!j.ok) throw new Error(`Telegram HTTP ${status}: ${j.description ?? ''}`);
    for (const u of j.result as Row[]) {
      this.db.setCheckpoint('telegram', u.update_id + 1, clock()); const m = u.message;
      // Người lạ nhắn vào bot không nhận được phản hồi nào.
      if (!m?.text || String(m.chat.id) !== this.chat) continue; n++;
      let text: string; try { text = this.reply(m.text); } catch (e) { text = `Không thực hiện được: ${html(errText(e))}`; }
      await this.call('sendMessage', { chat_id: this.chat, text: text.slice(0, 4000), parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    }
    return n;
  }
  async run(signal: AbortSignal, onState: (e: unknown | null) => void): Promise<void> {
    this.recover();
    const send = async () => { while (!signal.aborted) { let more = false; try { more = await this.sendNext(); } catch (e) { log('telegram', errText(e)); } await sleep(more ? 1100 : 2000, signal); } };
    const recv = async () => { while (!signal.aborted) { try { await this.poll(signal); onState(null); } catch (e) { if (signal.aborted) return; onState(e); await sleep(15000, signal); } } };
    await Promise.all([send(), recv()]);
  }
}
