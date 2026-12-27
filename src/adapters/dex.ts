import type { Radar } from '../core.ts';
import type { Row } from '../db.ts';
import { saveCandles, lastClosedDay, type Candle } from '../history.ts';
import { D, DAY, clock, normAddr, num, type Chain, type Num } from '../util.ts';
import { Limiter, fetchJson } from './http.ts';

export const DEX_URL = 'https://api.dexscreener.com';
const limiter = new Limiter(260), gecko = new Limiter(7000);
export const WSOL = 'So11111111111111111111111111111111111111112';
const BONDING = new Set(['pumpfun', 'fourmeme', 'flapsh', 'meteoradbc', 'launchlab', 'moonshot', 'letsbonk']);

/** Tối đa 30 địa chỉ một lượt; API này trả cặp chính của mỗi token. */
export const fetchTokens = async (chain: Chain, addrs: string[], signal?: AbortSignal): Promise<Row[]> => { const j = await fetchJson(`${DEX_URL}/tokens/v1/${chain}/${addrs.join(',')}`, { limiter, signal }); if (!Array.isArray(j)) throw new Error('DEX Screener đổi cấu trúc trả về'); return j; };
export const fetchPairs = async (chain: Chain, addr: string, signal?: AbortSignal): Promise<Row[]> => { const j = await fetchJson(`${DEX_URL}/token-pairs/v1/${chain}/${addr}`, { limiter, signal }); if (!Array.isArray(j)) throw new Error('DEX Screener đổi cấu trúc trả về'); return j; };

/** Thanh khoản đáng tin: không quá hai lần giá trị phía quote, để pool một phía không trông như pool sâu. */
export function credibleLiquidity(p: Row): Num {
  const usd = num(p.liquidity?.usd), q = num(p.liquidity?.quote), pu = num(p.priceUsd), pn = num(p.priceNative);
  if (usd === null) return null;
  if (q === null || pu === null || pn === null || D(pn).isZero()) return usd;
  const two = D(q).times(D(pu).div(pn)).times(2); return D(usd).lt(two) ? usd : two.toFixed();
}
export const dexName = (p: Row): string => { const l = (p.labels ?? []).map((x: string) => x.toLowerCase()); return p.dexId === 'raydium' ? (l.includes('clmm') ? 'raydium-clmm' : l.includes('cpmm') ? 'raydium-cpmm' : 'raydium') : l.length && /^v\d/.test(l[0]) ? `${p.dexId}-${l[0]}` : String(p.dexId); };

export function ingestPair(radar: Radar, chain: Chain, tokenId: number, p: Row, now: number): { obsId: number; callId: number | null } | null {
  const t = radar.db.get('SELECT * FROM tokens WHERE id=?', tokenId)!;
  // Xác nhận mạng và token cơ sở; cặp mà token chỉ là quote có giá của token khác.
  if (p.chainId !== chain || normAddr(chain, p.baseToken?.address ?? '').key !== t.addr_key || num(p.priceUsd) === null) return null;
  return radar.db.tx(() => {
    if (!t.symbol || !t.name) radar.db.update('tokens', tokenId, { symbol: t.symbol ?? String(p.baseToken.symbol ?? '').slice(0, 120), name: t.name ?? String(p.baseToken.name ?? '').slice(0, 120) });
    const dex = dexName(p), kind = BONDING.has(p.dexId) ? 'bonding' : dex.includes('clmm') || dex.includes('v3') || dex.includes('v4') ? 'clmm' : 'amm';
    const poolId = radar.upsertPool({ tokenId, address: p.pairAddress, dex, kind, quote: p.quoteToken?.symbol, createdAt: typeof p.pairCreatedAt === 'number' ? p.pairCreatedAt : null, source: 'dexscreener', receivedAt: now });
    const fx = num(p.priceNative) && D(p.priceNative).gt(0) ? D(p.priceUsd).div(p.priceNative).toFixed(8) : null, tx = p.txns?.h24;
    const o = radar.addObservation({
      tokenId, poolId, source: 'dexscreener', sourceRef: p.url, observedAt: now, receivedAt: now, price: num(p.priceUsd), mcap: num(p.marketCap), mcapDef: 'dexscreener.marketCap', fdv: num(p.fdv), liq: num(p.liquidity?.usd), liqOk: credibleLiquidity(p),
      volume: num(p.volume?.h24), volumeWindow: p.volume?.h24 != null ? 'h24' : null, buys: tx?.buys, sells: tx?.sells, txns: tx ? (tx.buys ?? 0) + (tx.sells ?? 0) : null, fxRate: fx, fxPair: fx ? `${p.quoteToken?.symbol}/USD` : null,
      missing: { observed_at: 'Nguồn không ghi thời điểm số liệu; dùng thời điểm nhận', ...(p.marketCap == null && { mcap_usd: 'DEX Screener không có vốn hóa; không thay bằng FDV' }), ...(p.liquidity?.usd == null && { liq_usd: kind === 'bonding' ? 'DEX Screener không trả thanh khoản bonding curve' : 'nguồn không cung cấp' }) },
    });
    return { obsId: o.id, callId: o.callId };
  });
}

/** Lấy cặp cho nhiều token; trả về token nào nguồn không có. */
export async function refresh(radar: Radar, chain: Chain, ids: number[], full: boolean, signal?: AbortSignal): Promise<{ got: number; none: number[] }> {
  const rows = ids.map(id => radar.db.get('SELECT id, address, addr_key FROM tokens WHERE id=?', id)!), by = new Map(rows.map(r => [r.addr_key as string, r.id as number])), hit = new Set<number>();
  const take = (ps: Row[]) => { const now = clock(); for (const p of ps) { const id = by.get(normAddr(chain, p.baseToken?.address ?? '').key); if (id === undefined) continue; try { if (ingestPair(radar, chain, id, p, now)) hit.add(id); } catch (e) { radar.db.insert('source_gaps', { source: 'dexscreener', from_at: now, to_at: now, reason: `Bỏ một cặp: ${(e as Error).message}` }); } } };
  if (full) for (const r of rows) take(await fetchPairs(chain, r.address, signal));
  else for (let i = 0; i < rows.length; i += 30) take(await fetchTokens(chain, rows.slice(i, i + 30).map(r => r.address), signal));
  return { got: hit.size, none: ids.filter(i => !hit.has(i)) };
}

export async function solPrice(signal?: AbortSignal): Promise<string> {
  const ps = (await fetchTokens('solana', [WSOL], signal)).filter(p => p.baseToken?.address === WSOL && ['USDC', 'USDT'].includes(p.quoteToken?.symbol) && num(p.priceUsd));
  const best = ps.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
  if (best) return num(best.priceUsd)!;
  const all = (await fetchPairs('solana', WSOL, signal)).filter(p => p.baseToken?.address === WSOL && ['USDC', 'USDT'].includes(p.quoteToken?.symbol)).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
  if (!all) throw new Error('Không lấy được giá SOL/USD'); return num(all.priceUsd)!;
}

// ---- GeckoTerminal: nến ngày và pool Raydium mới ----
export const GECKO_URL = 'https://api.geckoterminal.com/api/v2';
/** Token đang được giao dịch nhiều nhất 24 giờ qua, gồm cả token đã nhiều ngày tuổi. */
export const xuHuong = (signal?: AbortSignal) => (chain: Chain, trang: number): Promise<Row> => fetchJson(`${GECKO_URL}/networks/${chain}/trending_pools?page=${trang}&duration=24h&include=base_token`, { headers: { accept: 'application/json' }, limiter: gecko, signal, tries: 2 }) as Promise<Row>;
const G = { accept: 'application/json;version=20230203' };
export async function fetchDaily(chain: Chain, pool: string, token: string, limit = 180, signal?: AbortSignal): Promise<Candle[]> {
  const j = await fetchJson(`${GECKO_URL}/networks/${chain}/pools/${pool}/ohlcv/day?aggregate=1&limit=${limit}&currency=usd&token=${token}`, { headers: G, limiter: gecko, signal });
  const a = j?.data?.attributes?.ohlcv_list; if (!Array.isArray(a)) throw new Error('GeckoTerminal đổi cấu trúc trả về');
  const last = lastClosedDay(clock());
  return a.map((k: number[]) => ({ t: k[0]! * 1000, o: num(k[1])!, h: num(k[2])!, l: num(k[3])!, c: num(k[4])!, v: num(k[5]) })).filter((k: Candle) => k.t <= last && k.t % DAY === 0).sort((x: Candle, y: Candle) => x.t - y.t);
}
export async function backfillDaily(radar: Radar, poolId: number, signal?: AbortSignal): Promise<{ saved: number; rejected: number; earliest: number | null }> {
  const p = radar.db.get('SELECT p.*, t.address token FROM pools p JOIN tokens t ON t.id=p.token_id WHERE p.id=?', poolId); if (!p) throw new Error('Không có pool này');
  const ks = await fetchDaily(p.chain, p.address, p.token, 180, signal), r = saveCandles(radar.db, poolId, '1d', 'USD', 'geckoterminal', ks, clock());
  return { ...r, earliest: ks[0]?.t ?? null };
}
export async function fetchNewRaydium(signal?: AbortSignal): Promise<{ pool: string; base: string; dex: string; createdAt: number | null }[]> {
  const j = await fetchJson(`${GECKO_URL}/networks/solana/new_pools?page=1`, { headers: G, limiter: gecko, signal }); if (!Array.isArray(j?.data)) throw new Error('GeckoTerminal đổi cấu trúc trả về');
  return j.data.filter((p: Row) => /^raydium/.test(p.relationships?.dex?.data?.id ?? '')).map((p: Row) => ({ pool: p.attributes.address, base: String(p.relationships.base_token.data.id).replace(/^solana_/, ''), dex: p.relationships.dex.data.id, createdAt: Date.parse(p.attributes.pool_created_at) || null }));
}
