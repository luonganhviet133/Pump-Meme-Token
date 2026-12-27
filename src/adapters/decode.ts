import type { Row } from '../db.ts';
import { b58encode } from '../util.ts';

export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', PUMP_AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const CPMM = 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C', CLMM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK';
export const NATIVE = '11111111111111111111111111111111';

type T = 'u8' | 'u16' | 'vec34' | 'u64' | 'i64' | 'i128' | 'bool' | 'pubkey' | 'string';
/** Bố cục theo IDL công khai của pump-fun/pump-public-docs. Trường thêm về sau nằm cuối, nên bản ghi ngắn hơn vẫn đọc được phần đầu. */
const L = (s: string): [string, T][] => s.trim().split(/\s+/).map(x => x.split(':') as [string, T]);
const EVENTS: Record<string, { program: string; name: string; f: [string, T][] }> = {
  '27,114,169,77,222,235,99,118': { program: PUMP, name: 'create', f: L('name:string symbol:string uri:string mint:pubkey bonding_curve:pubkey user:pubkey creator:pubkey timestamp:i64 virtual_token_reserves:u64 virtual_sol_reserves:u64 real_token_reserves:u64 token_total_supply:u64 token_program:pubkey is_mayhem_mode:bool is_cashback_enabled:bool quote_mint:pubkey virtual_quote_reserves:u64') },
  '189,219,127,211,78,230,97,238': { program: PUMP, name: 'trade', f: L('mint:pubkey sol_amount:u64 token_amount:u64 is_buy:bool user:pubkey timestamp:i64 virtual_sol_reserves:u64 virtual_token_reserves:u64 real_sol_reserves:u64 real_token_reserves:u64 fee_recipient:pubkey fee_bps:u64 fee:u64 creator:pubkey creator_fee_bps:u64 creator_fee:u64 track_volume:bool unclaimed:u64 claimed:u64 cur_volume:u64 last_update:i64 ix_name:string mayhem_mode:bool cashback_bps:u64 cashback:u64 buyback_bps:u64 buyback_fee:u64 shareholders:vec34 quote_mint:pubkey quote_amount:u64 virtual_quote_reserves:u64 real_quote_reserves:u64') },
  '95,114,97,156,212,46,152,8': { program: PUMP, name: 'complete', f: L('user:pubkey mint:pubkey bonding_curve:pubkey timestamp:i64') },
  '189,233,93,185,92,148,234,148': { program: PUMP, name: 'migrate', f: L('user:pubkey mint:pubkey mint_amount:u64 sol_amount:u64 pool_migration_fee:u64 bonding_curve:pubkey timestamp:i64 pool:pubkey quote_mint:pubkey') },
  '122,2,127,1,14,191,12,175': { program: PUMP, name: 'fee_claim', f: L('timestamp:i64 creator:pubkey creator_fee:u64 quote_mint:pubkey') },
  '165,55,129,112,4,179,202,40': { program: PUMP, name: 'fee_distribute', f: L('timestamp:i64 mint:pubkey bonding_curve:pubkey sharing_config:pubkey admin:pubkey') },
  '177,49,12,210,160,118,167,116': { program: PUMP_AMM, name: 'amm_create', f: L('timestamp:i64 index:u16 creator:pubkey base_mint:pubkey quote_mint:pubkey base_mint_decimals:u8 quote_mint_decimals:u8 base_amount_in:u64 quote_amount_in:u64 pool_base_amount:u64 pool_quote_amount:u64 minimum_liquidity:u64 initial_liquidity:u64 lp_token_amount_out:u64 pool_bump:u8 pool:pubkey') },
  '103,244,82,31,44,245,119,119': { program: PUMP_AMM, name: 'amm_buy', f: L('timestamp:i64 base_amount:u64 max_quote:u64 user_base:u64 user_quote:u64 pool_base:u64 pool_quote:u64 quote_amount:u64 lp_bps:u64 lp_fee:u64 protocol_bps:u64 protocol_fee:u64 quote_with_lp:u64 user_quote_amount:u64 pool:pubkey user:pubkey user_base_ata:pubkey user_quote_ata:pubkey fee_recipient:pubkey fee_recipient_ata:pubkey coin_creator:pubkey cc_bps:u64 cc_fee:u64 track_volume:bool unclaimed:u64 claimed:u64 cur_volume:u64 last_update:i64 min_base:u64 ix_name:string cashback_bps:u64 cashback:u64 buyback_bps:u64 buyback_fee:u64 virtual_quote_reserves:i128 can_boost:bool base_supply:u64') },
  '62,47,55,10,165,3,220,42': { program: PUMP_AMM, name: 'amm_sell', f: L('timestamp:i64 base_amount:u64 min_quote:u64 user_base:u64 user_quote:u64 pool_base:u64 pool_quote:u64 quote_amount:u64 lp_bps:u64 lp_fee:u64 protocol_bps:u64 protocol_fee:u64 quote_no_lp:u64 user_quote_amount:u64 pool:pubkey user:pubkey user_base_ata:pubkey user_quote_ata:pubkey fee_recipient:pubkey fee_recipient_ata:pubkey coin_creator:pubkey cc_bps:u64 cc_fee:u64 cashback_bps:u64 cashback:u64 buyback_bps:u64 buyback_fee:u64 virtual_quote_reserves:i128 can_boost:bool base_supply:u64') },
  '232,245,194,238,234,218,58,89': { program: PUMP_AMM, name: 'amm_fee_claim', f: L('timestamp:i64 creator:pubkey creator_fee:u64') },
};

export function decodeEvent(program: string, b: Buffer): { name: string; data: Row } | null {
  const e = EVENTS[[...b.subarray(0, 8)].join(',')]; if (!e || e.program !== program) return null;
  const d: Row = {}; let o = 8;
  for (const [k, t] of e.f) {
    const need = t === 'pubkey' ? 32 : t === 'i128' ? 16 : t === 'u16' ? 2 : t === 'u8' || t === 'bool' ? 1 : t === 'string' || t === 'vec34' ? 4 : 8;
    if (o + need > b.length) break;
    if (t === 'pubkey') d[k] = b58encode(b.subarray(o, o + 32));
    else if (t === 'u64') d[k] = b.readBigUInt64LE(o).toString();
    else if (t === 'i64') d[k] = Number(b.readBigInt64LE(o));
    else if (t === 'i128') d[k] = ((b.readBigInt64LE(o + 8) << 64n) + b.readBigUInt64LE(o)).toString();
    else if (t === 'u16') d[k] = b.readUInt16LE(o);
    else if (t === 'u8') d[k] = b[o];
    else if (t === 'bool') d[k] = b[o] === 1;
    else if (t === 'vec34') { const n = b.readUInt32LE(o); if (o + 4 + n * 34 > b.length) break; o += n * 34; }
    else { const n = b.readUInt32LE(o); if (o + 4 + n > b.length) break; d[k] = b.subarray(o + 4, o + 4 + n).toString('utf8'); o += n; }
    o += need;
  }
  return { name: e.name, data: d };
}

/** Đọc sự kiện từ log, theo ngăn xếp gọi chương trình để chương trình lạ không giả được sự kiện Pump. */
export function parseLogs(logs: string[]): { events: { name: string; data: Row; pos: string; program: string }[]; truncated: boolean } {
  const stack: string[] = [], events: { name: string; data: Row; pos: string; program: string }[] = []; let truncated = false;
  logs.forEach((l, i) => {
    let m: RegExpMatchArray | null;
    if ((m = l.match(/^Program (\w+) invoke \[(\d+)\]$/))) { stack.length = Number(m[2]) - 1; stack.push(m[1]!); }
    else if (/^Program \w+ (success|failed)/.test(l)) stack.pop();
    else if (l.startsWith('Program data: ')) { const p = stack.at(-1); if (p === PUMP || p === PUMP_AMM) { const e = decodeEvent(p, Buffer.from(l.slice(14).split(' ')[0]!, 'base64')); if (e) events.push({ ...e, pos: `log${i}`, program: p }); } }
    else if (l.startsWith('Log truncated')) truncated = true;
  });
  return { events, truncated };
}

const CP_INIT: Record<string, { pool: number; m0: number; m1: number; creator: number; name: string }> = {
  '175,175,109,31,13,152,155,237': { creator: 0, pool: 3, m0: 4, m1: 5, name: 'initialize' },
  '67,153,175,39,218,16,38,32': { creator: 0, pool: 3, m0: 4, m1: 5, name: 'initialize_v2' },
  '63,55,254,65,49,178,89,121': { creator: 1, pool: 4, m0: 5, m1: 6, name: 'initialize_with_permission' },
};
/** Mọi khóa tài khoản theo đúng thứ tự: tĩnh, rồi bảng tra ghi được, rồi bảng tra chỉ đọc. */
export function txInstructions(tx: Row): { pos: string; program: string; accounts: string[]; data: string }[] {
  const msg = tx.transaction.message, st = (msg.accountKeys ?? []).map((k: any) => (typeof k === 'string' ? k : k.pubkey)), la = tx.meta?.loadedAddresses, keys: string[] = [...st, ...(la?.writable ?? []), ...(la?.readonly ?? [])];
  const conv = (ix: Row, pos: string) => ({ pos, program: ix.programId ?? keys[ix.programIdIndex]!, accounts: (ix.accounts ?? []).map((a: number | string) => (typeof a === 'string' ? a : keys[a]!)), data: ix.data ?? '' });
  return [...(msg.instructions ?? []).map((ix: Row, i: number) => conv(ix, `ix${i}`)), ...(tx.meta?.innerInstructions ?? []).flatMap((g: Row) => g.instructions.map((ix: Row, j: number) => conv(ix, `ix${g.index}.${j}`)))];
}
export function cpmmInit(ix: { program: string; accounts: string[]; data: Buffer }): { pool: string; mint0: string; mint1: string; creator: string; name: string } | null {
  if (ix.program !== CPMM) return null;
  const d = CP_INIT[[...ix.data.subarray(0, 8)].join(',')]; if (!d || ix.accounts.length < 19) return null;
  return { pool: ix.accounts[d.pool]!, mint0: ix.accounts[d.m0]!, mint1: ix.accounts[d.m1]!, creator: ix.accounts[d.creator]!, name: d.name };
}
