// Website xem quỹ ảo và chuyển thiết lập đã mã hóa tới máy chạy ứng dụng. Website không đọc được khóa API đi qua đây.
// Mọi yêu cầu bị từ chối khi thiếu khóa, mật khẩu hoặc phiên đăng nhập.
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const E = k => process.env[k] || '', TUOI = 30 * 86400;
const bang = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
const tra = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-meme-radar': '1', ...h } });
const kv = async (...cmd) => {
  const u = E('KV_REST_API_URL') || E('UPSTASH_REDIS_REST_URL'), t = E('KV_REST_API_TOKEN') || E('UPSTASH_REDIS_REST_TOKEN'); if (!u || !t) throw new Error('Thiếu nơi lưu số liệu');
  const r = await fetch(u, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(`Nơi lưu trả HTTP ${r.status}`); return (await r.json()).result;
};
// Mật khẩu đổi trên website được lưu dạng băm; chưa đổi thì dùng mật khẩu trong biến môi trường.
const matKhau = async () => { const s = await kv('GET', 'mr:mk'); return s ? JSON.parse(s) : null; };
const dungMk = (mk, m) => (m ? bang(scryptSync(mk, m.muoi, 32).toString('hex'), m.bam) : bang(mk, E('ONLINE_MAT_KHAU')));
// Đổi mật khẩu là mọi phiên cũ hết hiệu lực.
const ky = (han, m) => createHmac('sha256', `${E('ONLINE_KEY')}:${m ? m.bam : E('ONLINE_MAT_KHAU')}`).update(`xem:${han}`).digest('base64url');
const daVao = (req, m) => { const c = /(?:^|;\s*)mr=(\d+)\.([\w-]+)/.exec(req.headers.get('cookie') || ''); return !!c && Number(c[1]) > Date.now() / 1000 && bang(c[2], ky(c[1], m)); };
const phien = m => { const han = Math.floor(Date.now() / 1000) + TUOI; return { 'set-cookie': `mr=${han}.${ky(han, m)}; Path=/; Max-Age=${TUOI}; HttpOnly; Secure; SameSite=Strict` }; };
const lan = async req => { const ip = createHash('sha256').update((req.headers.get('x-real-ip') || 'x')).digest('hex').slice(0, 24), khoa = `mr:thu:${ip}`, n = Number(await kv('INCR', khoa)); if (n === 1) await kv('EXPIRE', khoa, 900); return { n, khoa }; };
const MA = /^[\w-]{16,64}$/;
const ten = req => { const u = new URL(req.url); return [u, u.searchParams.get('p') || u.pathname.split('/')[2] || '']; };
const sanSang = () => E('ONLINE_KEY').length >= 32 && E('ONLINE_MAT_KHAU').length >= 12;

export async function GET(req) {
  const [u, p] = ten(req); let m; if (!sanSang()) return tra({ error: 'Website chưa có khóa' }, 503);
  try {
    if (!/(?:^|;\s*)mr=/.test(req.headers.get('cookie') || '') || !daVao(req, m = await matKhau())) return tra({ error: 'Cần mật khẩu', can_mat_khau: true }, 401);
    if (p === 'cai-dat') { const id = u.searchParams.get('id'); if (id) { const k = MA.test(id) ? await kv('GET', `mr:kq:${id}`) : null; return tra({ kq: k ? JSON.parse(k) : null }); } const s = await kv('GET', 'mr:may'); return tra({ may: s ? JSON.parse(s) : null, da_doi_mk: !!m }); }
    const s = await kv('GET', 'mr:chup'), c = s ? JSON.parse(gunzipSync(Buffer.from(s, 'base64')).toString('utf8')) : null;
    if (p === 'meta') return tra({ mode: 'live', online: true, now: c?.at ?? Date.now(), tz: c?.tz, thu_thap: { chay: !!c && Date.now() - c.at < 6 * 60000, luc: c?.at ?? null } });
    if (p === 'day' && c?.day) return tra(c.day); if (p === 'btc' && c) return tra(c.btc ?? {}); if (!['quy', 'day', 'btc'].includes(p)) return tra({ error: 'Không có đường dẫn này' }, 404); if (!c || p !== 'quy') return tra({ error: 'Chưa nhận được số liệu. Kiểm tra ứng dụng trên máy đang chạy.' }, 503);
    const t = u.searchParams.get('tab') || 'tong-quan', q = c.quy, k = t === 'tim' ? `tim:${u.searchParams.get('loc') || 'dat'}` : t; return Object.hasOwn(q, k) ? tra(q[k]) : tra({ error: 'Không có phần này' }, 404);
  } catch (e) { console.error(e.message); return tra({ error: 'Chưa đọc được số liệu' }, 502); }
}
export async function POST(req) {
  const [u, p] = ten(req); if (!sanSang()) return tra({ error: 'Website chưa có khóa' }, 503);
  try {
    if (p === 'nhan') {
      if (!bang(req.headers.get('authorization') || '', `Bearer ${E('ONLINE_KEY')}`)) return tra({ error: 'Sai khóa' }, 401);
      const b = Buffer.from(await req.arrayBuffer()); if (b.length > 2e6) return tra({ error: 'Quá lớn' }, 413);
      let c; try { c = JSON.parse(gunzipSync(b, { maxOutputLength: 3e7 }).toString('utf8')); } catch { return tra({ error: 'Sai dạng' }, 400); } if (!Number.isFinite(c?.at) || !c.quy) return tra({ error: 'Sai dạng' }, 400);
      await kv('SET', 'mr:chup', b.toString('base64')); return tra({ ok: true });
    }
    if (p === 'lay' || p === 'dat-lai-mk') {
      if (!bang(req.headers.get('authorization') || '', `Bearer ${E('ONLINE_KEY')}`)) return tra({ error: 'Sai khóa' }, 401);
      if (p === 'dat-lai-mk') { await kv('DEL', 'mr:mk'); return tra({ ok: true }); }
      const c = await req.json().catch(() => null); if (!c) return tra({ error: 'Sai dạng' }, 400);
      if (c.may) await kv('SET', 'mr:may', JSON.stringify(c.may)); for (const k of c.kq || []) if (MA.test(k.id)) await kv('SET', `mr:kq:${k.id}`, JSON.stringify(k), 'EX', 600);
      return tra({ lenh: c.kq ? [] : ((await kv('LPOP', 'mr:lenh', 5)) || []).map(x => JSON.parse(x)) });
    }
    if (['vao', 'cai-dat', 'doi-mk'].includes(p)) {
      const o = req.headers.get('origin'); if ((!o && p !== 'vao') || (o && new URL(o).host !== (req.headers.get('x-forwarded-host') || req.headers.get('host') || u.host))) return tra({ error: 'Yêu cầu không hợp lệ' }, 403);
      const m = await matKhau(); if (p !== 'vao' && !daVao(req, m)) return tra({ error: 'Cần mật khẩu', can_mat_khau: true }, 401);
      // Đổi khóa hay mật khẩu đều phải nhập lại mật khẩu, để thiết bị bỏ quên còn đăng nhập không đổi được gì.
      const { n, khoa } = await lan(req); if (n > 10) return tra({ error: 'Thử quá nhiều lần. Chờ 15 phút.' }, 429);
      const b = await req.json().catch(() => ({})), mk = String(b?.mat_khau ?? '').slice(0, 200); if (!dungMk(mk, m)) return tra({ error: 'Sai mật khẩu' }, p === 'vao' ? 401 : 400);
      if (p === 'vao') return tra({ ok: true }, 200, phien(m)); await kv('DEL', khoa);
      if (p === 'doi-mk') {
        const moi = String(b.moi ?? ''); if (moi.length < 10 || moi.length > 100) return tra({ error: 'Mật khẩu mới cần từ 10 đến 100 ký tự' }, 400); if (moi === mk) return tra({ error: 'Mật khẩu mới phải khác mật khẩu cũ' }, 400);
        const muoi = randomBytes(16).toString('hex'), x = { muoi, bam: scryptSync(moi, muoi, 32).toString('hex') }; await kv('SET', 'mr:mk', JSON.stringify(x)); return tra({ ok: true }, 200, phien(x));
      }
      const g = b.goi; if (!MA.test(b.id) || !g || !['k', 'iv', 'd'].every(k => typeof g[k] === 'string' && g[k].length < 6000)) return tra({ error: 'Sai dạng' }, 400);
      if (Number(await kv('RPUSH', 'mr:lenh', JSON.stringify({ id: b.id, goi: { k: g.k, iv: g.iv, d: g.d } }))) > 20) { await kv('DEL', 'mr:lenh'); return tra({ error: 'Có quá nhiều yêu cầu đang chờ. Kiểm tra máy đang chạy ứng dụng.' }, 429); }
      await kv('EXPIRE', 'mr:lenh', 600); return tra({ ok: true });
    }
    return tra({ error: 'Không có thao tác này' }, 404);
  } catch (e) { console.error(e.message); return tra({ error: 'Chưa xử lý được' }, 502); }
}
