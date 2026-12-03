/* eslint-disable */
// HTTP handler shared by the Vercel function and the laptop server.
import * as core from './core.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const okCid = (c) => typeof c === 'string' && /^[\w-]{4,64}$/.test(c);
const verOf = (S) => `${S.epoch}:${S.v}`;

function createHandler(storeFor, { controlKey, requireKey = false }) {
  const stores = {};
  async function load(store) {
    const raw = await store.getState();
    if (raw) return JSON.parse(raw);
    return null;
  }
  // Read-modify-write with compare-and-set, retried on conflict (many phones at once).
  async function mutate(store, fn) {
    for (let i = 0; i < 60; i++) {
      let S = await load(store);
      const prev = S ? verOf(S) : '';
      if (!S) S = core.fresh({ controlKey });
      S.controlKey = controlKey;
      const now = Date.now();
      const ticked = core.tick(S, now);
      const r = fn ? fn(S, now) : false;
      if (!ticked && (r === false || r === 'dup') && prev) return { S, r };
      S.v++;
      if (await store.cas(prev, JSON.stringify(S), verOf(S), String(core.nextDeadline(S)))) return { S, r };
      await sleep(5 + Math.random() * 25 * Math.min(i + 1, 8));
    }
    throw new Error('busy, try again');
  }
  async function viewFor(store, S, cid, role) {
    const seen = await store.getSeen();
    return core.view(S, cid, role, Date.now(), { seen });
  }

  return async function handle(req, res, query, body) {
    const op = query.op;
    const room = String(query.room || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
    const store = stores[room] || (stores[room] = storeFor(room));
    const json = (code, obj) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)); };
    try {
      if (op === 'state') {
        const { cid, role, k } = query;
        if (role === 'control' && requireKey && k !== controlKey) return json(403, { error: 'key' });
        const now = Date.now();
        const meta = await store.getMeta(okCid(cid) && query.ping ? cid : null, now);
        if (role !== 'control' && meta.ver && query.ver === meta.ver && (!meta.dl || now < meta.dl)) return json(200, { same: true, now });
        let S = await load(store);
        if (!S || (meta.dl && now >= meta.dl)) ({ S } = await mutate(store, null));
        return json(200, await viewFor(store, S, okCid(cid) ? cid : null, role));
      }
      if (op === 'act' && req.method === 'POST') {
        if (!okCid(body.cid)) return json(400, { error: 'cid' });
        const { S, r } = await mutate(store, (S, now) => core.act(S, body.cid, body, now));
        return json(200, { ok: !!r, dup: r === 'dup', state: await viewFor(store, S, body.cid, body.viewRole) });
      }
      if (op === 'admin' && req.method === 'POST') {
        if (requireKey && body.k !== controlKey) return json(403, { error: 'key' });
        const { S, r } = await mutate(store, (S, now) => core.admin(S, body, now));
        return json(200, { ok: !!r, state: await viewFor(store, S, null, 'control') });
      }
      if (op === 'img' && req.method === 'POST') {
        if (!okCid(body.cid)) return json(400, { error: 'cid' });
        const data = String(body.data || '').replace(/^data:image\/jpeg;base64,/, '');
        if (data.length < 200 || data.length > 3_000_000 || !data.startsWith('/9j/')) return json(400, { error: 'jpeg only' });
        const id = core.rid(12);
        await store.putImg(id, data);
        const { S, r } = await mutate(store, (S, now) => S.people[body.cid] ? core.act(S, body.cid, { type: 'img', id, aid: body.aid }, now) : false);
        return json(200, { ok: !!r, id, state: await viewFor(store, S, body.cid, body.viewRole) });
      }
      if (op === 'img') {
        const id = String(query.id || '');
        if (!/^[a-f0-9]{12}$/.test(id)) return json(404, { error: 'no' });
        const data = await store.getImg(id);
        if (!data) return json(404, { error: 'no' });
        res.statusCode = 200; res.setHeader('content-type', 'image/jpeg'); res.setHeader('cache-control', 'public, max-age=604800, s-maxage=604800, immutable');
        return res.end(Buffer.from(data, 'base64'));
      }
      return json(404, { error: 'unknown' });
    } catch (e) {
      console.error(e);
      return json(503, { error: String(e && e.message || e) });
    }
  };
}

// Finds Redis credentials whatever prefix the Vercel integration used (e.g. STORAGE_KV_REST_API_URL).
// Prefers Upstash's REST API; falls back to a plain redis:// or rediss:// URL (e.g. STORAGE_REDIS_URL).
export function redisEnv() {
  const env = process.env; let url = '', token = '', tcp = '';
  for (const k of Object.keys(env)) {
    const v = env[k] || '';
    if (!url && /(KV_REST_API_URL|UPSTASH_REDIS_REST_URL)$/.test(k) && /^(https:|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(v)) url = v;
    if (!token && /(KV_REST_API_TOKEN|UPSTASH_REDIS_REST_TOKEN)$/.test(k) && !/READ_ONLY/.test(k) && v) token = v;
    if (!tcp && /(REDIS_URL|KV_URL)$/.test(k) && /^rediss?:\/\//.test(v)) tcp = v;
  }
  if (url && token) return { url, token, tcp: '' };
  return { url: '', token: '', tcp };
}
// Names only (never values), to diagnose a missing connection.
export function redisEnvNames() { return Object.keys(process.env).filter(k => /KV|REDIS|UPSTASH|STORAGE/i.test(k)).sort(); }

let tcpClient = null;
async function tcpPipe(urlStr, cmds) {
  if (!tcpClient) {
    const { createClient } = await import('redis');
    const c = createClient({ url: urlStr, socket: { connectTimeout: 8000, reconnectStrategy: (n) => Math.min(n * 100, 2000) } });
    c.on('error', (e) => console.error('redis', e && e.message));
    tcpClient = c.connect().then(() => c).catch((e) => { tcpClient = null; throw e; });
  }
  const c = await tcpClient;
  return Promise.all(cmds.map((cmd) => c.sendCommand(cmd.map(String))));
}

// Upstash Redis over its REST API (Vercel's Upstash integration sets these env vars).
function redisStore(room = '') {
  const prefix = 'pc1:' + (room ? room + ':' : '');
  const { url, token, tcp } = redisEnv();
  if (!(url && token) && !tcp) return null;
  const K = { state: prefix + 'state', ver: prefix + 'ver', dl: prefix + 'dl', seen: prefix + 'seen' };
  async function pipe(cmds) {
    if (tcp) return tcpPipe(tcp, cmds);
    const r = await fetch(url.replace(/\/$/, '') + '/pipeline', { method: 'POST', cache: 'no-store', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(cmds) });
    if (!r.ok) throw new Error('store ' + r.status);
    const out = await r.json();
    return out.map(x => { if (x.error) throw new Error(x.error); return x.result; });
  }
  const CAS = "local cur = redis.call('GET', KEYS[2]) or '' if cur ~= ARGV[1] then return 0 end redis.call('SET', KEYS[1], ARGV[2]) redis.call('SET', KEYS[2], ARGV[3]) redis.call('SET', KEYS[3], ARGV[4]) return 1";
  return {
    async getState() { const [s] = await pipe([['GET', K.state]]); return s; },
    async getMeta(pingCid, now) {
      const cmds = [['MGET', K.ver, K.dl]]; if (pingCid) cmds.push(['HSET', K.seen, pingCid, String(now)]);
      const [[ver, dl]] = await pipe(cmds); return { ver: ver || '', dl: +dl || 0 };
    },
    async cas(prev, json, ver, dl) { const [r] = await pipe([['EVAL', CAS, '3', K.state, K.ver, K.dl, prev, json, ver, dl]]); return r === 1; },
    async getSeen() { const [h] = await pipe([['HGETALL', K.seen]]); const o = {}; if (Array.isArray(h)) for (let i = 0; i < h.length; i += 2) o[h[i]] = +h[i + 1]; else if (h) for (const k in h) o[k] = +h[k]; return o; },
    async putImg(id, data) { /* kept for good: everything students give is saved */ await pipe([['SET', prefix + 'img:' + id, data]]); },
    async getImg(id) { const [d] = await pipe([['GET', prefix + 'img:' + id]]); return d; },
  };
}

export { createHandler, redisStore };
