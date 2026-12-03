/* eslint-disable */
// The class poem's server: /api/poetry-class?op=state|act|admin|img (see public/poetry-class).
import { createHandler, redisStore, redisEnv, redisEnvNames } from '@/lib/poetry-class/handler.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const KEY = process.env.POETRY_CLASS_KEY || 'kcbe5aca72c484';
let handler = null;

async function run(request) {
  const env = redisEnv();
  const url = new URL(request.url);
  if (url.searchParams.get('op') === 'health') {
    const info = { mode: env.url ? 'rest' : env.tcp ? 'tcp' : 'none', envNames: redisEnvNames() };
    try { const s = redisStore('health'); if (!s) throw new Error('no store'); await s.getMeta(null, Date.now()); info.ok = true; } catch (e) { info.ok = false; info.error = String(e && e.message || e); }
    return Response.json(info, { status: info.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
  }
  if (!env.url && !env.tcp) return Response.json({ error: 'No database connected. Add Upstash Redis to this Vercel project.', envNames: redisEnvNames() }, { status: 503 });
  if (!handler) handler = createHandler((room) => redisStore(room), { controlKey: KEY, requireKey: process.env.POETRY_CLASS_REQUIRE_KEY === '1' });
  const query = Object.fromEntries(url.searchParams);
  let body = {};
  if (request.method === 'POST') { try { body = await request.json(); } catch { body = {}; } }
  const out = { status: 200, headers: {}, body: null };
  const res = {
    get statusCode() { return out.status; }, set statusCode(v) { out.status = v; },
    setHeader(k, v) { out.headers[k] = v; },
    end(b) { out.body = b ?? null; },
  };
  await handler({ method: request.method }, res, query, body);
  return new Response(out.body, { status: out.status, headers: out.headers });
}
export const GET = run;
export const POST = run;
