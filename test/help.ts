import './env.ts';
import { DB, type Row } from '../src/db.ts';
import { Radar, type ObsIn } from '../src/core.ts';
import { DEFAULTS, type Config } from '../src/config.ts';
import { DAY, HOUR, MIN, type Chain } from '../src/util.ts';
export { DAY, HOUR, MIN };
export const T0 = Date.UTC(2026, 5, 1);
export const sol = (n: string) => ('T' + n).padEnd(43, '1');
export const evm = (n: number) => '0x' + n.toString(16).padStart(40, '0');
export function make(edit: (c: Config) => void = () => {}, file = ':memory:') { const db = new DB(file), cfg = structuredClone(DEFAULTS); edit(cfg); const radar = new Radar(db, cfg, { telegramOn: true }); return { db, cfg, radar }; }
export function token(r: Radar, chain: Chain, address: string, symbol = 'MEO', at = T0, source = 'a'): number { return r.upsertToken({ chain, address, symbol, name: symbol, launchpad: chain === 'solana' ? 'Pump.fun' : 'Clanker', createdAt: at, createdRef: 'tx:Tao', stage: 'moi', source, receivedAt: at }); }
export function obs(r: Radar, tokenId: number, at: number, mcap: number | null, o: Partial<ObsIn> = {}) { return r.addObservation({ tokenId, source: 'dex', observedAt: at, receivedAt: at, price: mcap === null ? null : String(mcap / 1e9), mcap: mcap === null ? null : String(mcap), mcapDef: 'luu_hanh', liq: '20000', holders: 200, ...o }); }
export const marks = (db: DB, call: number, metric = 'mcap', status = 'confirmed') => db.all('SELECT threshold t FROM milestones WHERE call_id=? AND metric=? AND status=? ORDER BY threshold', call, metric, status).map(x => x.t as number);
export const sentMarks = (db: DB, metric = 'mcap') => db.all("SELECT dedupe FROM outbox WHERE grp='moc_x' AND status<>'off' AND dedupe LIKE ? ORDER BY id", `%:${metric}:%`).map(x => Number(String(x.dedupe).split(':').at(-1)));
export const state = (db: DB, call: number): Row => db.get('SELECT * FROM call_state WHERE call_id=?', call)!;
