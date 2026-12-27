import { Decimal } from 'decimal.js';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

Decimal.set({ precision: 50, toExpNeg: -60, toExpPos: 60 });
export { Decimal };
export type Num = string | null;

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.RADAR_DATA ?? path.join(ROOT, 'data');
export const ENV_FILE = process.env.RADAR_ENV ?? path.join(ROOT, '.env');
/** Mọi khóa lấy từ .env, trừ cổng web. */
export const KHOA_ENV = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'SOLANA_RPC_URL', 'SOLANA_WS_URL', 'AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL', 'ONLINE_URL', 'ONLINE_KEY', 'ONLINE_MAT_KHAU'];
/** Đọc lại .env sau khi một tiến trình khác vừa đổi nó. */
export function napEnv(): void { const e = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {}; for (const k of KHOA_ENV) if (e[k]) process.env[k] = e[k]; else delete process.env[k]; }
export function loadEnv(): void { if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE); }

/** Chuyển dữ liệu ngoài thành chuỗi thập phân; giá trị rỗng, vô hạn hoặc không phải số thành null. */
export function num(v: unknown): Num {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  try { const d = new Decimal(v as Decimal.Value); return d.isFinite() ? d.toFixed() : null; } catch { return null; }
}
export const D = (v: Decimal.Value) => new Decimal(v);
export const pos = (v: Num): v is string => v !== null && D(v).gt(0);
export const ratio = (a: Num, b: Num): Num => (a !== null && pos(b) ? D(a).div(b).toFixed() : null);

export const CHAINS = ['solana', 'bsc', 'base'] as const;
export type Chain = (typeof CHAINS)[number];
export const isChain = (v: unknown): v is Chain => CHAINS.includes(v as Chain);

// --- Keccak-256 cho địa chỉ EVM dạng EIP-55 ---
const RC = [1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n, 0x8000000000008009n, 0x8an, 0x88n, 0x80008009n, 0x8000000an, 0x8000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x80000001n, 0x8000000080008008n];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const M64 = (1n << 64n) - 1n;
const rol = (x: bigint, n: number) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M64);
export function keccak256(input: Uint8Array): Buffer {
  const rate = 136, padded = Buffer.alloc((Math.floor(input.length / rate) + 1) * rate);
  padded.set(input); padded[input.length]! ^= 1; padded[padded.length - 1]! ^= 0x80;
  let a: bigint[] = Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) a[i] = a[i]! ^ padded.readBigUInt64LE(off + i * 8);
    for (const rc of RC) {
      const c = [0, 1, 2, 3, 4].map(x => a[x]! ^ a[x + 5]! ^ a[x + 10]! ^ a[x + 15]! ^ a[x + 20]!);
      a = a.map((v, i) => v ^ c[(i + 4) % 5]! ^ rol(c[(i + 1) % 5]!, 1));
      const b: bigint[] = Array(25).fill(0n);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rol(a[x + 5 * y]!, ROT[x + 5 * y]!);
      a = b.map((v, i) => { const y = i - (i % 5); return v ^ (~b[y + ((i + 1) % 5)]! & M64 & b[y + ((i + 2) % 5)]!); });
      a[0] = a[0]! ^ rc;
    }
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(a[i]!, i * 8);
  return out;
}
export function checksum(addr: string): string {
  const low = addr.toLowerCase().slice(2), h = keccak256(Buffer.from(low)).toString('hex');
  return '0x' + [...low].map((c, i) => (parseInt(h[i]!, 16) >= 8 ? c.toUpperCase() : c)).join('');
}

export type Addr = { key: string; display: string };
/** Solana phân biệt hoa/thường; EVM so khớp chữ thường và hiển thị EIP-55. Pool Uniswap v4 là mã 32 byte. */
export function normAddr(chain: Chain, raw: string): Addr {
  const s = String(raw).trim();
  if (chain === 'solana') {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) throw new Error(`Địa chỉ Solana không hợp lệ: ${s.slice(0, 60)}`);
    return { key: s, display: s };
  }
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return { key: s.toLowerCase(), display: checksum(s) };
  if (/^0x[0-9a-fA-F]{64}$/.test(s)) return { key: s.toLowerCase(), display: s.toLowerCase() };
  // Pool nội bộ của Four.meme trên DEX Screener có dạng 0x…:4meme.
  const m = s.match(/^(0x[0-9a-fA-F]{40})(:[a-z0-9]{1,20})$/); if (m) return { key: s.toLowerCase(), display: checksum(m[1]!) + m[2] };
  throw new Error(`Địa chỉ EVM không hợp lệ: ${s.slice(0, 80)}`);
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function b58encode(b: Uint8Array): string {
  let n = BigInt('0x' + (Buffer.from(b).toString('hex') || '0')), s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x !== 0) break; s = '1' + s; }
  return s;
}
export function b58decode(s: string): Buffer {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error('base58 sai'); n = n * 58n + BigInt(i); }
  let h = n.toString(16); if (h.length % 2) h = '0' + h;
  let z = 0; while (s[z] === '1') z++;
  return Buffer.concat([Buffer.alloc(z), n === 0n ? Buffer.alloc(0) : Buffer.from(h, 'hex')]);
}

export const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());
export const DAY = 86_400_000, HOUR = 3_600_000, MIN = 60_000;
export const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>(r => {
  if (signal?.aborted) return r();
  const t = setTimeout(done, ms); function done() { clearTimeout(t); signal?.removeEventListener('abort', done); r(); }
  signal?.addEventListener('abort', done);
});

/** Giờ chuẩn: giờ máy đã trừ độ lệch đo từ tiêu đề Date của các nguồn. Đồng hồ máy sai sẽ làm lệch thứ tự giữa sự kiện trên chuỗi và số liệu nhận được. */
const skew: number[] = []; let offset = 0;
export const clock = () => Date.now() + offset;
export const clockOffset = () => offset;
export const setClockOffset = (ms: number) => { offset = Number.isFinite(ms) ? ms : 0; };
export function noteServerDate(h: string | null, sent: number, got: number): void {
  const t = h ? Date.parse(h) : NaN; if (Number.isNaN(t) || got - sent > 5000) return;
  skew.push(t + 500 - (sent + got) / 2); if (skew.length > 15) skew.shift();
  const m = [...skew].sort((a, b) => a - b)[skew.length >> 1]!; if (Math.abs(m) < 2000) offset = 0; else if (Math.abs(m - offset) > 1500) offset = Math.round(m);
}

/** Xóa mọi bí mật đã biết khỏi chuỗi trước khi ghi log hoặc lưu lỗi. */
export function redact(s: string): string {
  let out = s;
  for (const k of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'SOLANA_RPC_URL', 'SOLANA_WS_URL', 'AI_API_KEY', 'ONLINE_KEY', 'ONLINE_MAT_KHAU']) {
    const v = process.env[k]; if (v && v.length > 4) out = out.replaceAll(v, `[ẩn ${k}]`);
  }
  return out.replace(/bot\d+:[\w-]{20,}/g, 'bot[ẩn]').replace(/([?&](?:api[-_]?key|token|key)=)[^&\s"]+/gi, '$1[ẩn]');
}
export const errText = (e: unknown) => redact(e instanceof Error ? e.message + (e.cause instanceof Error ? ` (${e.cause.message})` : '') : String(e)).slice(0, 400);
export const log = (tag: string, ...a: unknown[]) => console.log(`${new Date().toISOString()} [${tag}]`, ...a.map(x => redact(typeof x === 'string' ? x : JSON.stringify(x))));
export const html = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export function fmtTime(ms: number | null, tz = 'Asia/Bangkok'): string {
  if (ms == null) return '—';
  return new Intl.DateTimeFormat('vi-VN', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(ms);
}
export function fmtUsd(v: Num): string {
  if (v === null) return '—';
  const d = D(v), a = d.abs();
  if (a.gte(1e9)) return `$${d.div(1e9).toFixed(2)}B`;
  if (a.gte(1e6)) return `$${d.div(1e6).toFixed(2)}M`;
  if (a.gte(1e3)) return `$${d.div(1e3).toFixed(1)}K`;
  if (a.gte(1)) return `$${d.toFixed(2)}`;
  return d.isZero() ? '$0' : `$${d.toSignificantDigits(4).toFixed()}`;
}
export const fmtX = (v: Num) => (v === null ? '—' : `x${D(v).toDecimalPlaces(D(v).gte(10) ? 1 : 2).toString()}`);
