/* eslint-disable */
// The class poem's server: /api/poetry-class?op=state|act|admin|img (see public/poetry-class).
import { createHandler, redisStore, redisEnv } from '@/lib/poetry-class/handler.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const KEY = process.env.POETRY_CLASS_KEY || 'kcbe5aca72c484';
let handler = null;

async function run(request) {
  if (!redisEnv().url) return Response.json({ error: 'No database connected. Add Upstash Redis to this Vercel project.' }, { status: 503 });
  if (!handler) handler = createHandler((room) => redisStore(room), { controlKey: KEY });
  const url = new URL(request.url);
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
