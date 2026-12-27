import { DB, type Row } from './db.ts';
import { D, DAY, HOUR, MIN, fmtTime, fmtUsd, fmtX, html, normAddr, num, pos, ratio, type Chain, type Num } from './util.ts';
import { hashOf, type Config } from './config.ts';

export const WINDOWS: [string, number][] = [['24h', DAY], ['7d', 7 * DAY], ['30d', 30 * DAY]];
export const STAGES = ['moi', 'sap_chuyen', 'da_chuyen'] as const;
export type Stage = (typeof STAGES)[number];
export const STRATEGY = 'phat_hien_som';

export type TokenIn = {
  chain: Chain; address: string; symbol?: string | null; name?: string | null; decimals?: number | null; launchpad?: string | null; creator?: string | null;
  createdAt?: number | null; createdRef?: string | null; stage?: Stage | null; progress?: Num; migratedAt?: number | null; migratedRef?: string | null;
  source: string; sourceRef?: string | null; receivedAt: number; extra?: Row;
};
export type PoolIn = { tokenId: number; address: string; dex: string; kind: 'bonding' | 'amm' | 'clmm'; quote?: string | null; createdAt?: number | null; verified?: boolean; evidence?: string | null; source: string; receivedAt: number; tokenSide?: 'base' | 'quote' | null };
export type EventIn = { chain: Chain; tx: string; pos: string; type: string; tokenId?: number | null; poolId?: number | null; wallet?: string | null; usd?: Num; slot?: number | null; eventAt?: number | null; receivedAt: number; source: string; commitment?: string; data?: Row };
export type ObsIn = {
  tokenId: number; poolId?: number | null; source: string; sourceRef?: string | null; eventId?: number | null; observedAt: number; receivedAt: number;
  price?: Num; mcap?: Num; mcapDef?: string | null; fdv?: Num; liq?: Num; liqOk?: Num; volume?: Num; volumeWindow?: string | null; txns?: number | null; buys?: number | null; sells?: number | null;
  buyers?: number | null; holders?: number | null; top10?: Num; devPct?: Num; netBuy?: Num; fxRate?: Num; fxPair?: string | null; devState?: string | null; missing?: Record<string, string>; /** Lưu và cập nhật call đang mở nhưng chưa xét tạo call mới. */ hold?: boolean;
};
type Gate = { ok: boolean; reason: string | null };

const max = (a: Num, b: Num) => (a === null ? b : b === null ? a : D(a).gte(b) ? a : b);
const min = (a: Num, b: Num) => (a === null ? b : b === null ? a : D(a).lte(b) ? a : b);
const pctChange = (now: Num, base: Num): Num => { const r = ratio(now, base); return r === null ? null : D(r).minus(1).times(100).toFixed(); };

/** Mọi thay đổi trạng thái theo dõi đi qua lớp này, trong một giao dịch SQLite. */
export class Radar {
  db: DB; cfg: Config; telegramOn: boolean; kind: 'live' | 'demo' | 'simulated';
  constructor(db: DB, cfg: Config, opts: { telegramOn?: boolean; kind?: 'live' | 'demo' | 'simulated' } = {}) {
    this.db = db; this.cfg = cfg; this.telegramOn = opts.telegramOn ?? false; this.kind = opts.kind ?? 'live';
  }

  token(chain: Chain, address: string): Row | undefined { return this.db.get('SELECT * FROM tokens WHERE chain=? AND addr_key=?', chain, normAddr(chain, address).key); }

  upsertToken(t: TokenIn): number {
    return this.db.tx(() => {
      const a = normAddr(t.chain, t.address), old = this.db.get('SELECT * FROM tokens WHERE chain=? AND addr_key=?', t.chain, a.key);
      let id: number;
      const clean = (s?: string | null) => (s == null ? null : s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 120) || null);
      if (!old) {
        id = this.db.insert('tokens', {
          chain: t.chain, addr_key: a.key, address: a.display, symbol: clean(t.symbol), name: clean(t.name), decimals: t.decimals, launchpad: t.launchpad, creator: t.creator,
          created_at: t.createdAt, created_ref: t.createdRef, first_seen_at: t.receivedAt, stage: t.stage, stage_seen_at: t.stage ? t.receivedAt : null,
          migrated_at: t.migratedAt, migrated_ref: t.migratedRef, progress: t.progress, extra: JSON.stringify(t.extra ?? {}),
        }).id;
      } else {
        id = old.id;
        const u: Row = {};
        for (const [k, v] of [['symbol', clean(t.symbol)], ['name', clean(t.name)], ['decimals', t.decimals], ['launchpad', t.launchpad], ['creator', t.creator]] as const) if (old[k] == null && v != null) u[k] = v;
        // Bằng chứng giao dịch thắng dữ liệu nguồn tổng hợp.
        const strong = (r?: string | null) => !!r && r.startsWith('tx:');
        if (t.createdAt && (old.created_at == null || (strong(t.createdRef) && !strong(old.created_ref)))) { u.created_at = t.createdAt; u.created_ref = t.createdRef; }
        if (t.migratedAt && (old.migrated_at == null || (strong(t.migratedRef) && !strong(old.migrated_ref)))) { u.migrated_at = t.migratedAt; u.migrated_ref = t.migratedRef; }
        if (t.stage && STAGES.indexOf(t.stage) > STAGES.indexOf(old.stage)) { u.stage = t.stage; u.stage_seen_at = t.receivedAt; }
        if (t.progress != null) u.progress = t.progress;
        if (t.extra) u.extra = JSON.stringify({ ...JSON.parse(old.extra), ...t.extra });
        this.db.update('tokens', id, u);
      }
      this.db.run(`INSERT INTO sightings(source,source_ref,token_id,stage,event_at,received_at,last_at) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(source,token_id,stage) DO UPDATE SET last_at=max(last_at,excluded.last_at)`, t.source, t.sourceRef ?? null, id, t.stage ?? '', t.createdAt ?? null, t.receivedAt, t.receivedAt);
      return id;
    });
  }

  upsertPool(p: PoolIn): number {
    return this.db.tx(() => {
      const tok = this.db.get('SELECT chain FROM tokens WHERE id=?', p.tokenId)!, a = normAddr(tok.chain, p.address);
      const old = this.db.get('SELECT * FROM pools WHERE chain=? AND addr_key=?', tok.chain, a.key);
      if (old) {
        if (old.token_id !== p.tokenId) throw new Error(`Pool ${a.display} đã thuộc token khác; bỏ qua để tránh nối nhầm`);
        const u: Row = {};
        if (p.verified && !old.verified) { u.verified = 1; u.evidence = p.evidence; }
        if (old.created_at == null && p.createdAt) u.created_at = p.createdAt;
        if (old.quote == null && p.quote) u.quote = p.quote;
        if (old.token_side == null && p.tokenSide) u.token_side = p.tokenSide;
        this.db.update('pools', old.id, u);
        return old.id as number;
      }
      return this.db.insert('pools', { chain: tok.chain, addr_key: a.key, address: a.display, token_id: p.tokenId, dex: p.dex, kind: p.kind, quote: p.quote, created_at: p.createdAt, first_seen_at: p.receivedAt, verified: p.verified ? 1 : 0, evidence: p.evidence, source: p.source, token_side: p.tokenSide }).id;
    });
  }

  /** Trả về ID và cho biết sự kiện có mới hay không. Khóa: mạng + giao dịch + vị trí. */
  addEvent(e: EventIn): { id: number; fresh: boolean } {
    return this.db.tx(() => {
      const r = this.db.insert('chain_events', { chain: e.chain, tx: e.tx, pos: e.pos, type: e.type, token_id: e.tokenId, pool_id: e.poolId, wallet: e.wallet, usd: e.usd, slot: e.slot, event_at: e.eventAt, received_at: e.receivedAt, source: e.source, commitment: e.commitment ?? 'confirmed', data: JSON.stringify(e.data ?? {}) }, 'OR IGNORE');
      if (!r.changes) return { id: this.db.get('SELECT id FROM chain_events WHERE chain=? AND tx=? AND pos=?', e.chain, e.tx, e.pos)!.id, fresh: false };
      if (e.tokenId && ['buy', 'sell'].includes(e.type) && e.eventAt) {
        const t = this.db.get('SELECT first_swap_at FROM tokens WHERE id=?', e.tokenId)!;
        if (t.first_swap_at == null || e.eventAt < t.first_swap_at) this.db.update('tokens', e.tokenId, { first_swap_at: e.eventAt, first_swap_ref: `tx:${e.tx}#${e.pos}` });
      }
      if (e.tokenId) this.walletEvent(e, r.id);
      return { id: r.id, fresh: true };
    });
  }

  private walletEvent(e: EventIn, id: number): void {
    const t = this.db.get('SELECT * FROM tokens WHERE id=?', e.tokenId!)!;
    const call = this.openCalls(t.id)[0];
    const isDev = !!e.wallet && e.wallet === t.creator;
    const line = (title: string) => `<b>${title}</b> ${html(t.symbol ?? '?')}\nVí <code>${html(e.wallet)}</code>\nGiá trị: ${fmtUsd(e.usd ?? null)} · ${fmtTime(e.eventAt ?? e.receivedAt, this.cfg.hien_thi.mui_gio)}\nGiao dịch: <code>${html(e.tx)}</code>`;
    if (isDev && call && ['sell', 'transfer', 'dev_balance_drop'].includes(e.type)) {
      // Chỉ swap mới là "đã bán"; số dư giảm không rõ nguyên nhân được gọi đúng tên.
      const [kind, title] = e.type === 'sell' ? ['dev_ban', 'Ví dev đã bán qua swap'] : e.type === 'transfer' ? ['dev_chuyen', 'Ví dev đã chuyển token sang ví khác'] : ['dev_giam_so_du', 'Số dư ví dev giảm, chưa rõ bán hay chuyển'];
      if (this.flag(call.id, kind!, 0, 'confirmed', e.eventAt ?? e.receivedAt, { eventId: id, detail: `tx:${e.tx}` }))
        this.queue(`flag:${call.id}:${kind}`, 'vi_dev', call.id, line(title!), e.receivedAt, true);
    }
    if (['buy', 'sell'].includes(e.type) && e.usd && D(e.usd).gte(this.cfg.vi.ca_voi_usd)) this.queue(`whale:${e.tx}:${e.pos}`, 'ca_voi', call?.id ?? null, line(e.type === 'buy' ? 'Cá voi mua' : 'Cá voi bán'), e.receivedAt);
    if (e.type.startsWith('fee_') && call) this.queue(`fee:${e.tx}:${e.pos}`, 'phi', call.id, line('Nhận hoặc phân phối phí'), e.receivedAt);
    if (e.type === 'create') this.queue(`create:${t.id}`, 'token_moi', null, `<b>Token mới</b> ${html(t.symbol)}\n<code>${html(t.address)}</code>`, e.receivedAt);
    if (e.type === 'migrate') this.queue(`migrate:${t.id}`, 'chuyen_dex', call?.id ?? null, `<b>Đã chuyển sang DEX</b> ${html(t.symbol)}\n<code>${html(t.address)}</code>`, e.receivedAt);
  }

  /** Thu hồi mọi thứ dựa trên giao dịch đã bị đảo và tính lại các call bị ảnh hưởng. */
  revertTx(chain: Chain, tx: string, at: number): number {
    return this.db.tx(() => {
      const evs = this.db.all('SELECT * FROM chain_events WHERE chain=? AND tx=? AND reverted_at IS NULL', chain, tx), touched = new Set<number>();
      for (const e of evs) {
        this.db.update('chain_events', e.id, { reverted_at: at, commitment: 'reverted' });
        this.db.run('UPDATE observations SET reverted=1 WHERE event_id=?', e.id);
        if (e.token_id) {
          touched.add(e.token_id);
          const t = this.db.get('SELECT * FROM tokens WHERE id=?', e.token_id)!, u: Row = {}, ref = `tx:${tx}`;
          if (t.created_ref?.startsWith(ref)) { u.created_at = null; u.created_ref = null; u.reverted = 1; }
          if (t.migrated_ref?.startsWith(ref)) { u.migrated_at = null; u.migrated_ref = null; u.stage = 'sap_chuyen'; }
          if (t.first_swap_ref?.startsWith(ref)) {
            const n = this.db.get("SELECT * FROM chain_events WHERE token_id=? AND type IN('buy','sell') AND reverted_at IS NULL ORDER BY event_at LIMIT 1", t.id);
            u.first_swap_at = n?.event_at ?? null; u.first_swap_ref = n ? `tx:${n.tx}#${n.pos}` : null;
          }
          this.db.update('tokens', t.id, u);
        }
        this.db.run('UPDATE pools SET verified=0, reverted=1 WHERE chain=? AND evidence LIKE ?', chain, `tx:${tx}%`);
        this.db.run("UPDATE call_flags SET status='revoked' WHERE event_id=?", e.id);
      }
      for (const id of touched) {
        this.selectPool(id, at);
        for (const c of this.db.all('SELECT * FROM calls WHERE token_id=?', id)) {
          if (c.obs_id && this.db.get('SELECT reverted FROM observations WHERE id=?', c.obs_id)?.reverted) this.db.update('calls', c.id, { invalid_reason: `Giao dịch nguồn bị đảo: ${tx}`, closed_at: at });
          this.recompute(c.id);
        }
      }
      return evs.length;
    });
  }

  private openCalls(tokenId: number): Row[] { return this.db.all('SELECT * FROM calls WHERE token_id=? AND closed_at IS NULL ORDER BY called_at', tokenId); }

  addObservation(o: ObsIn): { id: number; fresh: boolean; callId: number | null } {
    return this.db.tx(() => {
      const missing = { ...o.missing };
      for (const [k, v] of Object.entries({ price_usd: o.price, mcap_usd: o.mcap, fdv_usd: o.fdv, liq_usd: o.liq, volume_usd: o.volume, holders: o.holders, top10_pct: o.top10, dev_pct: o.devPct })) if (v == null && !missing[k]) missing[k] = 'nguồn không cung cấp';
      const r = this.db.insert('observations', {
        token_id: o.tokenId, pool_id: o.poolId, source: o.source, source_ref: o.sourceRef, event_id: o.eventId, observed_at: o.observedAt, received_at: o.receivedAt,
        price_usd: o.price, mcap_usd: o.mcap, mcap_def: o.mcap != null ? (o.mcapDef ?? `${o.source}.marketCap`) : null, fdv_usd: o.fdv, liq_usd: o.liq, liq_ok_usd: o.liqOk ?? o.liq,
        volume_usd: o.volume, volume_window: o.volume != null ? o.volumeWindow : null, txns: o.txns, buys: o.buys, sells: o.sells, buyers: o.buyers, holders: o.holders, top10_pct: o.top10, dev_pct: o.devPct, net_buy_usd: o.netBuy,
        fx_rate: o.fxRate, fx_pair: o.fxPair, dev_state: o.devState, missing: JSON.stringify(missing),
      }, 'OR IGNORE');
      if (!r.changes) return { id: 0, fresh: false, callId: null };
      const row = this.db.get('SELECT * FROM observations WHERE id=?', r.id)!;
      if (row.pool_id) {
        this.db.run('UPDATE pools SET last_liq=coalesce(?,last_liq), last_price=coalesce(?,last_price), last_at=? WHERE id=? AND (last_at IS NULL OR last_at<=?)', row.liq_ok_usd, row.price_usd, row.observed_at, row.pool_id, row.observed_at);
        this.selectPool(o.tokenId, o.observedAt);
      }
      let late = false;
      for (const c of this.openCalls(o.tokenId)) {
        const s = this.db.get('SELECT last_at FROM call_state WHERE call_id=?', c.id)!;
        if (row.observed_at < c.called_at) continue;
        if (s.last_at != null && row.observed_at < s.last_at) { late = true; this.recompute(c.id); } else this.fold(c, row, true);
      }
      const callId = late || o.hold ? null : this.evaluate(o.tokenId, row);
      return { id: r.id, fresh: true, callId };
    });
  }

  /** Quy tắc xác định: pool chưa bị thu hồi, có thanh khoản đáng tin lớn nhất; chỉ đổi khi vượt tỷ lệ cấu hình. */
  selectPool(tokenId: number, at: number): number | null {
    const t = this.db.get('SELECT * FROM tokens WHERE id=?', tokenId)!, c = this.cfg.chon_pool;
    let ps = this.db.all('SELECT * FROM pools WHERE token_id=? AND reverted=0 ORDER BY addr_key', tokenId);
    const amm = ps.filter(p => p.kind !== 'bonding');
    if (t.stage === 'da_chuyen' && amm.some(p => p.last_price != null)) ps = amm;
    const liq = (p: Row) => D(p.last_liq ?? 0);
    const ranked = [...ps].filter(p => p.last_price != null).sort((a, b) => liq(b).cmp(liq(a)) || (a.addr_key < b.addr_key ? -1 : 1));
    const best = ranked[0], cur = ps.find(p => p.id === t.ref_pool_id);
    if (!best) { if (t.ref_pool_id && !cur) { this.db.update('tokens', tokenId, { ref_pool_id: null }); this.logPool(tokenId, t.ref_pool_id, null, at, 'Pool cũ không còn hợp lệ; chờ xác minh pool'); } return cur?.id ?? null; }
    if (cur?.id === best.id) return cur!.id;
    let reason: string;
    if (!cur) reason = t.ref_pool_id ? 'Pool cũ hết hiệu lực (đã chuyển DEX hoặc bị thu hồi)' : 'Pool đầu tiên có giá';
    else if (liq(best).lt(c.thanh_khoan_toi_thieu) || liq(best).lt(liq(cur).times(c.ty_le_doi_pool))) return cur.id;
    else reason = 'Thanh khoản đáng tin cao hơn theo tỷ lệ cấu hình';
    this.db.update('tokens', tokenId, { ref_pool_id: best.id });
    this.logPool(tokenId, t.ref_pool_id, best.id, at, `${reason}: ${fmtUsd(best.last_liq)}${cur ? ` so với ${fmtUsd(cur.last_liq)}` : ''}`);
    return best.id;
  }
  private logPool(tokenId: number, from: number | null, to: number | null, at: number, reason: string): void { this.db.insert('pool_ref_log', { token_id: tokenId, from_pool: from, to_pool: to, at, reason }); }

  strategyId(at: number): number {
    const cfg = this.cfg.phat_hien, hash = hashOf(cfg), old = this.db.get('SELECT id FROM strategies WHERE name=? AND hash=?', STRATEGY, hash);
    if (old) return old.id;
    const v = (this.db.get('SELECT max(version) v FROM strategies WHERE name=?', STRATEGY)?.v ?? 0) + 1;
    return this.db.insert('strategies', { name: STRATEGY, version: v, hash, config: JSON.stringify(cfg), created_at: at }).id;
  }

  /** Lấy giá trị gần nhất đã nhận trong cửa sổ độ mới; dùng khi một nguồn thiếu trường mà nguồn khác có. */
  private latest(tokenId: number, col: string, at: number): Row | undefined {
    return this.db.get(`SELECT ${col} v, source, observed_at FROM observations WHERE token_id=? AND reverted=0 AND ${col} IS NOT NULL AND observed_at<=? AND observed_at>=? ORDER BY observed_at DESC LIMIT 1`, tokenId, at, at - this.cfg.chat_luong.du_lieu_cu_giay * 1000);
  }
  /** Thanh khoản của quan sát; thiếu thì mượn mẫu gần nhất cùng token trong thời hạn độ mới. */
  private liquidity(row: Row): Num {
    if (row.liq_ok_usd != null) return row.liq_ok_usd;
    // Không mượn thanh khoản của pool khác: chỉ cùng pool hoặc nguồn tổng hợp không gắn pool.
    return this.db.get('SELECT liq_ok_usd v FROM observations WHERE token_id=? AND reverted=0 AND liq_ok_usd IS NOT NULL AND (pool_id IS NULL OR ? IS NULL OR pool_id=?) AND observed_at<=? AND observed_at>=? ORDER BY observed_at DESC LIMIT 1', row.token_id, row.pool_id, row.pool_id, row.observed_at, row.observed_at - this.cfg.chat_luong.du_lieu_cu_giay * 1000)?.v ?? null;
  }

  evaluateObs(obsId: number): number | null { return this.db.tx(() => { const r = this.db.get('SELECT * FROM observations WHERE id=?', obsId); return r ? this.evaluate(r.token_id, r) : null; }); }

  criteria(tokenId: number, row: Row): { ok: boolean; reasons: Row[]; ageMs: number; ageBasis: string } {
    const t = this.db.get('SELECT * FROM tokens WHERE id=?', tokenId)!, c = this.cfg.phat_hien, at = row.observed_at as number;
    const ageMs = Math.max(0, at - (t.created_at ?? t.first_seen_at)), ageBasis = t.created_at ? 'từ lúc tạo' : 'từ lúc thấy lần đầu';
    const pick = (col: string) => { const v = row[col]; if (v != null) return { v: String(v), src: row.source }; const l = this.latest(tokenId, col, at); return { v: l ? String(l.v) : null, src: l?.source ?? null }; };
    const reasons: Row[] = [];
    const add = (name: string, p: { v: Num; src: string | null }, op: '>=' | '<=', lim: number, unit: string, optional = false) => {
      const ok = p.v === null ? optional : op === '>=' ? D(p.v).gte(lim) : D(p.v).lte(lim);
      reasons.push({ ten: name, gia_tri: p.v, dieu_kien: op, nguong: lim, don_vi: unit, dat: ok, nguon: p.src, ...(p.v === null ? { ghi_chu: optional ? 'thiếu dữ liệu, không chặn' : 'thiếu dữ liệu' } : {}) });
    };
    add('Giá', { v: row.price_usd, src: row.source }, '>=', Number.MIN_VALUE, 'USD');
    add('Thanh khoản', { v: this.liquidity(row), src: row.liq_ok_usd != null ? row.source : 'mẫu gần nhất' }, '>=', c.thanh_khoan_toi_thieu[t.chain as Chain], 'USD');
    add('Vốn hóa', { v: row.mcap_usd, src: row.source }, '>=', c.von_hoa_toi_thieu, 'USD');
    add('Vốn hóa', { v: row.mcap_usd, src: row.source }, '<=', c.von_hoa_toi_da, 'USD');
    add(`Tuổi (${ageBasis})`, { v: D(ageMs).div(MIN).toFixed(1), src: null }, '<=', c.tuoi_toi_da_phut, 'phút');
    if (c.holder_toi_thieu > 0) add('Holder', pick('holders'), '>=', c.holder_toi_thieu, '');
    if (c.top10_toi_da_phan_tram < 100) add('Top 10 nắm giữ', pick('top10_pct'), '<=', c.top10_toi_da_phan_tram, '%', true);
    add('Mua ròng', pick('net_buy_usd'), '>=', c.mua_rong_toi_thieu_usd, 'USD', true);
    // Cặp cũ hoặc pool chết thường lộ ra khi giá lệch xa nguồn khác trong cùng thời gian.
    const other = this.db.get('SELECT price_usd v, source FROM observations WHERE token_id=? AND source<>? AND reverted=0 AND price_usd IS NOT NULL AND observed_at BETWEEN ? AND ? ORDER BY observed_at DESC LIMIT 1', tokenId, row.source, at - 120000, at);
    if (other && row.price_usd != null) add('Lệch giá giữa hai nguồn', { v: D(row.price_usd).div(other.v).minus(1).abs().times(100).toFixed(1), src: other.source }, '<=', this.cfg.chat_luong.lech_gia_pool_phan_tram, '%');
    return { ok: reasons.every(r => r.dat), reasons, ageMs, ageBasis };
  }

  private evaluate(tokenId: number, row: Row): number | null {
    const t = this.db.get('SELECT * FROM tokens WHERE id=?', tokenId)!;
    if (t.reverted || row.price_usd == null || row.mcap_usd == null) return null;
    if (row.received_at - row.observed_at > this.cfg.chat_luong.du_lieu_cu_giay * 1000 && this.kind !== 'simulated') return null;
    // Call mô phỏng đã được chọn theo pool tham chiếu tại T; pool và giai đoạn hiện tại là thông tin của tương lai.
    if (this.kind !== 'simulated' && row.pool_id && t.ref_pool_id && row.pool_id !== t.ref_pool_id) return null;
    if (this.kind !== 'simulated' && t.stage === 'da_chuyen' && row.pool_id && this.db.get('SELECT kind FROM pools WHERE id=?', row.pool_id)?.kind === 'bonding') return null;
    if (this.db.get('SELECT 1 FROM calls WHERE token_id=? AND strategy=? AND kind=? AND closed_at IS NULL', tokenId, STRATEGY, this.kind)) return null;
    const r = this.criteria(tokenId, row);
    if (!r.ok) return null;
    // Đợt theo dõi mới chỉ mở khi đợt cũ đã kết thúc và token vẫn nằm trong giới hạn tuổi của chiến lược.
    const ep = (this.db.get('SELECT max(episode) e FROM calls WHERE token_id=? AND strategy=? AND kind=?', tokenId, STRATEGY, this.kind)?.e ?? 0) + 1;
    const liq = this.liquidity(row), sid = this.strategyId(row.received_at);
    const f = { chain: t.chain, launchpad: t.launchpad, stage: t.stage, tuoi_phut: Math.round(r.ageMs / MIN), thanh_khoan: liq, volume: row.volume_usd, volume_khung: row.volume_window, holder: row.holders ?? this.latest(tokenId, 'holders', row.observed_at)?.v ?? null, top10: row.top10_pct ?? this.latest(tokenId, 'top10_pct', row.observed_at)?.v ?? null, dev_pct: row.dev_pct ?? this.latest(tokenId, 'dev_pct', row.observed_at)?.v ?? null, mua_rong: row.net_buy_usd ?? this.latest(tokenId, 'net_buy_usd', row.observed_at)?.v ?? null, von_hoa: row.mcap_usd, nguon_da_thay: this.db.all('SELECT DISTINCT source FROM sightings WHERE token_id=?', tokenId).map(x => x.source) };
    const id = this.db.insert('calls', {
      token_id: tokenId, strategy: STRATEGY, strategy_id: sid, episode: ep, kind: this.kind, pool_id: row.pool_id ?? t.ref_pool_id, source: row.source, source_ref: row.source_ref, obs_id: row.id, called_at: row.observed_at, decided_at: row.received_at,
      price_usd: row.price_usd, mcap_usd: row.mcap_usd, mcap_def: row.mcap_def, fdv_usd: row.fdv_usd, liq_usd: liq, volume_usd: row.volume_usd, volume_window: row.volume_window, holders: f.holder, age_ms: r.ageMs, age_basis: r.ageBasis,
      quality: row.liq_ok_usd != null ? 'đủ dữ liệu' : 'thanh khoản lấy từ mẫu gần nhất', reasons: JSON.stringify(r.reasons), features: JSON.stringify(f), expires_at: row.observed_at + this.cfg.theo_doi.so_ngay * DAY,
    }).id;
    const c = this.db.get('SELECT * FROM calls WHERE id=?', id)!;
    this.initState(c); this.fold(c, row, true);
    this.queue(`call:${id}`, 'call_moi', id, this.callCard(c, t, r.reasons), row.received_at);
    return id;
  }

  private initState(c: Row): void {
    this.db.run('DELETE FROM call_state WHERE call_id=?', c.id); this.db.run('DELETE FROM call_windows WHERE call_id=?', c.id);
    this.db.insert('call_state', { call_id: c.id });
    for (const [w, ms] of WINDOWS) this.db.insert('call_windows', { call_id: c.id, win: w, ends_at: c.called_at + ms });
  }

  sampleMs(ageMs: number): number {
    const s = this.cfg.theo_doi;
    return 1000 * (ageMs < HOUR ? s.mau_duoi_1_gio_giay : ageMs < DAY ? s.mau_duoi_24_gio_giay : ageMs < 7 * DAY ? s.mau_duoi_7_ngay_giay : s.mau_con_lai_giay);
  }

  private gate(c: Row, s: Row, row: Row, metric: 'price' | 'mcap', chain: Chain): Gate {
    const q = this.cfg.chat_luong, bad = (reason: string) => ({ ok: false, reason });
    if (row.received_at - row.observed_at > q.du_lieu_cu_giay * 1000 && !String(row.source).startsWith('backfill')) return bad('nguồn cũ: nhận trễ hơn ngưỡng');
    const liq = this.liquidity(row);
    if (liq === null) return bad('thiếu thanh khoản để xác nhận');
    if (D(liq).lt(q.thanh_khoan_xac_nhan[chain])) return bad(`pool quá mỏng: ${fmtUsd(liq)}`);
    const cur = metric === 'price' ? row.price_usd : row.mcap_usd, prev = metric === 'price' ? s.price_usd : s.mcap_usd;
    const jump = ratio(cur, prev);
    if (jump && D(jump).gte(q.nhay_bat_thuong_x)) return bad(`nhảy ${fmtX(jump)} trong một mẫu, cần mẫu xác nhận`);
    if (row.pool_id && row.price_usd) {
      const others = this.db.all('SELECT last_price, dex FROM pools WHERE token_id=? AND id<>? AND reverted=0 AND kind<>? AND last_price IS NOT NULL AND last_at>=? AND CAST(last_liq AS REAL)>=?', row.token_id, row.pool_id, 'bonding', row.observed_at - q.du_lieu_cu_giay * 1000, q.thanh_khoan_xac_nhan[chain]);
      for (const p of others) { const d = D(row.price_usd).div(p.last_price).minus(1).abs().times(100); if (d.gt(q.lech_gia_pool_phan_tram)) return bad(`giá lệch ${d.toFixed(0)}% so với pool ${p.dex}`); }
    }
    if (metric === 'mcap') {
      const s0 = ratio(c.mcap_usd, c.price_usd), s1 = ratio(row.mcap_usd, row.price_usd);
      if (s0 && s1) { const d = D(s1).div(s0).minus(1).abs().times(100); if (d.gt(q.doi_cung_phan_tram)) return bad(`cung suy ra đổi ${d.toFixed(1)}% so với lúc call`); }
      else return bad('không đủ giá để kiểm tra đổi cung');
    }
    return { ok: true, reason: null };
  }

  /** Cộng một quan sát vào trạng thái call. Hàm thuần theo thứ tự thời gian nên recompute cho cùng kết quả. */
  private fold(c: Row, row: Row, notify: boolean): void {
    if (row.reverted) return;
    const t = this.db.get('SELECT * FROM tokens WHERE id=?', c.token_id)!, at = row.observed_at as number;
    if (at < c.called_at) return;
    if (at > c.expires_at) { if (!c.closed_at) { this.closeWindows(c, at); this.db.update('calls', c.id, { closed_at: c.expires_at }); } return; }
    if (row.pool_id && !this.usablePool(c, row, t)) return;
    const s = this.db.get('SELECT * FROM call_state WHERE call_id=?', c.id)!;
    const xp = ratio(row.price_usd, c.price_usd), sameDef = row.mcap_usd != null && c.mcap_usd != null && row.mcap_def === c.mcap_def;
    const xm = sameDef ? ratio(row.mcap_usd, c.mcap_usd) : null;
    if (xp === null && xm === null) return;
    const gp = xp === null ? null : this.gate(c, s, row, 'price', t.chain), gm = xm === null ? null : this.gate(c, s, row, 'mcap', t.chain);
    const isBase = row.id === c.obs_id;
    const u: Row = { last_at: at, samples: s.samples + 1, last_quality: (gp ?? gm)!.ok ? 'ok' : 'cho_xac_minh', last_reason: (gp ?? gm)!.reason ?? gm?.reason ?? null };
    const liq = this.liquidity(row); if (liq !== null) u.liq_usd = liq;
    if (xp !== null) {
      u.price_usd = row.price_usd; u.x_price = xp;
      if (gp!.ok || isBase) if (s.peak_price === null || D(row.price_usd).gt(s.peak_price)) { u.peak_price = row.price_usd; u.peak_x_price = xp; u.peak_price_at = at; }
      if (s.low_price === null || D(row.price_usd).lt(s.low_price)) { u.low_price = row.price_usd; u.low_x_price = xp; u.low_price_at = at; }
      u.dd_call_pct = pctChange(row.price_usd, c.price_usd); u.dd_peak_pct = pctChange(row.price_usd, u.peak_price ?? s.peak_price);
    }
    if (xm !== null) {
      u.mcap_usd = row.mcap_usd; u.x_mcap = xm;
      if (gm!.ok || isBase) if (s.peak_mcap === null || D(row.mcap_usd).gt(s.peak_mcap)) { u.peak_mcap = row.mcap_usd; u.peak_x_mcap = xm; u.peak_mcap_at = at; }
      u.dd_mcap_call_pct = pctChange(row.mcap_usd, c.mcap_usd); u.dd_mcap_peak_pct = pctChange(row.mcap_usd, u.peak_mcap ?? s.peak_mcap);
    }
    // Mất thanh khoản cần hai mẫu liên tiếp có thanh khoản thật của chính quan sát đó.
    const q = this.cfg.chat_luong;
    if (row.liq_ok_usd != null) {
      const lost = D(row.liq_ok_usd).lt(q.mat_thanh_khoan_usd) && c.liq_usd != null && D(row.liq_ok_usd).lte(D(c.liq_usd).times(1 - q.mat_thanh_khoan_phan_tram / 100));
      u.low_liq_streak = lost ? s.low_liq_streak + 1 : 0;
      if (lost) {
        const st = u.low_liq_streak >= 2 ? 'confirmed' : 'pending', detail = `Thanh khoản ${fmtUsd(row.liq_ok_usd)}, lúc call ${fmtUsd(c.liq_usd)}`;
        if (this.flag(c.id, 'mat_thanh_khoan', 0, st, at, { obsId: row.id, detail }) && st === 'confirmed' && notify) this.queue(`flag:${c.id}:lp`, 'mat_thanh_khoan', c.id, `<b>Mất thanh khoản</b> ${html(t.symbol)}\n${html(detail)}`, row.received_at, true);
      }
    }
    this.db.update('call_state', c.id, u, 'call_id');
    this.windows(c, s, row, xp, xm, gp?.ok || isBase, gm?.ok || isBase);
    for (const [metric, x, g] of [['price', xp, gp], ['mcap', xm, gm]] as const) if (x !== null && !isBase) this.marks(c, s, row, t, metric, x, g!, notify);
    if (xp !== null && !isBase) this.drops(c, { ...s, ...u }, row, t, notify);
  }

  /** Quan sát của pool khác pool tham chiếu tại thời điểm đó chỉ được lưu, không tính hệ số. */
  private usablePool(c: Row, row: Row, t: Row): boolean {
    const l = this.db.get('SELECT to_pool FROM pool_ref_log WHERE token_id=? AND at<=? ORDER BY at DESC, id DESC LIMIT 1', c.token_id, row.observed_at);
    const ref = l ? l.to_pool : t.ref_pool_id;
    return ref == null || ref === row.pool_id;
  }

  private windows(c: Row, s: Row, row: Row, xp: Num, xm: Num, okP: boolean, okM: boolean): void {
    const at = row.observed_at as number, prev = (s.last_at ?? c.called_at) as number;
    for (const w of this.db.all('SELECT * FROM call_windows WHERE call_id=?', c.id)) {
      if (prev >= w.ends_at && s.last_at != null) continue;
      const end = Math.min(at, w.ends_at), gap = Math.max(0, end - prev), allow = 2.5 * this.sampleMs(prev - c.called_at);
      const u: Row = { covered_ms: w.covered_ms + Math.min(gap, allow), max_gap_ms: Math.max(w.max_gap_ms, gap) };
      if (at <= w.ends_at) {
        u.samples = w.samples + 1; u.last_at = at;
        if (xp !== null) { if (okP) u.peak_x_price = max(w.peak_x_price, xp); u.low_x_price = min(w.low_x_price, xp); u.end_x_price = xp; }
        if (xm !== null) { if (okM) u.peak_x_mcap = max(w.peak_x_mcap, xm); u.low_x_mcap = min(w.low_x_mcap, xm); }
      }
      this.db.run(`UPDATE call_windows SET ${Object.keys(u).map(k => k + '=?').join(',')} WHERE call_id=? AND win=?`, ...Object.values(u), c.id, w.win);
    }
  }
  private closeWindows(c: Row, at: number): void {
    const s = this.db.get('SELECT * FROM call_state WHERE call_id=?', c.id)!;
    this.windows(c, s, { observed_at: at }, null, null, false, false);
  }

  private marks(c: Row, s: Row, row: Row, t: Row, metric: 'price' | 'mcap', x: string, g: Gate, notify: boolean): void {
    const m = this.cfg.moc;
    if (metric === 'mcap' && (!pos(c.mcap_usd) || D(c.mcap_usd!).lt(m.von_hoa_goc_toi_thieu))) return;
    const at = row.observed_at as number, prevAt = s.last_at ?? c.called_at, gap = at - prevAt > 2.5 * this.sampleMs(prevAt - c.called_at) ? 1 : 0;
    let top: number | null = null;
    for (const thr of m.danh_sach) {
      if (D(x).lt(thr)) continue;
      const old = this.db.get('SELECT * FROM milestones WHERE call_id=? AND metric=? AND threshold=?', c.id, metric, thr);
      if (!old) {
        this.db.insert('milestones', { call_id: c.id, metric, threshold: thr, status: g.ok ? 'confirmed' : 'pending', reason: g.reason, seen_at: at, after_at: prevAt, confirmed_at: g.ok ? at : null, x_value: x, obs_id: row.id, gap });
        if (g.ok) top = thr;
      } else if (old.status !== 'confirmed' && g.ok) { this.db.update('milestones', old.id, { status: 'confirmed', reason: null, confirmed_at: at, x_value: x, obs_id: row.id }); top = thr; }
    }
    if (top === null || !notify || !(metric === 'price' ? m.gui_theo_gia : m.gui_theo_von_hoa)) return;
    const label = metric === 'price' ? 'giá' : 'vốn hóa', from = metric === 'price' ? c.price_usd : c.mcap_usd, now = metric === 'price' ? row.price_usd : row.mcap_usd;
    this.queue(`ms:${c.id}:${metric}:${top}`, 'moc_x', c.id, `<b>${html(t.symbol)} đạt x${top} theo ${label}</b>\nHiện tại ${fmtX(x)}: ${fmtUsd(from)} lúc call, nay ${fmtUsd(now)}\nCall lúc ${fmtTime(c.called_at, this.cfg.hien_thi.mui_gio)}\nQuan sát lúc ${fmtTime(at, this.cfg.hien_thi.mui_gio)}${gap ? `\nDữ liệu gián đoạn: mốc nằm trong khoảng từ ${fmtTime(prevAt, this.cfg.hien_thi.mui_gio)}` : ''}`, row.received_at, top >= 10);
  }

  private drops(c: Row, s: Row, row: Row, t: Row, notify: boolean): void {
    for (const [kind, pct, levels, base] of [['giam_tu_call', s.dd_call_pct, this.cfg.sut_giam.tu_call_phan_tram, 'giá lúc call'], ['giam_tu_dinh', s.dd_peak_pct, this.cfg.sut_giam.tu_dinh_phan_tram, 'đỉnh giá sau call']] as const) {
      if (pct == null) continue;
      let top: number | null = null;
      for (const l of levels) if (D(pct).lte(-l) && this.flag(c.id, kind, l, 'confirmed', row.observed_at, { obsId: row.id, detail: `${D(pct).toFixed(1)}% so với ${base}` })) top = l;
      if (top !== null && notify) this.queue(`drop:${c.id}:${kind}:${top}`, 'sut_giam', c.id, `<b>${html(t.symbol)} giảm ${D(pct).abs().toFixed(0)}% so với ${base}</b>\n${fmtUsd(kind === 'giam_tu_call' ? c.price_usd : s.peak_price)} xuống ${fmtUsd(row.price_usd)}\nSo với call: ${D(s.dd_call_pct).toFixed(0)}% · so với đỉnh: ${D(s.dd_peak_pct ?? 0).toFixed(0)}%`, row.received_at, top === Math.max(...levels));
    }
  }

  /** Trả về true khi cờ mới xuất hiện hoặc được nâng từ chờ xác minh lên xác nhận. */
  flag(callId: number, kind: string, level: number, status: string, at: number, o: { obsId?: number; eventId?: number; detail?: string } = {}): boolean {
    const old = this.db.get('SELECT * FROM call_flags WHERE call_id=? AND kind=? AND level=?', callId, kind, level);
    if (!old) { this.db.insert('call_flags', { call_id: callId, kind, level, status, at, obs_id: o.obsId, event_id: o.eventId, detail: o.detail }); return true; }
    if (old.status !== 'confirmed' && status === 'confirmed') { this.db.update('call_flags', old.id, { status, at, obs_id: o.obsId, event_id: o.eventId, detail: o.detail }); return true; }
    return false;
  }

  /** Dựng lại trạng thái từ quan sát còn hiệu lực. Không gửi tin và không động vào baseline. */
  recompute(callId: number): void {
    this.db.tx(() => {
      const c = this.db.get('SELECT * FROM calls WHERE id=?', callId)!;
      this.initState(c);
      const sent = this.db.all('SELECT metric, threshold, confirmed_at FROM milestones WHERE call_id=? AND status=?', callId, 'confirmed');
      this.db.run('DELETE FROM milestones WHERE call_id=?', callId);
      this.db.run("DELETE FROM call_flags WHERE call_id=? AND obs_id IS NOT NULL", callId);
      for (const o of this.db.all('SELECT * FROM observations WHERE token_id=? AND reverted=0 AND observed_at>=? AND observed_at<=? ORDER BY observed_at, id', c.token_id, c.called_at, c.expires_at)) this.fold(c, o, false);
      for (const m of sent) if (!this.db.get('SELECT 1 FROM milestones WHERE call_id=? AND metric=? AND threshold=?', callId, m.metric, m.threshold))
        this.db.insert('milestones', { call_id: callId, metric: m.metric, threshold: m.threshold, status: 'revoked', reason: 'Bằng chứng đã bị thu hồi khi tính lại', seen_at: m.confirmed_at, x_value: '0' });
    });
  }

  /** Đóng call hết hạn dù không còn dữ liệu mới. */
  expire(now: number): number {
    return this.db.tx(() => {
      const cs = this.db.all('SELECT * FROM calls WHERE closed_at IS NULL AND expires_at<?', now);
      for (const c of cs) { this.closeWindows(c, now); this.db.update('calls', c.id, { closed_at: c.expires_at }); }
      return cs.length;
    });
  }

  queue(dedupe: string, grp: keyof Config['canh_bao'], callId: number | null, body: string, at: number, important = false): void {
    const a = this.cfg.canh_bao, on = this.telegramOn && a[grp] === true && (!a.che_do_it_tin || important);
    if (!on && ['token_moi', 'chuyen_dex', 'ca_voi', 'phi'].includes(grp)) return; // sự kiện gốc đã có trong chain_events
    // Dòng tắt vẫn được lưu để bật lại Telegram không làm bung tin cũ.
    this.db.insert('outbox', { dedupe, grp, call_id: callId, body, status: on ? 'pending' : 'off', next_at: at, created_at: at }, 'OR IGNORE');
  }

  callCard(c: Row, t: Row, reasons: Row[]): string {
    const p = c.pool_id ? this.db.get('SELECT * FROM pools WHERE id=?', c.pool_id) : undefined, tz = this.cfg.hien_thi.mui_gio;
    return [`<b>${html(t.symbol)}</b> · ${html(t.name)}`, `Mạng ${t.chain}${t.launchpad ? ` · ${html(t.launchpad)}` : ''}`, `Token <code>${html(t.address)}</code>`, p ? `Pool ${html(p.dex)} <code>${html(p.address)}</code>` : 'Pool: chờ xác minh',
      `Call lúc ${fmtTime(c.called_at, tz)}`, `Giá ${fmtUsd(c.price_usd)} · Vốn hóa ${fmtUsd(c.mcap_usd)} · Thanh khoản ${fmtUsd(c.liq_usd)}`,
      `Lý do: ${reasons.filter(r => r.dat && r.gia_tri !== null && r.ten !== 'Giá').map(r => `${html(r.ten)} ${r.don_vi === 'USD' ? fmtUsd(r.gia_tri) : D(r.gia_tri).toDecimalPlaces(1).toString() + (r.don_vi === '%' ? '%' : r.don_vi ? ' ' + r.don_vi : '')}`).filter((x, i, a) => a.indexOf(x) === i).join(', ')}`,
      `<a href="${explorer(t.chain, 'token', t.address)}">Đối chiếu trên explorer</a> · <a href="https://dexscreener.com/${t.chain}/${p?.address ?? t.address}">DEX Screener</a>`].join('\n');
  }
}

export function explorer(chain: string, kind: 'token' | 'tx' | 'address', v: string): string {
  const b = chain === 'solana' ? 'https://solscan.io' : chain === 'bsc' ? 'https://bscscan.com' : 'https://basescan.org';
  return chain === 'solana' && kind === 'address' ? `${b}/account/${v}` : `${b}/${kind}/${v}`;
}
export { num };
