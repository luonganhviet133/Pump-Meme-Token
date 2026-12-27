import { readFileSync } from 'node:fs';
import { DB, type Row } from './db.ts';
import { Radar, type Stage } from './core.ts';
import { saveCandles, type Candle } from './history.ts';
import { DAY, normAddr, num, type Chain } from './util.ts';

/** Mỗi dòng JSONL là một thao tác. `t` là số phút tính từ mốc gốc, nên cùng tệp phát lại cho cùng kết quả. */
export type Op = Row & { t: number; op: 'token' | 'pool' | 'event' | 'obs' | 'candles' | 'topic' | 'source' | 'gap' | 'revert' | 'watch' };

export function replay(radar: Radar, ops: Op[], base: number): { applied: number; duplicates: number } {
  const db = radar.db; let applied = 0, duplicates = 0;
  const tok = (o: Op) => { const r = radar.token(o.chain as Chain, o.token); if (!r) throw new Error(`Token chưa có: ${o.token}`); return r.id as number; };
  const pool = (o: Op) => { if (!o.pool) return null; const r = db.get('SELECT id FROM pools WHERE chain=? AND addr_key=?', o.chain, normAddr(o.chain, o.pool).key); if (!r) throw new Error(`Pool chưa có: ${o.pool}`); return r.id as number; };
  const step = (o: Op) => {
    const at = base + o.t * 60000, src = (o.source as string) ?? 'mau';
    switch (o.op) {
      case 'token': radar.upsertToken({ chain: o.chain, address: o.token, symbol: o.symbol, name: o.name, decimals: o.decimals ?? 6, launchpad: o.launchpad, creator: o.creator, createdAt: o.created ? at : null, createdRef: o.tx ? `tx:${o.tx}#${o.pos ?? 0}` : o.created ? `nguồn:${src}` : null, stage: o.stage as Stage, progress: num(o.progress), migratedAt: o.migrated ? at : null, migratedRef: o.migrated ? (o.tx ? `tx:${o.tx}#${o.pos ?? 0}` : `nguồn:${src}`) : null, source: src, sourceRef: o.ref, receivedAt: at }); break;
      case 'pool': radar.upsertPool({ tokenId: tok(o), address: o.pool, dex: o.dex, kind: o.kind, quote: o.quote, createdAt: at, verified: !!o.tx, evidence: o.tx ? `tx:${o.tx}#${o.pos ?? 0}` : null, source: src, receivedAt: at }); break;
      case 'event': if (!radar.addEvent({ chain: o.chain, tx: o.tx, pos: String(o.pos ?? 0), type: o.type, tokenId: tok(o), poolId: pool(o), wallet: o.wallet, usd: num(o.usd), slot: o.slot, eventAt: at, receivedAt: at, source: src, commitment: o.commitment ?? 'finalized', data: o.data }).fresh) duplicates++; break;
      case 'obs': if (!radar.addObservation({ tokenId: tok(o), poolId: pool(o), source: src, sourceRef: o.ref, eventId: o.tx ? db.get('SELECT id FROM chain_events WHERE tx=? LIMIT 1', o.tx)?.id : null, observedAt: at, receivedAt: at + (o.delay ?? 0) * 60000, price: num(o.price), mcap: num(o.mcap), mcapDef: o.def ?? 'mau.von_hoa_luu_hanh', fdv: num(o.fdv), liq: num(o.liq), volume: num(o.vol), volumeWindow: o.vol != null ? 'h24' : null, buyers: o.buyers, holders: o.holders, top10: num(o.top10), devPct: num(o.dev), netBuy: num(o.net) }).fresh) duplicates++; break;
      case 'candles': saveCandles(db, pool(o)!, '1d', 'USD', src, (o.rows as [number, ...string[]][]).map(([d, a, b, c, e, v]) => ({ t: base + d * DAY, o: a, h: b, l: c, c: e, v: v ?? null }) as Candle), at); break;
      case 'topic': db.insert('topics', { chain: o.chain, topic_id: o.id, list: o.list, snap_at: at, name: o.name, type: o.type, summary: o.summary, created_at: at, inflow: o.inflow, inflow_1h: o.inflow, token_count: o.tokens.length, tokens: JSON.stringify(o.tokens) }, 'OR IGNORE'); break;
      case 'source': db.insert('source_status', { source: o.name, state: o.state, last_try_at: at, last_ok_at: o.ok === false ? at - 3 * 3600000 : at, last_count: o.count, last_error: o.error, failures: o.failures ?? 0, note: o.note }, 'OR REPLACE'); break;
      case 'gap': db.insert('source_gaps', { source: src, from_at: at, to_at: at + o.minutes * 60000, reason: o.reason, filled: o.filled }); break;
      case 'revert': radar.revertTx(o.chain, o.tx, at); break;
      case 'watch': db.insert('watchlist', { token_id: tok(o), added_at: at, note: o.note }, 'OR IGNORE'); break;
    }
    applied++;
  };
  const sorted = [...ops].sort((a, b) => a.t - b.t);
  for (let i = 0; i < sorted.length; i += 500) db.tx(() => sorted.slice(i, i + 500).forEach(step));
  return { applied, duplicates };
}
export const readOps = (file: string): Op[] => readFileSync(file, 'utf8').split(/\r?\n/).filter(l => l.trim() && !l.startsWith('//')).map(l => JSON.parse(l));
