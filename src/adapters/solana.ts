import type { Radar } from '../core.ts';
import type { Row } from '../db.ts';
import { D, MIN, b58decode, b58encode, clock, errText, log, sleep, type Num } from '../util.ts';
import { HttpError, Limiter, Monitor, fetchJson } from './http.ts';
import { CLMM, CPMM, NATIVE, PUMP_AMM, cpmmInit, parseLogs, txInstructions } from './decode.ts';
import { WSOL, fetchNewRaydium } from './dex.ts';

export const RPC_DEFAULT = 'https://api.mainnet-beta.solana.com', WS_DEFAULT = 'wss://api.mainnet-beta.solana.com';
/** Lọc theo các tài khoản ít lưu lượng thay vì cả chương trình Pump (hơn 1 MB/giây). */
export const FEEDS = { create: 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM', migrate: '39azUYFWPz3VHgKCf3VChUwbpURdCHRxjWVowf5jUJjg', cpmm: 'DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8' } as const;
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', USD1 = 'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB';
export const QUOTES: Record<string, [string, number]> = { [NATIVE]: ['SOL', 9], [WSOL]: ['SOL', 9], [USDC]: ['USDC', 6], [USDT]: ['USDT', 6], [USD1]: ['USD1', 6] };
const PLAIN = new Set(['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', NATIVE, 'ComputeBudget111111111111111111111111111111', 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo']);

export type TxIn = { sig: string; slot: number | null; logs: string[]; blockTime?: number | null; source: string };

export class Solana {
  radar: Radar; mon: Monitor; signal: AbortSignal; url: string; wsUrl: string; onTokens: (ids: number[]) => void;
  private limiter: Limiter; private lastObs = new Map<number, number>(); private missingSig = new Map<string, number>();
  private ws: WebSocket | null = null; private subs = new Map<number, string>(); private want = new Map<string, string>(); private asked = new Map<number, string>(); private rid = 10; private lastMsg = 0; private seen = new Set<string>();
  constructor(radar: Radar, mon: Monitor, signal: AbortSignal, onTokens: (ids: number[]) => void = () => {}, o: { url?: string; wsUrl?: string; gapMs?: number } = {}) {
    this.radar = radar; this.mon = mon; this.signal = signal; this.onTokens = onTokens;
    this.url = o.url ?? (process.env.SOLANA_RPC_URL || RPC_DEFAULT); this.wsUrl = o.wsUrl ?? (process.env.SOLANA_WS_URL || (process.env.SOLANA_RPC_URL ? process.env.SOLANA_RPC_URL.replace(/^http/, 'ws') : WS_DEFAULT));
    this.limiter = new Limiter(o.gapMs ?? 400);
  }
  async rpc(method: string, params: unknown[]): Promise<any> {
    const j = await fetchJson(this.url, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, limiter: this.limiter, signal: this.signal, tries: 3 });
    if (j.error) throw new HttpError(j.error.code === 429 ? 429 : 502, `RPC ${method}: ${j.error.message ?? j.error.code}`); return j.result;
  }
  getTx(sig: string): Promise<Row | null> { return this.rpc('getTransaction', [sig, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]); }
  private solUsd(at = clock()): Num { const v = this.radar.db.setting('sol_usd'); if (!v) return null; const [p, t] = v.split('@'); return Math.abs(at - Number(t)) < 10 * MIN ? p! : null; }

  /** Đưa một giao dịch Pump/PumpSwap vào cơ sở dữ liệu. Chạy lại cùng giao dịch không tạo thêm bản ghi. */
  ingest(tx: TxIn): { events: number; tokens: number[] } {
    const { radar } = this, { db } = radar, { events, truncated } = parseLogs(tx.logs), touched = new Set<number>(); let n = 0;
    if (!events.length) return { events: 0, tokens: [] };
    const now = clock();
    db.tx(() => {
      for (const e of events) {
        const d = e.data, at = d.timestamp ? d.timestamp * 1000 : tx.blockTime ? tx.blockTime * 1000 : now, ref = `tx:${tx.sig}#${e.pos}`, src = tx.source;
        const ev = (type: string, tokenId: number, o: { poolId?: number | null; wallet?: string; usd?: Num; data?: Row }) => { const r = radar.addEvent({ chain: 'solana', tx: tx.sig, pos: e.pos, type, tokenId, slot: tx.slot, eventAt: at, receivedAt: now, source: src, ...o, data: { ...o.data, program: e.program } }); if (r.fresh) n++; touched.add(tokenId); return r; };
        const tokenOf = (mint: string) => (radar.token('solana', mint)?.id as number | undefined) ?? radar.upsertToken({ chain: 'solana', address: mint, launchpad: 'Pump.fun', source: src, sourceRef: ref, receivedAt: now });
        const quote = (m?: string): [string, number] | null => (m === undefined ? ['SOL', 9] : QUOTES[m] ?? null);
        const usdRate = (q: [string, number] | null): Num => (!q ? null : q[0] === 'SOL' ? this.solUsd(at) : '1');
        if (e.name === 'create') {
          const q = quote(d.quote_mint), id = radar.upsertToken({ chain: 'solana', address: d.mint, symbol: d.symbol, name: d.name, decimals: 6, launchpad: 'Pump.fun', creator: d.creator ?? d.user, createdAt: at, createdRef: ref, stage: 'moi', source: src, sourceRef: ref, receivedAt: now, extra: { supply: d.token_total_supply, quote: q?.[0] ?? d.quote_mint, mayhem: d.is_mayhem_mode || undefined } });
          const poolId = radar.upsertPool({ tokenId: id, address: d.bonding_curve, dex: 'pumpfun', kind: 'bonding', quote: q?.[0] ?? null, createdAt: at, verified: true, evidence: ref, source: src, receivedAt: now });
          ev('create', id, { poolId, wallet: d.user, data: { creator: d.creator } });
        } else if (e.name === 'trade') {
          // Ví dev đang theo dõi có thể giao dịch token khác; không mở rộng danh sách từ đó.
          if (!radar.token('solana', d.mint) && !src.startsWith('backfill')) continue;
          const id = tokenOf(d.mint), q = quote(d.quote_mint), fx = usdRate(q), sol = !q || q[0] === 'SOL';
          const vq = sol ? d.virtual_sol_reserves : d.virtual_quote_reserves, rq = sol ? d.real_sol_reserves : d.real_quote_reserves, qa = sol ? d.sol_amount : d.quote_amount;
          const pool = db.get("SELECT id FROM pools WHERE token_id=? AND kind='bonding' AND reverted=0", id)?.id ?? null;
          this.swap(ev, { id, poolId: pool, buy: d.is_buy, wallet: d.user, q, fx, quoteRaw: q ? qa : null, tokenRaw: d.token_amount, vq: q ? vq : null, vt: d.virtual_token_reserves, realQuote: q ? rq : null, at, now, src, ref, sig: tx.sig });
        } else if (e.name === 'complete') {
          const id = tokenOf(d.mint); radar.upsertToken({ chain: 'solana', address: d.mint, stage: 'sap_chuyen', progress: '100', source: src, sourceRef: ref, receivedAt: now }); ev('complete', id, { wallet: d.user });
        } else if (e.name === 'migrate') {
          const q = quote(d.quote_mint), fx = usdRate(q), id = radar.upsertToken({ chain: 'solana', address: d.mint, launchpad: 'Pump.fun', decimals: 6, stage: 'da_chuyen', progress: '100', migratedAt: at, migratedRef: ref, source: src, sourceRef: ref, receivedAt: now });
          const poolId = radar.upsertPool({ tokenId: id, address: d.pool, dex: 'pumpswap', kind: 'amm', quote: q?.[0] ?? null, createdAt: at, verified: true, evidence: ref, source: src, receivedAt: now, tokenSide: 'base' });
          ev('migrate', id, { poolId, wallet: d.user, usd: fx && q ? D(d.sol_amount).div(10 ** q[1]).times(fx).toFixed() : null, data: { mint_amount: d.mint_amount, quote_amount: d.sol_amount, bonding_curve: d.bonding_curve } });
        } else if (e.name === 'amm_buy' || e.name === 'amm_sell') {
          // Pool có thể đặt SOL ở phía base; chưa biết token nằm phía nào thì không tính giá.
          const p = db.get("SELECT * FROM pools WHERE chain='solana' AND addr_key=?", d.pool); if (!p?.token_side || !['SOL', 'USDC', 'USDT', 'USD1'].includes(p.quote)) continue;
          const q: [string, number] = [p.quote, p.quote === 'SOL' ? 9 : 6], base = p.token_side === 'base', eff = (BigInt(d.pool_quote) + BigInt(d.virtual_quote_reserves ?? 0)).toString();
          const side = base ? { buy: e.name === 'amm_buy', quoteRaw: d.quote_amount, tokenRaw: d.base_amount, vq: eff, vt: d.pool_base, realQuote: d.pool_quote, supply: d.base_supply } : { buy: e.name === 'amm_sell', quoteRaw: d.base_amount, tokenRaw: d.quote_amount, vq: d.pool_base, vt: eff, realQuote: d.pool_base };
          this.swap(ev, { id: p.token_id, poolId: p.id, wallet: d.user, q, fx: usdRate(q), ...side, at, now, src, ref, sig: tx.sig });
        } else if (e.name === 'fee_claim' || e.name === 'amm_fee_claim') {
          // Phí được trả theo ví, không theo token; chỉ gắn vào các token đang theo dõi của ví đó và ghi rõ.
          const q = quote(d.quote_mint), fx = usdRate(q), t = db.get("SELECT t.id FROM tokens t JOIN calls c ON c.token_id=t.id WHERE t.chain='solana' AND t.creator=? AND c.closed_at IS NULL ORDER BY c.called_at DESC LIMIT 1", d.creator);
          if (t) ev('fee_claim', t.id, { wallet: d.creator, usd: fx && q ? D(d.creator_fee).div(10 ** q[1]).times(fx).toFixed() : null, data: { ghi_chu: 'Phí trả theo ví, có thể gồm nhiều token của cùng ví', raw: d.creator_fee } });
        } else if (e.name === 'fee_distribute') { const t = radar.token('solana', d.mint); if (t) ev('fee_distribute', t.id, { wallet: d.admin }); }
      }
      if (truncated) db.insert('source_gaps', { source: 'pumpfun', from_at: now, to_at: now, reason: `Log giao dịch ${tx.sig} bị cắt; có thể thiếu sự kiện` });
    });
    return { events: n, tokens: [...touched] };
  }

  private swap(ev: (type: string, id: number, o: Row) => { id: number; fresh: boolean }, s: { id: number; poolId: number | null; buy: boolean; wallet: string; q: [string, number] | null; fx: Num; quoteRaw: Num; tokenRaw: string; vq: Num; vt: string; realQuote: Num; supply?: string; at: number; now: number; src: string; ref: string; sig: string }): void {
    const { radar } = this, t = radar.db.get('SELECT creator, first_swap_at, decimals, extra, symbol FROM tokens WHERE id=?', s.id)!, dec = t.decimals ?? 6;
    const usd = s.fx && s.q && s.quoteRaw ? D(s.quoteRaw).div(10 ** s.q[1]).times(s.fx).toFixed() : null;
    const price = s.fx && s.q && s.vq && D(s.vt).gt(0) ? D(s.vq).div(10 ** s.q[1]).div(D(s.vt).div(10 ** dec)).times(s.fx).toFixed() : null;
    const back = s.src.startsWith('backfill'), due = price !== null && (back || s.at - (this.lastObs.get(s.id) ?? 0) >= 15000);
    const keep = due || back || t.first_swap_at == null || s.at < t.first_swap_at || s.wallet === t.creator || (usd !== null && D(usd).gte(radar.cfg.vi.ca_voi_usd)); if (!keep) return;
    const r = ev(s.buy ? 'buy' : 'sell', s.id, { poolId: s.poolId, wallet: s.wallet, usd, data: { token_raw: s.tokenRaw, quote_raw: s.quoteRaw, quote: s.q?.[0] ?? null, gia_usd: price } });
    if (!due || !r.fresh) return;
    if (!back) { this.lastObs.set(s.id, s.at); if (this.lastObs.size > 20000) this.lastObs.clear(); }
    const supply = s.supply ?? JSON.parse(t.extra).supply, liq = s.realQuote && s.q ? D(s.realQuote).div(10 ** s.q[1]).times(s.fx!).times(2).toFixed() : null;
    radar.addObservation({ tokenId: s.id, poolId: s.poolId, source: back ? s.src : 'solana', sourceRef: s.ref, eventId: r.id, observedAt: s.at, receivedAt: s.now, price, mcap: null, fdv: supply ? D(price!).times(D(supply).div(10 ** dec)).toFixed() : null, liq, fxRate: s.fx, fxPair: `${s.q![0]}/USD`,
      missing: { mcap_usd: 'Giao dịch trên chuỗi chỉ cho giá và tổng cung; không suy ra cung lưu hành', volume_usd: 'Một giao dịch không cho volume theo khung', ...(!supply && { fdv_usd: 'chưa biết tổng cung' }) } });
  }

  async fetchAndIngest(sig: string, source: string): Promise<{ events: number; tokens: number[] }> {
    const t = await this.getTx(sig); if (!t || t.meta?.err) return { events: 0, tokens: [] };
    return this.ingest({ sig, slot: t.slot, logs: t.meta?.logMessages ?? [], blockTime: t.blockTime, source });
  }

  /** Lấy các chữ ký mới hơn checkpoint, cũ trước mới sau. */
  private async since(account: string, until: string | undefined, max: number): Promise<{ list: Row[]; complete: boolean; oldest: Row | null }> {
    const out: Row[] = []; let before: string | undefined, complete = false, last: Row | null = null;
    while (out.length < max) { const r: Row[] = await this.rpc('getSignaturesForAddress', [account, { limit: 1000, ...(until && { until }), ...(before && { before }), commitment: 'confirmed' }]); last = r.at(-1) ?? last; out.push(...r.filter(x => !x.err)); if (r.length < 1000) { complete = true; break; } before = r.at(-1)!.signature; }
    const list = out.slice(0, max); return { list: list.reverse(), complete: complete && out.length <= max, oldest: last };
  }

  /** Bù sự kiện bị lỡ từ checkpoint. Vượt trần thì ghi rõ khoảng còn thiếu. */
  async catchUp(feed: 'create' | 'migrate', cap = 300): Promise<number> {
    const src = `pumpfun:${feed}`, db = this.radar.db, cp = db.checkpoint<{ sig: string; at: number }>(src), started = clock(), r = await this.since(FEEDS[feed], cp?.sig, cp ? cap : 3); let n = 0; const ids: number[] = [];
    for (const x of r.list) { if (this.signal.aborted) return n; if (db.get("SELECT 1 FROM chain_events WHERE chain='solana' AND tx=? LIMIT 1", x.signature)) continue; const g = await this.fetchAndIngest(x.signature, 'pumpfun'); n += g.events; ids.push(...g.tokens); }
    if (cp && started - cp.at > 60000) this.mon.gap(src, cp.at, started, r.complete ? 'Ứng dụng không chạy hoặc mất kết nối' : `Khoảng ngắt dài hơn trần bù ${cap} giao dịch`, r.complete ? `Đã bù ${r.list.length} giao dịch từ RPC` : `Chỉ bù ${r.list.length} giao dịch mới nhất; phần trước ${new Date((r.list[0]?.blockTime ?? 0) * 1000).toISOString()} còn thiếu`);
    const last = r.list.at(-1); if (last && !(db.checkpoint<Row>(src)?.at > (last.blockTime ?? 0) * 1000)) db.setCheckpoint(src, { sig: last.signature, slot: last.slot, at: (last.blockTime ?? 0) * 1000 }, clock());
    if (ids.length) this.onTokens(ids); return n;
  }

  /** Danh sách tài khoản cần nghe thêm: pool tham chiếu và ví dev của các call đang mở, mới nhất trước. */
  private targets(): Map<string, string> {
    const m = new Map<string, string>([[FEEDS.create, 'create'], [FEEDS.migrate, 'migrate']]), n = this.radar.cfg.vi.so_pool_nghe_truc_tiep;
    for (const r of this.radar.db.all("SELECT p.address pool, t.creator FROM calls c JOIN tokens t ON t.id=c.token_id JOIN pools p ON p.id=t.ref_pool_id WHERE c.closed_at IS NULL AND c.kind='live' AND t.chain='solana' AND (p.dex='pumpfun' OR p.dex='pumpswap' AND p.token_side IS NOT NULL) ORDER BY c.called_at DESC LIMIT ?", n)) { m.set(r.pool, 'pool'); if (r.creator) m.set(r.creator, 'dev'); }
    return m;
  }
  /** Đọc tài khoản pool PumpSwap để biết token nằm phía base hay quote trước khi nghe giao dịch. */
  async resolveSides(): Promise<void> {
    const db = this.radar.db, ps = db.all("SELECT p.id, p.address, t.address token FROM pools p JOIN tokens t ON t.ref_pool_id=p.id JOIN calls c ON c.token_id=t.id WHERE p.dex='pumpswap' AND p.token_side IS NULL AND c.closed_at IS NULL GROUP BY p.id LIMIT 100"); if (!ps.length) return;
    const acc = (await this.rpc('getMultipleAccounts', [ps.map(p => p.address), { encoding: 'base64', dataSlice: { offset: 43, length: 64 } }])).value as (Row | null)[];
    ps.forEach((p, i) => { const a = acc[i]; if (a?.owner !== PUMP_AMM) return; const b = Buffer.from(a.data[0], 'base64'), side = b58encode(b.subarray(0, 32)) === p.token ? 'base' : b58encode(b.subarray(32, 64)) === p.token ? 'quote' : null, other = side && QUOTES[b58encode(side === 'base' ? b.subarray(32, 64) : b.subarray(0, 32))]?.[0]; if (side) db.run('UPDATE pools SET token_side=?, quote=coalesce(?,quote), verified=1, evidence=coalesce(evidence,?) WHERE id=?', side, other ?? null, `tai-khoan:${PUMP_AMM}`, p.id); });
  }
  syncSubs(): void {
    const ws = this.ws; if (!ws || ws.readyState !== WebSocket.OPEN) return; const want = this.targets();
    for (const [a, k] of want) if (!this.want.has(a)) { const id = this.rid++; this.asked.set(id, a); this.want.set(a, k); ws.send(JSON.stringify({ jsonrpc: '2.0', id, method: 'logsSubscribe', params: [{ mentions: [a] }, { commitment: 'confirmed' }] })); }
    for (const [sid, a] of this.subs) if (!want.has(a)) { ws.send(JSON.stringify({ jsonrpc: '2.0', id: this.rid++, method: 'logsUnsubscribe', params: [sid] })); this.subs.delete(sid); this.want.delete(a); }
  }

  async listen(): Promise<void> {
    let fails = 0;
    while (!this.signal.aborted) {
      const began = Date.now();
      try { await this.connect(); } catch (e) { if (!this.signal.aborted) for (const f of ['create', 'migrate']) this.mon.fail(`pumpfun:${f}`, e); }
      if (this.signal.aborted) return;
      fails = Date.now() - began > 60000 ? 0 : fails + 1; await sleep(Math.min(60000, 1000 * 2 ** fails), this.signal);
    }
  }
  private connect(): Promise<void> {
    return new Promise((done, no) => {
      const ws = new WebSocket(this.wsUrl); this.ws = ws; this.subs.clear(); this.want.clear(); this.asked.clear(); this.lastMsg = Date.now(); let ready = false, over = false;
      const end = (e?: Error) => { if (over) return; over = true; clearInterval(t); this.signal.removeEventListener('abort', bye); try { ws.close(); } catch { /* đã đóng */ } e ? no(e) : done(); }, bye = () => end();
      // Luồng tạo token luôn có tin; im lặng 60 giây nghĩa là kết nối đã chết.
      const t = setInterval(() => { if (Date.now() - this.lastMsg > 60000) end(new Error('WebSocket Solana im lặng quá 60 giây')); else { void this.resolveSides().catch(e => log('solana', errText(e))); this.syncSubs(); } }, 5000);
      this.signal.addEventListener('abort', bye);
      ws.onopen = () => this.syncSubs(); ws.onerror = () => end(new Error('Không kết nối được WebSocket Solana')); ws.onclose = c => end(this.signal.aborted ? undefined : new Error(`WebSocket Solana đóng (${c.code})`));
      ws.onmessage = m => {
        this.lastMsg = Date.now(); let j: Row; try { j = JSON.parse(String(m.data)); } catch { return; }
        if (j.id !== undefined && this.asked.has(j.id)) {
          const a = this.asked.get(j.id)!; this.asked.delete(j.id);
          if (j.error) { this.want.delete(a); log('solana', `Không đăng ký được: ${j.error.message}`); return; }
          this.subs.set(j.result, a);
          if (!ready && [FEEDS.create, FEEDS.migrate].every(f => [...this.subs.values()].includes(f))) { ready = true; void (async () => { for (const f of ['migrate', 'create'] as const) try { const n = await this.catchUp(f); this.mon.ok(`pumpfun:${f}`, 1, { note: `Đang nghe trực tiếp; vừa bù ${n} sự kiện` }); } catch (e) { if (!this.signal.aborted) this.mon.fail(`pumpfun:${f}`, e); } })(); }
          return;
        }
        if (j.method === 'logsNotification') this.onLog(this.subs.get(j.params.subscription), j.params.result);
      };
    });
  }
  private onLog(acct: string | undefined, r: Row): void {
    const v = r.value; if (!acct || !v || v.err) return;
    // Chữ ký toàn byte 0 không thuộc giao dịch nào trên chuỗi. Nhận vào sẽ tạo lệnh mua bán giả và làm hỏng mốc nối lại.
    if (!v.signature || /^1+$/.test(v.signature)) return;
    const kind = this.want.get(acct);
    if (this.seen.has(v.signature)) return; this.seen.add(v.signature); if (this.seen.size > 5000) this.seen = new Set([...this.seen].slice(-2500));
    try {
      const g = this.ingest({ sig: v.signature, slot: r.context?.slot ?? null, logs: v.logs ?? [], source: 'pumpfun' });
      if (kind === 'create' || kind === 'migrate') {
        const src = `pumpfun:${kind}`, now = clock(); this.radar.db.setCheckpoint(src, { sig: v.signature, slot: r.context?.slot, at: now }, now);
        const at = this.radar.db.get("SELECT max(event_at) a FROM chain_events WHERE chain='solana' AND tx=?", v.signature)?.a; this.mon.ok(src, 1, { note: 'Đang nghe trực tiếp', lagMs: at ? Math.max(0, now - at) : null });
        if (kind === 'migrate' && g.tokens.length) this.onTokens(g.tokens);
      }
    } catch (e) { log('solana', `${v.signature}: ${errText(e)}`); this.mon.gap('pumpfun', clock(), clock(), `Bỏ một giao dịch: ${errText(e)}`); }
  }

  /** Nâng mức xác nhận, và thu hồi giao dịch biến mất khỏi chuỗi. */
  async finality(): Promise<{ finalized: number; reverted: number }> {
    const db = this.radar.db, now = clock(); let finalized = 0, reverted = 0;
    const sigs = db.all("SELECT tx, min(received_at) a FROM chain_events WHERE chain='solana' AND commitment='confirmed' AND received_at<? GROUP BY tx ORDER BY a LIMIT 1024", now - 25000);
    for (let i = 0; i < sigs.length; i += 256) {
      const part = sigs.slice(i, i + 256), r = await this.rpc('getSignatureStatuses', [part.map(x => x.tx), { searchTransactionHistory: part.some(x => now - x.a > 60000) }]);
      const gone: string[] = [];
      db.tx(() => part.forEach((x, k) => {
        const s = r.value[k];
        if (s?.err) gone.push(x.tx); else if (s?.confirmationStatus === 'finalized') { db.run("UPDATE chain_events SET commitment='finalized' WHERE chain='solana' AND tx=? AND commitment='confirmed'", x.tx); this.missingSig.delete(x.tx); finalized++; }
        else if (!s) { const n = (this.missingSig.get(x.tx) ?? 0) + 1; this.missingSig.set(x.tx, n); if (n >= 3 && now - x.a > 5 * MIN) gone.push(x.tx); }
      }));
      for (const g of gone) { const t = await this.getTx(g); if (t && !t.meta?.err) { this.missingSig.delete(g); continue; } this.radar.revertTx('solana', g, clock()); this.missingSig.delete(g); reverted++; log('solana', `Thu hồi giao dịch bị đảo ${g}`); }
    }
    return { finalized, reverted };
  }

  /** Số dư ví tạo. Khi giảm, tra giao dịch để phân biệt bán, chuyển ví, và chưa rõ. */
  async devBalances(): Promise<number> {
    const db = this.radar.db; let n = 0;
    for (const t of db.all("SELECT DISTINCT t.id, t.address, t.creator, t.symbol FROM tokens t JOIN calls c ON c.token_id=t.id WHERE t.chain='solana' AND t.creator IS NOT NULL AND c.closed_at IS NULL AND c.kind='live' ORDER BY c.called_at DESC LIMIT 60")) {
      if (this.signal.aborted) break;
      const r = await this.rpc('getTokenAccountsByOwner', [t.creator, { mint: t.address }, { encoding: 'jsonParsed', commitment: 'confirmed' }]), accs = r.value as Row[];
      const bal = accs.reduce((a, x) => a + BigInt(x.account.data.parsed.info.tokenAmount.amount), 0n), key = `so_du_dev:${t.id}`, old = db.checkpoint<{ amount: string; at: number; ata: string[] }>(key), now = clock();
      if (old && bal < BigInt(old.amount)) { if (!(await this.explainDrop(t, old, accs.map(x => x.pubkey)))) this.radar.addEvent({ chain: 'solana', tx: `balance:${t.address}:${now}`, pos: '0', type: 'dev_balance_drop', tokenId: t.id, wallet: t.creator, eventAt: now, receivedAt: now, source: 'solana-rpc', commitment: 'observed', data: { truoc: old.amount, sau: bal.toString() } }); }
      db.setCheckpoint(key, { amount: bal.toString(), at: now, ata: accs.length ? accs.map(x => x.pubkey) : old?.ata ?? [] }, now); n++;
    }
    return n;
  }
  private async explainDrop(t: Row, old: { at: number; ata: string[] }, atas: string[]): Promise<boolean> {
    let found = false;
    for (const a of new Set([...atas, ...old.ata])) for (const s of ((await this.rpc('getSignaturesForAddress', [a, { limit: 15, commitment: 'confirmed' }])) as Row[]).filter(x => !x.err && x.blockTime * 1000 >= old.at - 5000)) {
      const tx = await this.getTx(s.signature); if (!tx) continue;
      this.ingest({ sig: s.signature, slot: tx.slot, logs: tx.meta?.logMessages ?? [], blockTime: tx.blockTime, source: 'pumpfun' });
      if (this.radar.db.get("SELECT 1 FROM chain_events WHERE tx=? AND token_id=? AND type='sell' AND wallet=?", s.signature, t.id, t.creator)) { found = true; continue; }
      if (this.transfer(t, tx, s.signature)) found = true;
    }
    return found;
  }
  /** Chỉ gọi là chuyển ví khi giao dịch không chạm chương trình nào ngoài token và hệ thống. */
  transfer(t: Row, tx: Row, sig: string): boolean {
    if (!txInstructions(tx).every(i => PLAIN.has(i.program))) return false;
    const by = new Map<string, bigint>(), add = (l: Row[] | undefined, k: bigint) => l?.forEach(b => { if (b.mint === t.address && b.owner) by.set(b.owner, (by.get(b.owner) ?? 0n) + k * BigInt(b.uiTokenAmount.amount)); });
    add(tx.meta?.preTokenBalances, -1n); add(tx.meta?.postTokenBalances, 1n);
    const to = [...by].filter(([o, v]) => o !== t.creator && v > 0n); if (!((by.get(t.creator) ?? 0n) < 0n) || !to.length) return false;
    this.radar.addEvent({ chain: 'solana', tx: sig, pos: 'chuyen', type: 'transfer', tokenId: t.id, wallet: t.creator, slot: tx.slot, eventAt: tx.blockTime * 1000, receivedAt: clock(), source: 'solana-rpc', data: { toi: to.map(([o, v]) => ({ vi: o, raw: v.toString() })) } }); return true;
  }

  // ---- Raydium ----
  ingestCpmm(tx: Row, sig: string, now = clock()): number[] {
    const ids: number[] = [];
    for (const ix of txInstructions(tx)) {
      if (ix.program !== CPMM) continue; const c = cpmmInit({ ...ix, data: b58decode(ix.data) }); if (!c) continue;
      const m = [c.mint0, c.mint1], known = m.filter(x => !QUOTES[x]);
      const base = known.length === 1 ? known[0]! : known.find(x => this.radar.token('solana', x)), at = tx.blockTime ? tx.blockTime * 1000 : now, ref = `tx:${sig}#${ix.pos}`;
      if (!base) { this.mon.gap('raydium_cpmm', at, at, `Pool ${c.pool}: không xác định được token cơ sở, bỏ qua`); continue; }
      const q = m.find(x => x !== base)!;
      this.radar.db.tx(() => {
        const id = this.radar.upsertToken({ chain: 'solana', address: base, source: 'raydium_cpmm', sourceRef: ref, receivedAt: now }), poolId = this.radar.upsertPool({ tokenId: id, address: c.pool, dex: 'raydium-cpmm', kind: 'amm', quote: QUOTES[q]?.[0] ?? q, createdAt: at, verified: true, evidence: ref, source: 'raydium_cpmm', receivedAt: now });
        this.radar.addEvent({ chain: 'solana', tx: sig, pos: ix.pos, type: 'pool_init', tokenId: id, poolId, wallet: c.creator, slot: tx.slot, eventAt: at, receivedAt: now, source: 'raydium_cpmm', data: { lenh: c.name, program: CPMM, mint0: c.mint0, mint1: c.mint1 } }); ids.push(id);
      });
    }
    return ids;
  }
  async pollCpmm(cap = 60): Promise<number> {
    const src = 'raydium_cpmm', db = this.radar.db, cp = db.checkpoint<{ sig: string; at: number }>(src), r = await this.since(FEEDS.cpmm, cp?.sig, cp ? cap : 5), ids: number[] = [], now = clock();
    for (const x of r.list) { if (this.signal.aborted) return ids.length; const tx = await this.getTx(x.signature); if (tx && !tx.meta?.err) ids.push(...this.ingestCpmm(tx, x.signature)); db.setCheckpoint(src, { sig: x.signature, slot: x.slot, at: (x.blockTime ?? 0) * 1000 }, clock()); }
    if (cp && !r.complete) this.mon.gap(src, cp.at, (r.list[0]?.blockTime ?? 0) * 1000, `Nhiều hơn ${cap} pool trong một lượt; phần cũ hơn chưa đọc`);
    const total = db.get("SELECT count(*) n FROM pools WHERE source='raydium_cpmm'")!.n;
    this.mon.ok(src, total, { expectMs: 90000, lagMs: r.list.length ? now - (r.list.at(-1)!.blockTime ?? 0) * 1000 : null, note: `${ids.length} pool mới trong lượt này; ${total} pool đã lưu` }); if (ids.length) this.onTokens(ids); return ids.length;
  }
  async pollClmm(): Promise<number> {
    const src = 'raydium_clmm', found = (await fetchNewRaydium(this.signal)).filter(p => p.dex === 'raydium-clmm' && !QUOTES[p.base]), ids: number[] = [];
    if (found.length) {
      const acc = (await this.rpc('getMultipleAccounts', [found.map(p => p.pool), { encoding: 'base64', dataSlice: { offset: 0, length: 8 } }])).value as (Row | null)[];
      found.forEach((p, i) => { if (acc[i]?.owner !== CLMM) return; const now = clock(), id = this.radar.upsertToken({ chain: 'solana', address: p.base, source: src, sourceRef: `pool:${p.pool}`, receivedAt: now }); this.radar.upsertPool({ tokenId: id, address: p.pool, dex: 'raydium-clmm', kind: 'clmm', createdAt: p.createdAt, verified: true, evidence: `chu-so-huu:${CLMM}`, source: src, receivedAt: now }); ids.push(id); });
    }
    this.mon.ok(src, ids.length, { partial: true, note: 'Độ phủ một phần: chỉ thấy pool có trong danh sách mới của GeckoTerminal, đã kiểm tra chủ sở hữu tài khoản trên chuỗi' }); if (ids.length) this.onTokens(ids); return ids.length;
  }

  /** Đọc lại các giao dịch đầu tiên của một token Pump từ chuỗi để có bằng chứng tạo và swap đầu. */
  async backfillToken(tokenId: number, o: { pages?: number; txs?: number; ms?: number; onPage?: (n: number) => void } = {}): Promise<{ events: number; scanned: number; signatures: number; reachedStart: boolean; earliest: number | null }> {
    const t = this.radar.db.get('SELECT * FROM tokens WHERE id=?', tokenId); if (!t || t.chain !== 'solana') throw new Error('Backfill từ chuỗi chỉ hỗ trợ token Solana');
    let before: string | undefined, all: Row[] = [], reached = false, signatures = 0; const end = Date.now() + (o.ms ?? 90000);
    for (let i = 0; i < (o.pages ?? 100) && Date.now() < end; i++) { const r: Row[] = await this.rpc('getSignaturesForAddress', [t.address, { limit: 1000, ...(before && { before }) }]); all = [...all.slice(-(o.txs ?? 15)), ...r]; signatures += r.length; if (signatures % 10000 === 0) o.onPage?.(signatures); if (r.length < 1000) { reached = true; break; } before = r.at(-1)!.signature; }
    if (!reached) return { events: 0, scanned: 0, signatures, reachedStart: false, earliest: null };
    const first = all.filter(x => !x.err).slice(-(o.txs ?? 15)).reverse(); let events = 0;
    for (const x of first) events += (await this.fetchAndIngest(x.signature, 'backfill:solana-rpc')).events;
    return { events, scanned: first.length, signatures, reachedStart: reached, earliest: first[0]?.blockTime ? first[0].blockTime * 1000 : null };
  }
}
