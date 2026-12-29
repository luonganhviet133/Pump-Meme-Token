import { execFile } from 'node:child_process';
import path from 'node:path';
import { cacBan } from './backup.ts';
import { donGia, hoiDex, ngayCua, theoDoi, tim, TOI_THIEU } from './quy.ts';
import { tongKetSmc, chonThang } from './dau-loai.ts';
import { donDau, sanDai } from './ngan.ts';
import { baoCao, cauHinhAi, donViec, ghiViec, giamSat, hoiGoPlus, nghienCuu, type HoiRuiRo } from './tac-tu.ts';
import { dayLen } from './online.ts';
import { binance, chayDay, KhoNen, quyBat } from './day-trade.ts';
import { aster, chayBtc } from './btc.ts';
import { taoCuaXa } from './quan-tri-xa.ts';
import { DB, dbPath } from './db.ts';
import { configMtime, loadConfig } from './config.ts';
import { Radar } from './core.ts';
import { Monitor } from './adapters/http.ts';
import { pollMemeRush, pollTopics } from './adapters/binance.ts';
import { xuHuong, backfillDaily, refresh, solPrice } from './adapters/dex.ts';
import { Solana } from './adapters/solana.ts';
import { Telegram } from './telegram.ts';
import { lastClosedDay, rankDay } from './history.ts';
import { DAY, HOUR, MIN, clock, clockOffset, errText, loadEnv, log, setClockOffset, sleep, type Chain, ROOT } from './util.ts';

/** Xóa dữ liệu thô của token chưa từng có call và không được theo dõi. Token, pool, bằng chứng và mọi dữ liệu của call được giữ. */
export function prune(db: DB, now: number, days = 3): number {
  const keep = 'token_id NOT IN (SELECT token_id FROM calls) AND token_id NOT IN (SELECT token_id FROM watchlist)';
  return db.tx(() => db.run(`DELETE FROM observations WHERE id IN (SELECT id FROM observations WHERE received_at<? AND ${keep} LIMIT 20000)`, now - days * DAY).changes
    + db.run(`DELETE FROM chain_events WHERE id IN (SELECT id FROM chain_events e WHERE received_at<? AND type IN('buy','sell') AND ${keep} AND NOT EXISTS(SELECT 1 FROM tokens t WHERE t.first_swap_ref='tx:'||e.tx||'#'||e.pos) LIMIT 20000)`, now - days * DAY).changes
    + db.run('DELETE FROM topics WHERE snap_at<?', now - 90 * DAY).changes + db.run("DELETE FROM source_gaps WHERE from_at<?", now - 90 * DAY).changes);
}

export function alive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } }

export class Collector {
  db: DB; radar: Radar; mon: Monitor; sol: Solana; tg: Telegram; ac = new AbortController();
  private tried = new Map<number, number>(); private full = new Map<number, number>(); private extra = new Set<number>(); private candled = new Map<number, number>(); private cfgAt = 0;
  constructor(db: DB) {
    this.db = db; this.cfgAt = configMtime(); this.radar = new Radar(db, loadConfig()); this.tg = new Telegram(db, () => this.radar.cfg); this.radar.telegramOn = this.tg.on; this.mon = new Monitor(db);
    this.sol = new Solana(this.radar, this.mon, this.ac.signal, ids => ids.forEach(i => this.extra.add(i)));
  }
  get sig(): AbortSignal { return this.ac.signal; }

  reloadConfig(): void {
    const m = configMtime(); if (m === this.cfgAt) return; this.cfgAt = m;
    try { this.radar.cfg = loadConfig(); log('cau-hinh', 'Đã nạp cấu hình mới'); } catch (e) { log('cau-hinh', `Giữ cấu hình cũ: ${errText(e)}`); }
  }

  /** Token qua điều kiện trên Meme Rush được đối chiếu DEX Screener trước; nguồn đó thiếu thì dùng số của Meme Rush. */
  async candidates(c: { tokenId: number; obsId: number }[], chain: Chain): Promise<void> {
    try { const r = await tim(this.db, this.radar.cfg, c.map(x => x.obsId), chain, hoiDex(this.db, this.sig), clock, this.ruiRo); if (r.tim) log('quy_ao', `${chain}: tìm thấy ${r.tim} token, mua ảo ${r.mua}`); } catch (e) { if (this.sig.aborted) return; this.mon.fail('quy_ao', e); }
    const open = (id: number) => this.db.get("SELECT 1 FROM calls WHERE token_id=? AND kind='live' AND closed_at IS NULL", id);
    const ok = c.filter(x => !open(x.tokenId) && this.radar.criteria(x.tokenId, this.db.get('SELECT * FROM observations WHERE id=?', x.obsId)!).ok); if (!ok.length) return;
    let none = new Set(ok.map(x => x.tokenId));
    if (this.radar.cfg.nguon.dexscreener) try { const r = await refresh(this.radar, chain, ok.map(x => x.tokenId), false, this.sig); none = new Set(r.none); ok.forEach(x => this.tried.set(x.tokenId, clock())); this.mon.ok('dexscreener', r.got); } catch (e) { if (this.sig.aborted) return; this.mon.fail('dexscreener', e); }
    for (const x of ok) if (!open(x.tokenId) && (none.has(x.tokenId) || this.db.get("SELECT mcap_usd m FROM observations WHERE token_id=? AND source='dexscreener' ORDER BY id DESC LIMIT 1", x.tokenId)?.m == null)) this.radar.evaluateObs(x.obsId);
  }

  async refreshDue(now = clock()): Promise<void> {
    if (!this.radar.cfg.nguon.dexscreener) { this.mon.set('dexscreener', 'tat', { note: 'Tắt trong cấu hình' }); return; }
    if (this.db.get("SELECT retry_at r FROM source_status WHERE source='dexscreener'")?.r > now) return;
    const due = new Map<Chain, Set<number>>(), wide = new Map<Chain, number[]>(), add = (chain: Chain, id: number) => { if (this.radar.cfg.mang[chain]) (due.get(chain) ?? due.set(chain, new Set()).get(chain)!).add(id); };
    for (const r of this.db.all("SELECT t.id, t.chain, max(c.called_at) a FROM calls c JOIN tokens t ON t.id=c.token_id WHERE c.closed_at IS NULL AND c.kind='live' GROUP BY t.id")) {
      if (now - (this.tried.get(r.id) ?? 0) >= this.radar.sampleMs(now - r.a) - 2000) add(r.chain, r.id);
      if (now - (this.full.get(r.id) ?? 0) >= (now - r.a < DAY ? 10 * MIN : 6 * HOUR)) wide.set(r.chain, [...(wide.get(r.chain) ?? []), r.id]);
    }
    for (const r of this.db.all('SELECT t.id, t.chain FROM watchlist w JOIN tokens t ON t.id=w.token_id')) if (now - (this.tried.get(r.id) ?? 0) >= 5 * MIN) add(r.chain, r.id);
    const extra = [...this.extra].slice(0, 90); extra.forEach(id => { this.extra.delete(id); const t = this.db.get('SELECT chain FROM tokens WHERE id=?', id); if (t) add(t.chain, id); });
    let got = 0, asked = 0;
    try {
      for (const [chain, set] of due) {
        const ids = [...set]; ids.forEach(i => this.tried.set(i, now)); asked += ids.length; got += (await refresh(this.radar, chain, ids, false, this.sig)).got;
        // API gộp chỉ trả một cặp; khi đó không phải pool tham chiếu thì hỏi đủ các cặp để chuỗi giá không đứt.
        for (const id of ids) { const o = this.db.get("SELECT o.pool_id p, t.ref_pool_id r FROM observations o JOIN tokens t ON t.id=o.token_id WHERE o.token_id=? AND o.source='dexscreener' ORDER BY o.id DESC LIMIT 1", id); if (o && o.r && o.p !== o.r) wide.set(chain, [...new Set([...(wide.get(chain) ?? []), id])]); }
      }
      for (const [chain, ids] of wide) { const part = ids.slice(0, 40); part.forEach(i => this.full.set(i, now)); asked += part.length; got += (await refresh(this.radar, chain, part, true, this.sig)).got; }
      if (asked) this.mon.ok('dexscreener', got, { note: `${got}/${asked} token được hỏi có cặp giao dịch` });
    } catch (e) { if (!this.sig.aborted) this.mon.fail('dexscreener', e); }
  }

  async candles(): Promise<void> {
    const day = lastClosedDay(clock()), db = this.db; if (!this.radar.cfg.nguon.geckoterminal) { this.mon.set('geckoterminal', 'tat', { note: 'Tắt trong cấu hình' }); return; }
    const ps = db.all(`SELECT p.id, t.symbol FROM tokens t JOIN pools p ON p.id=t.ref_pool_id WHERE p.kind<>'bonding' AND coalesce(p.created_at,p.first_seen_at)<? AND (t.id IN (SELECT token_id FROM calls WHERE closed_at IS NULL AND kind='live') OR t.id IN (SELECT token_id FROM watchlist)) AND NOT EXISTS(SELECT 1 FROM candles k WHERE k.pool_id=p.id AND k.tf='1d' AND k.t>=?) ORDER BY t.id IN (SELECT token_id FROM watchlist) DESC, t.id DESC`, day + DAY, day).filter(p => this.candled.get(p.id) !== day);
    for (const p of ps.slice(0, 20)) {
      if (this.sig.aborted) return;
      try { const r = await backfillDaily(this.radar, p.id, this.sig); this.mon.ok('geckoterminal', r.saved, { note: `${p.symbol}: ${r.saved} nến${r.earliest ? `, sớm nhất ${new Date(r.earliest).toISOString().slice(0, 10)}` : ''}` }); this.candled.set(p.id, day); }
      catch (e) { if (this.sig.aborted) return; const s = (e as { status?: number }).status; if (s === 404) this.candled.set(p.id, day); else { this.mon.fail('geckoterminal', e); return; } }
    }
    if (ps.length) rankDay(db, this.radar.cfg, day, clock());
  }

  private async loop(name: string, every: number, f: () => Promise<unknown>, on = () => true): Promise<void> {
    while (!this.sig.aborted) {
      const t = Date.now(), st = this.db.get('SELECT retry_at r, failures f FROM source_status WHERE source=?', name);
      if (on() && !(st?.r > clock() && st?.f)) try { await f(); } catch (e) { if (!this.sig.aborted) this.mon.fail(name, e); }
      await sleep(Math.max(1000, every - (Date.now() - t)), this.sig);
    }
  }

  async run(): Promise<void> {
    const c = () => this.radar.cfg, sol = () => c().mang.solana, off = (s: string, on: boolean) => { if (!on) this.mon.set(s, 'tat', { note: 'Tắt trong cấu hình' }); return on; };
    const beat = () => { this.db.setSetting('collector_heartbeat', String(Date.now())); this.db.setSetting('collector_pid', String(process.pid)); this.db.setSetting('clock_offset', String(clockOffset())); this.reloadConfig(); this.radar.expire(clock()); };
    const batDau = clock();
    // Giờ Windows vừa được đồng bộ: độ lệch đã lưu không còn đúng.
    if (this.db.setting('dong_ho_moi') === '1') this.db.setSetting('dong_ho_moi', '0'); else setClockOffset(Number(this.db.setting('clock_offset') ?? 0));
    beat(); const hb = setInterval(() => { try { beat(); } catch (e) { log('nhip', errText(e)); } }, 5000);
    const price = async () => { const p = await solPrice(this.sig); this.db.setSetting('sol_usd', `${p}@${clock()}`); this.mon.ok('gia_sol', 1, { note: `SOL/USD ${p}`, expectMs: MIN });
      const o = clockOffset(); this.mon.set('dong_ho_may', o ? 'mot_phan' : 'ok', { last_ok_at: clock(), note: o ? `Đồng hồ máy ${o < 0 ? 'nhanh' : 'chậm'} ${Math.round(Math.abs(o) / 1000)} giây; ứng dụng đã tự bù. Nên đồng bộ giờ trong Windows` : 'Đồng hồ máy khớp với các nguồn' }); };
    try { await price(); } catch (e) { this.mon.fail('gia_sol', e); }
    if (!this.tg.on) this.mon.set('telegram', 'tat', { note: 'Chưa có TELEGRAM_BOT_TOKEN và TELEGRAM_CHAT_ID trong .env' });
    await Promise.all([
      this.loop('gia_sol', MIN, price, sol),
      this.loop('memerush', 5000, async () => { const t = Date.now(); await pollMemeRush(this.radar, this.mon, this.sig, (x, ch) => this.candidates(x, ch)); await sleep(Math.max(0, c().meme_rush.chu_ky_giay * 1000 - (Date.now() - t) - 5000), this.sig); }),
      this.loop('topicrush', 10 * MIN, () => pollTopics(this.radar, this.mon, this.sig)),
      this.loop('lam_moi', 10000, () => this.refreshDue()),
      this.loop('geckoterminal', 5 * MIN, () => this.candles()),
      this.loop('raydium_cpmm', MIN, () => this.sol.pollCpmm(), () => off('raydium_cpmm', sol() && c().nguon.raydium_cpmm)),
      this.loop('raydium_clmm', 3 * MIN, () => this.sol.pollClmm(), () => off('raydium_clmm', sol() && c().nguon.raydium_clmm)),
      this.loop('xac_nhan', 45000, async () => { const r = await this.sol.finality(); if (r.finalized + r.reverted) this.mon.ok('xac_nhan', r.finalized, { note: `${r.finalized} giao dịch đã chốt, ${r.reverted} bị thu hồi` }); }, sol),
      this.loop('so_du_dev', c().vi.chu_ky_so_du_dev_phut * MIN, async () => { this.mon.ok('so_du_dev', await this.sol.devBalances()); }, sol),
      this.loop('don_dep', HOUR, async () => { for (let i = 0; i < 20 && prune(this.db, clock(), c().theo_doi.giu_du_lieu_tho_ngay) >= 20000; i++) await new Promise(r => setTimeout(r, 200)); donGia(this.db, clock()); donDau(this.db, clock()); donViec(this.db, clock()); }),
      this.loop('quy_ao', 30000, async () => { const r = await theoDoi(this.db, c(), hoiDex(this.db, this.sig), clock, () => this.sig.aborted); this.mon.ok('quy_ao', r.co, { note: `Đo giá ${r.co}/${r.hoi} token trong lượt này` }); }, () => off('quy_ao', c().quy_ao.bat)),
      this.loop('nghien_cuu', MIN, async () => { const ai = cauHinhAi(); this.db.setSetting('co_ai', ai ? '1' : '0'); if (!ai) return this.mon.set('nghien_cuu', 'tat', { note: 'Chưa có khóa AI' }); this.mon.ok('nghien_cuu', await nghienCuu(this.db, c(), ai, clock, this.sig), { note: `Mô hình ${ai.model}` }); }, () => c().quy_ao.bat),
      this.loop('giam_sat', MIN, async () => { const bao = (k: string, body: string) => this.radar.queue(k, 'quy_ao', null, body, clock(), true); giamSat(this.db, c(), clock(), batDau, bao); baoCao(this.db, c(), clock(), bao); this.mon.ok('giam_sat', 1); }, () => c().quy_ao.bat),
      this.loop('online', 2 * MIN, async () => { const r = await dayLen(this.db, c(), clock()); if (r) this.mon.ok('online', 1, { note: `Đã gửi ${r} KB` }); else this.mon.set('online', 'tat', { note: 'Chưa đưa lên Vercel' }); }),
      this.dayTrade(() => off('day_trade', quyBat(c()).length > 0)),
      this.btc(() => off('btc', c().quy_btc.bat)),
      this.quanTriXa(),
      this.loop('san_dai', 30 * MIN, async () => { const r = await sanDai(this.db, c(), t => this.radar.upsertToken(t), xuHuong(this.sig), hoiDex(this.db, this.sig), clock, this.ruiRo); this.mon.ok('san_dai', r.xem, { note: `Theo dấu ${r.giu} token cho ngăn tuần và tháng, mua ảo ${r.mua}, vào thi ${r.thi} lệnh${r.loi.length ? `. Chưa đọc được: ${r.loi.join(', ')}, lượt sau thử lại` : ''}`, expectMs: 40 * MIN }); }, () => off('san_dai', c().quy_ao.bat && c().nguon.geckoterminal)),
      this.loop('toi_uu', 10 * MIN, () => this.dailyTune(), () => c().quy_ao.bat),
      this.loop('sao_luu', 10 * MIN, () => this.autoBackup()),
      sol() && c().nguon.pumpfun ? this.sol.listen() : (off('pumpfun:create', false), off('pumpfun:migrate', false), Promise.resolve()),
      this.tg.on ? this.tg.run(this.sig, e => (e ? this.mon.fail('telegram', e) : this.mon.ok('telegram', 1))) : Promise.resolve(),
    ]);
    clearInterval(hb); this.db.setSetting('collector_heartbeat', '0');
  }
  private async dayTrade(on: () => boolean): Promise<void> {
    const ng = binance(this.sig), kho = new KhoNen(ng);
    await this.loop('day_trade', MIN, async () => { const r = await chayDay(this.db, this.radar.cfg, kho, ng, clock(), (k, b) => this.radar.queue(k, 'quy_ao', null, b, clock(), true), quyBat(this.radar.cfg)); this.mon.ok('day_trade', 1, { partial: r.loi.length > 0, note: `Các quỹ đang mở ${r.mo} lệnh, chờ khớp ${r.cho}${r.loi.length ? `. Chưa đọc được ${r.loi.join(', ')}` : ''}`, expectMs: 5 * MIN }); }, on);
  }
  private async btc(on: () => boolean): Promise<void> {
    const kho = new KhoNen(aster(this.sig));
    await this.loop('btc', MIN, async () => { const r = await chayBtc(this.db, this.radar.cfg, kho, clock(), (k, b) => this.radar.queue(k, 'quy_ao', null, b, clock(), true)); this.mon.ok('btc', 1, { note: `Đang mở ${r.mo} lệnh ở mọi bộ`, expectMs: 5 * MIN }); }, on);
  }
  /** Hỏi website xem người quản trị vừa đổi khóa nào không. */
  private async quanTriXa(): Promise<void> {
    const cua = await taoCuaXa(); await this.loop('quan_tri_xa', 30000, async () => {
      if (!process.env.ONLINE_URL || !process.env.ONLINE_KEY) return this.mon.set('quan_tri_xa', 'tat', { note: 'Chưa đưa lên Vercel' });
      const r = await cua.luot(this.db); this.mon.ok('quan_tri_xa', r.lam, { note: r.lam ? `Vừa làm ${r.lam} việc từ website` : 'Đang chờ' }); if (r.nap && process.connected) process.send?.('nap-env');
    });
  }
  /** Chạy ở tiến trình riêng để việc chép tệp lớn không làm nghẽn luồng nhận sự kiện. */
  private async autoBackup(): Promise<void> {
    const s = this.radar.cfg.sao_luu; if (!s.tu_dong || Date.now() - (cacBan()[0]?.luc ?? 0) < s.moi_gio * HOUR) return;
    await new Promise<void>((ok, no) => execFile(process.execPath, ['--no-warnings', path.join(ROOT, 'src', 'cli.ts'), 'backup', '--tu-dong'], { windowsHide: true, timeout: 10 * MIN }, (e, _o, err) => (e ? no(new Error(`Sao lưu tự động lỗi: ${err.trim().split('\n')[0] || e.message}`)) : ok())));
    log('sao_luu', 'Đã sao lưu tự động');
  }
  /** Mỗi ngày một lần theo múi giờ hiển thị; chạy ở tiến trình riêng vì phải tính lại hàng trăm bộ lọc. */
  private async dailyTune(): Promise<void> {
    const ngay = ngayCua(clock(), this.radar.cfg.hien_thi.mui_gio); const t = this.db.get('SELECT at, so_mau FROM toi_uu WHERE ngay=?', ngay);
    const smc = tongKetSmc(this.db, this.radar.cfg, clock()); if (smc) { log('smc', smc); ghiViec(this.db, 'toi_uu', smc, clock()); }
    const doi = chonThang(this.db, this.radar.cfg, clock()); if (doi) { log('dau_loai', doi); ghiViec(this.db, 'toi_uu', doi, clock()); }
    // Ngày chưa đủ mẫu thì thử lại sau vài giờ thay vì bỏ cả ngày.
    if (t && (t.so_mau >= TOI_THIEU.mau || clock() - t.at < 3 * HOUR)) return;
    const out = await new Promise<string>((ok, no) => execFile(process.execPath, ['--no-warnings', path.join(ROOT, 'src', 'cli.ts'), 'toi-uu'], { windowsHide: true, timeout: 9 * MIN }, (e, o, err) => (e ? no(new Error(`Tối ưu bộ lọc lỗi: ${err.trim().split('\n')[0] || e.message}`)) : ok(o.trim()))));
    log('toi_uu', out); ghiViec(this.db, 'toi_uu', out, clock()); this.mon.ok('toi_uu', 1, { note: out.slice(0, 300) });
  }
  /** Nguồn thẩm định lỗi thì vẫn mua ảo như trước nhưng lượt tìm ghi rõ là chưa thẩm định. */
  private ruiRo: HoiRuiRo = async (chain, a) => { const r = this.db.get("SELECT retry_at r, failures f FROM source_status WHERE source='goplus'"); if (r?.f && r.r > clock()) return null; try { const x = await hoiGoPlus(this.sig)(chain, a); this.mon.ok('goplus', 1, { note: x ? 'Có kết quả' : 'Chưa có dữ liệu cho token vừa hỏi' }); return x; } catch (e) { if (!this.sig.aborted) this.mon.fail('goplus', e); return null; } };
  stop(): void { this.ac.abort(); }
}

if (import.meta.main) {
  loadEnv(); const db = new DB(dbPath('live')), hb = Number(db.setting('collector_heartbeat') ?? 0), pid = Number(db.setting('collector_pid') ?? 0);
  if (Date.now() - hb < 30000 && pid !== process.pid && alive(pid)) { log('collector', `Đã có bộ thu thập đang chạy (PID ${pid})`); process.exit(2); }
  let c: Collector; try { c = new Collector(db); } catch (e) { log('collector', errText(e)); process.exit(2); }
  const stop = () => { c.stop(); setTimeout(() => process.exit(0), 6000).unref(); };
  process.on('message', m => { if (m === 'stop') stop(); }); process.on('disconnect', stop); process.on('SIGINT', stop); process.on('SIGTERM', stop);
  const secs = Number(process.argv.find(a => a.startsWith('--giay='))?.slice(7)); if (secs > 0) setTimeout(stop, secs * 1000);
  log('collector', 'Bắt đầu thu thập'); c.run().then(() => { db.close(); log('collector', 'Đã dừng'); process.exit(0); }, e => { log('collector', errText(e)); process.exit(1); });
}
