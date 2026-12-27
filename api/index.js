// Website chỉ đọc. Mọi yêu cầu bị từ chối khi thiếu khóa, mật khẩu hoặc phiên đăng nhập.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const E = k => process.env[k] || '', TUOI = 30 * 86400;
const bang = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
const tra = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-meme-radar': '1', ...h } });
const kv = async (...cmd) => {
  const u = E('KV_REST_API_URL') || E('UPSTASH_REDIS_REST_URL'), t = E('KV_REST_API_TOKEN') || E('UPSTASH_REDIS_REST_TOKEN'); if (!u || !t) throw new Error('Thiếu nơi lưu số liệu');
  const r = await fetch(u, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(`Nơi lưu trả HTTP ${r.status}`); return (await r.json()).result;
};
// Đổi mật khẩu là mọi phiên cũ hết hiệu lực.
const ky = han => createHmac('sha256', `${E('ONLINE_KEY')}:${E('ONLINE_MAT_KHAU')}`).update(`xem:${han}`).digest('base64url');
const daVao = req => { const m = /(?:^|;\s*)mr=(\d+)\.([\w-]+)/.exec(req.headers.get('cookie') || ''); return !!m && Number(m[1]) > Date.now() / 1000 && bang(m[2], ky(m[1])); };
const ten = req => { const u = new URL(req.url); return [u, u.searchParams.get('p') || u.pathname.split('/')[2] || '']; };
const sanSang = () => E('ONLINE_KEY').length >= 32 && E('ONLINE_MAT_KHAU').length >= 12;

export async function GET(req) {
  const [u, p] = ten(req); if (!sanSang()) return tra({ error: 'Website chưa có khóa' }, 503); if (!daVao(req)) return tra({ error: 'Cần mật khẩu', can_mat_khau: true }, 401);
  try {
    const s = await kv('GET', 'mr:chup'), c = s ? JSON.parse(gunzipSync(Buffer.from(s, 'base64')).toString('utf8')) : null;
    if (p === 'meta') return tra({ mode: 'live', online: true, now: c?.at ?? Date.now(), tz: c?.tz, thu_thap: { chay: !!c && Date.now() - c.at < 6 * 60000, luc: c?.at ?? null } });
    if (p !== 'quy') return tra({ error: 'Không có đường dẫn này' }, 404); if (!c) return tra({ error: 'Chưa nhận được số liệu. Kiểm tra ứng dụng trên máy đang chạy.' }, 503);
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
    if (p === 'vao') {
      const o = req.headers.get('origin'); if (o && new URL(o).host !== (req.headers.get('x-forwarded-host') || req.headers.get('host') || u.host)) return tra({ error: 'Yêu cầu không hợp lệ' }, 403);
      const ip = createHash('sha256').update((req.headers.get('x-real-ip') || 'x')).digest('hex').slice(0, 24), khoa = `mr:thu:${ip}`, lan = Number(await kv('INCR', khoa)); if (lan === 1) await kv('EXPIRE', khoa, 900); if (lan > 10) return tra({ error: 'Thử quá nhiều lần. Chờ 15 phút.' }, 429);
      const mk = String((await req.json().catch(() => ({})))?.mat_khau ?? '').slice(0, 200); if (!bang(mk, E('ONLINE_MAT_KHAU'))) return tra({ error: 'Sai mật khẩu' }, 401);
      const han = Math.floor(Date.now() / 1000) + TUOI; return tra({ ok: true }, 200, { 'set-cookie': `mr=${han}.${ky(han)}; Path=/; Max-Age=${TUOI}; HttpOnly; Secure; SameSite=Strict` });
    }
    return tra({ error: 'Không có thao tác này' }, 404);
  } catch (e) { console.error(e.message); return tra({ error: 'Chưa xử lý được' }, 502); }
}
