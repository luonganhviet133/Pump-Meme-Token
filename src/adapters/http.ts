import { DB, type Row } from '../db.ts';
import { clock, errText, log, noteServerDate, sleep } from '../util.ts';

export type State = 'ok' | 'rong' | 'loi' | 'cho' | 'khong_ho_tro' | 'tat' | 'mot_phan';
export class HttpError extends Error { status: number; retryAfterMs: number | null; constructor(status: number, msg: string, retry: number | null = null) { super(msg); this.status = status; this.retryAfterMs = retry; } }

export function retryAfter(h: string | null, now = clock()): number | null {
  if (!h) return null;
  if (/^\d+(\.\d+)?$/.test(h.trim())) return Number(h) * 1000;
  const t = Date.parse(h); return Number.isNaN(t) ? null : Math.max(0, t - now);
}

/** Giãn cách tối thiểu giữa hai yêu cầu tới cùng một dịch vụ, và nghỉ chung khi dịch vụ trả 429. */
export class Limiter {
  gap: number; private next = 0;
  constructor(gapMs: number) { this.gap = gapMs; }
  async wait(signal?: AbortSignal): Promise<void> { const now = Date.now(), at = Math.max(now, this.next); this.next = at + this.gap; if (at > now) await sleep(at - now, signal); }
  pause(ms: number): void { this.next = Math.max(this.next, Date.now() + ms); }
}

export async function fetchJson(url: string, o: { method?: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number; limiter?: Limiter; signal?: AbortSignal; tries?: number } = {}): Promise<any> {
  for (let i = 0; ; i++) {
    await o.limiter?.wait(o.signal);
    if (o.signal?.aborted) throw new Error('Đã dừng');
    try {
      const sent = Date.now(), r = await fetch(url, { method: o.method ?? 'GET', headers: { accept: 'application/json', 'user-agent': 'meme-radar-local/1.0', ...(o.body !== undefined && { 'content-type': 'application/json' }), ...o.headers }, body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? 15000), ...(o.signal ? [o.signal] : [])]) });
      noteServerDate(r.headers.get('date'), sent, Date.now());
      if (r.status === 429) { const ms = retryAfter(r.headers.get('retry-after')) ?? Math.min(120000, 5000 * 2 ** i); o.limiter?.pause(ms); await r.body?.cancel(); throw new HttpError(429, `HTTP 429, chờ ${Math.ceil(ms / 1000)} giây`, ms); }
      if (!r.ok) { const t = (await r.text()).slice(0, 160); throw new HttpError(r.status, `HTTP ${r.status}${[401, 403].includes(r.status) ? ' (khóa hết hạn hoặc không có quyền)' : ''} ${t}`); }
      return await r.json();
    } catch (e) {
      const last = i + 1 >= (o.tries ?? 2) || o.signal?.aborted, hard = e instanceof HttpError && e.status < 500 && e.status !== 429;
      if (last || hard) throw e;
      await sleep(e instanceof HttpError && e.retryAfterMs ? Math.min(e.retryAfterMs, 60000) : 1000 * 2 ** i, o.signal);
    }
  }
}

/** Ghi tình trạng nguồn, phân biệt rỗng, lỗi, không hỗ trợ; tự mở và đóng khoảng dữ liệu thiếu. */
export class Monitor {
  db: DB; constructor(db: DB) { this.db = db; }
  set(source: string, state: State, u: Row = {}): void {
    this.db.insert('source_status', { source, state }, 'OR IGNORE');
    const k = { state, ...u }; this.db.run(`UPDATE source_status SET ${Object.keys(k).map(x => x + '=?').join(',')} WHERE source=?`, ...Object.values(k).map(v => v ?? null), source);
  }
  ok(source: string, count: number, o: { note?: string; lagMs?: number | null; expectMs?: number; partial?: boolean } = {}): void {
    const now = clock(), old = this.db.get('SELECT * FROM source_status WHERE source=?', source);
    if (old?.last_ok_at && o.expectMs && now - old.last_ok_at > 3 * o.expectMs) this.gap(source, old.last_ok_at, now, old.last_error ? `Nguồn lỗi: ${old.last_error}` : 'Ứng dụng không chạy hoặc mất kết nối');
    this.set(source, o.partial ? 'mot_phan' : count === 0 ? 'rong' : 'ok', { last_try_at: now, last_ok_at: now, last_count: count, last_error: null, failures: 0, retry_at: null, lag_ms: o.lagMs ?? null, note: o.note ?? (count === 0 ? 'Nguồn trả lời đúng nhưng không có kết quả' : null) });
  }
  fail(source: string, e: unknown): number {
    const now = clock(), n = (this.db.get('SELECT failures f FROM source_status WHERE source=?', source)?.f ?? 0) + 1, is429 = e instanceof HttpError && e.status === 429;
    const wait = is429 && e.retryAfterMs ? e.retryAfterMs : Math.min(600000, 10000 * 2 ** Math.min(n, 6));
    this.set(source, is429 ? 'cho' : 'loi', { last_try_at: now, last_error: errText(e), failures: n, retry_at: now + wait });
    if (n === 1 || n % 10 === 0) log(source, errText(e));
    return wait;
  }
  gap(source: string, from: number, to: number, reason: string, filled: string | null = null): number { return this.db.insert('source_gaps', { source, from_at: from, to_at: to, reason, filled }).id; }
}
