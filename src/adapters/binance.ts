import type { Radar, Stage } from '../core.ts';
import type { Row } from '../db.ts';
import { D, clock, errText, num, type Chain } from '../util.ts';
import { HttpError, Limiter, Monitor, fetchJson } from './http.ts';

export const BINANCE_CHAIN: Record<Chain, string> = { solana: 'CT_501', bsc: '56', base: '8453' };
export const RANK: [Stage, number][] = [['moi', 10], ['sap_chuyen', 20], ['da_chuyen', 30]];
export const PROTOCOL: Record<number, string> = { 1001: 'Pump.fun', 1004: 'LaunchLab', 1005: 'Raydium AMM', 1006: 'Raydium CPMM', 1007: 'Raydium CLMM', 1008: 'Bonk', 2001: 'Four.meme', 2002: 'Flap', 2004: 'Open Four', 3001: 'Clanker', 3011: 'Flap' };
const BASE = 'https://web3.binance.com/bapi/defi';
export const MEME_URL = `${BASE}/v1/public/wallet-direct/buw/wallet/market/token/pulse/rank/list/ai`;
export const TOPIC_URL = `${BASE}/v2/public/wallet-direct/buw/wallet/market/token/social-rush/rank/list/ai`;
const limiter = new Limiter(2000);

function unwrap(j: Row): Row[] {
  if (j?.code !== '000000') throw new HttpError(j?.code === '100004' ? 429 : 502, `Binance trả mã ${j?.code}: ${j?.message ?? ''}`, j?.code === '100004' ? 60000 : null);
  if (j.data != null && !Array.isArray(j.data)) throw new Error('Binance đổi cấu trúc trả về');
  return j.data ?? [];
}
export const fetchMemeRush = async (chain: Chain, rankType: number, protocol: number[], signal?: AbortSignal) => unwrap(await fetchJson(MEME_URL, { method: 'POST', body: { chainId: BINANCE_CHAIN[chain], rankType, limit: 100, ...(protocol.length && { protocol }) }, limiter, signal }));
export const fetchTopics = async (chain: Chain, rankType: number, signal?: AbortSignal) => unwrap(await fetchJson(`${TOPIC_URL}?chainId=${BINANCE_CHAIN[chain]}&rankType=${rankType}&sort=10&asc=false`, { limiter, signal }));

const ms = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null), int = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));

/** Nạp một danh sách. Quan sát chưa tạo call ngay: trả về các ID để bộ thu thập đối chiếu DEX Screener trước. */
export function ingestMemeRush(radar: Radar, chain: Chain, stage: Stage, rows: Row[], now: number): { tokenId: number; obsId: number }[] {
  const out: { tokenId: number; obsId: number }[] = [];
  for (const r of rows) {
    if (r.chainId !== BINANCE_CHAIN[chain]) continue;
    try {
      radar.db.tx(() => {
        const migrated = r.migrateStatus === 1;
        const tokenId = radar.upsertToken({
          chain, address: r.contractAddress, symbol: r.symbol, name: r.name, decimals: int(r.decimals), launchpad: PROTOCOL[r.protocol] ?? (r.protocol ? `Mã ${r.protocol}` : null), creator: r.devAddress || null,
          createdAt: ms(r.createTime), createdRef: 'nguồn:memerush', stage: migrated ? 'da_chuyen' : stage, progress: num(r.progress), migratedAt: migrated ? ms(r.migrateTime) : null, migratedRef: migrated ? 'nguồn:memerush' : null,
          source: 'memerush', sourceRef: `rankType=${RANK.find(x => x[0] === stage)![1]}`, receivedAt: now, extra: { protocol: r.protocol, dev_migrate: r.devMigrateCount, social: { website: r.socials?.website, twitter: r.socials?.twitter, telegram: r.socials?.telegram } },
        });
        const dev = r.devPosition === 2 ? 'nguồn báo ví dev không còn nắm giữ' : r.devSellPercent != null && Number(r.devSellPercent) > 0 ? `nguồn báo ví dev đã giảm ${D(r.devSellPercent).toFixed(1)}%` : null;
        const o = radar.addObservation({
          tokenId, source: 'memerush', sourceRef: `${chain}/${stage}`, observedAt: now, receivedAt: now, price: num(r.price), mcap: num(r.marketCap), mcapDef: 'binance_web3.marketCap', fdv: null, liq: num(r.liquidity), volume: num(r.volume), volumeWindow: r.volume != null ? 'h24' : null,
          txns: int(r.count), buys: int(r.countBuy), sells: int(r.countSell), buyers: null, holders: int(r.holders), top10: num(r.holdersTop10Percent), devPct: num(r.holdersDevPercent), netBuy: num(r.netBuy), devState: dev,
          missing: { fdv_usd: 'Meme Rush không trả FDV', buyers: 'Meme Rush chỉ có số lệnh mua', observed_at: 'Nguồn không ghi thời điểm số liệu; dùng thời điểm nhận' }, hold: true,
        });
        if (o.fresh) out.push({ tokenId, obsId: o.id });
      });
    } catch (e) { radar.db.insert('source_gaps', { source: `memerush:${chain}`, from_at: now, to_at: now, reason: `Bỏ một bản ghi lỗi: ${errText(e)}` }); }
  }
  return out;
}

export function ingestTopics(radar: Radar, chain: Chain, list: string, rows: Row[], now: number): void {
  radar.db.tx(() => {
    for (const r of rows) radar.db.insert('topics', {
      chain, topic_id: String(r.topicId), list, snap_at: now, name: r.name?.topicNameEn ?? r.name?.topicNameCn, type: r.type, summary: r.aiSummary?.aiSummaryEn, link: r.topicLink, created_at: ms(r.createTime), inflow: num(r.topicNetInflow), inflow_1h: num(r.topicNetInflow1h), inflow_ath: num(r.topicNetInflowAth), token_count: int(r.tokenSize),
      tokens: JSON.stringify((r.tokenList ?? []).slice(0, 20).map((t: Row) => ({ chain, address: t.contractAddress, symbol: String(t.symbol ?? '').slice(0, 60), inflow: num(t.netInflow), inflow_1h: num(t.netInflow1h), mcap: num(t.marketCap), liq: num(t.liquidity), holders: int(t.holders) }))),
    }, 'OR IGNORE');
  });
}

const seen = new Map<string, Set<string>>();
export async function pollMemeRush(radar: Radar, mon: Monitor, signal: AbortSignal, onCandidates: (c: { tokenId: number; obsId: number }[], chain: Chain) => Promise<void>): Promise<void> {
  const cfg = radar.cfg, every = cfg.meme_rush.chu_ky_giay * 1000;
  for (const chain of ['solana', 'bsc', 'base'] as Chain[]) for (const [stage, rank] of RANK) {
    const src = `memerush:${chain}:${stage}`;
    if (signal.aborted) return;
    if (!cfg.nguon.memerush || !cfg.mang[chain]) { mon.set(src, 'tat', { note: 'Tắt trong cấu hình', last_error: null }); continue; }
    const st = radar.db.get('SELECT retry_at FROM source_status WHERE source=?', src); if (st?.retry_at > clock()) continue;
    try {
      const rows = await fetchMemeRush(chain, rank, cfg.meme_rush[`protocol_${chain}`], signal), now = clock();
      const got = ingestMemeRush(radar, chain, stage, rows, now), ids = new Set(rows.map(r => String(r.contractAddress))), old = seen.get(src);
      if (rows.length >= 100 && old && ![...ids].some(x => old.has(x))) mon.gap(src, radar.db.get('SELECT last_ok_at a FROM source_status WHERE source=?', src)?.a ?? now, now, 'Danh sách đầy 100 dòng và không giao với lượt trước: có thể đã sót token');
      seen.set(src, ids); mon.ok(src, rows.length, { expectMs: every, note: rows.length >= 100 ? 'Danh sách đầy 100 dòng; nguồn không có trang kế tiếp' : undefined });
      if (got.length) await onCandidates(got, chain);
    } catch (e) { if (!signal.aborted) mon.fail(src, e); }
  }
}
export async function pollTopics(radar: Radar, mon: Monitor, signal: AbortSignal): Promise<void> {
  mon.set('topicrush:base', 'khong_ho_tro', { note: 'Topic Rush chỉ hỗ trợ Solana và BSC' });
  for (const chain of ['solana', 'bsc'] as Chain[]) {
    const src = `topicrush:${chain}`;
    if (!radar.cfg.nguon.topicrush || !radar.cfg.mang[chain]) { mon.set(src, 'tat', { note: 'Tắt trong cấu hình' }); continue; }
    try { let n = 0; const now = clock(); for (const [list, rank] of [['moi_nhat', 10], ['dang_len', 20]] as const) { const rows = await fetchTopics(chain, rank, signal); ingestTopics(radar, chain, list, rows, now); n += rows.length; } mon.ok(src, n, { expectMs: 600000 }); }
    catch (e) { if (!signal.aborted) mon.fail(src, e); }
  }
}
