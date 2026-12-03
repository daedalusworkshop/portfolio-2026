// Shared client code: colors, identity, and a sync loop that survives sleep, flaky wifi and server restarts.
export const PALETTE = ['#0067A5', '#BE0032', '#008856', '#875692', '#F38400', '#5FA8E0', '#E68FAC', '#882D17', '#7FA300', '#604E97', '#F99379', '#2B3D26', '#B3446C', '#00A3A1', '#A8956A', '#E25822', '#654522', '#1F2F6B', '#5FB896', '#C7B800', '#848482', '#B58ACB', '#5B8C2A', '#FF6F91'];
export const SOPHIA = '#E0A400';
export const INK = '#1e2420';
export const imgUrl = (id) => id ? `/api/poetry-class?op=img&id=${id}` + (ROOM ? '&room=' + ROOM : '') : '';
export const colorOf = (c, sophia) => sophia || c < 0 ? SOPHIA : PALETTE[c % PALETTE.length];
export function onColor(hex) { const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return (0.299 * r + 0.587 * g + 0.114 * b) > 165 ? INK : '#fff'; }
export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^\w-]/g, '');

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { const m = document.cookie.match(new RegExp('(?:^|; )' + k + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { } try { document.cookie = `${k}=${encodeURIComponent(v)}; max-age=86400; path=/; samesite=lax`; } catch { } },
};
export { store };

export function getCid() {
  const q = new URLSearchParams(location.search);
  if (q.get('cid')) return q.get('cid');
  let c = store.get('poem_cid');
  if (!c || !/^[\w-]{4,64}$/.test(c)) { c = 'p' + uid().slice(0, 20); store.set('poem_cid', c); }
  return c;
}

export const ROOM = (new URLSearchParams(location.search).get('room') || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
export const API = '/api/poetry-class';
const R = ROOM ? '&room=' + ROOM : '';
export class Sync {
  constructor({ cid = null, role = null, key = null, onState, onNet, interval = 1000 }) {
    Object.assign(this, { cid, role, key, onState, onNet: onNet || (() => { }), interval });
    this.ver = ''; this.offset = 0; this.state = null; this.alive = true; this.failures = 0; this.n = 0;
    this.qKey = 'poem_q_' + ROOM + (cid || role);
    try { this.queue = JSON.parse(store.get(this.qKey) || '[]'); } catch { this.queue = []; }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.kick(); });
    addEventListener('online', () => this.kick());
    addEventListener('pageshow', () => this.kick());
    this.loop(); this.flush();
  }
  serverNow() { return Date.now() + this.offset; }
  apply(st) {
    if (!st || typeof st.v !== 'number') return;
    if (this.state && st.epoch === this.state.epoch && st.v < this.state.v) return; // stale reply
    this.offset = st.now - Date.now();
    this.ver = st.epoch + ':' + st.v; this.state = st;
    this.onState(st);
  }
  kick() { this.ver = ''; if (this.wake) this.wake(); this.flush(); }
  async poll() {
    const q = new URLSearchParams({ op: 'state', ver: this.ver });
    if (this.cid) q.set('cid', this.cid); if (this.role) q.set('role', this.role); if (this.key) q.set('k', this.key);
    if (this.n++ % 8 === 0) q.set('ping', '1');
    if (ROOM) q.set('room', ROOM);
    const r = await fetchT(API + '?' + q, { cache: 'no-store' }, 9000);
    if (r.status === 403) { this.onNet('key'); return; }
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    if (j.same) this.offset = j.now - Date.now(); else this.apply(j);
    this.failures = 0; this.onNet(this.pending() ? 'sending' : 'ok');
  }
  async loop() {
    while (this.alive) {
      try { if (!document.hidden || this.role) await this.poll(); }
      catch (e) { this.failures++; this.onNet('down'); }
      const wait = this.failures ? Math.min(5000, 600 * this.failures) : (document.hidden ? 4000 : this.interval);
      await new Promise(r => { this.wake = r; setTimeout(r, wait); });
    }
  }
  // Queue an action until the server confirms it (saved, so a phone that sleeps mid-send
  // delivers it on wake). The server ignores repeats of the same aid, so it lands once.
  act(type, data = {}) {
    const a = { ...data, type, aid: uid(), cid: this.cid, viewRole: this.role };
    this.queue.push(a); this.save(); this.flush();
    return a.aid;
  }
  actLatest(type, data = {}) { this.queue = this.queue.filter((a, i) => !(a.type === type && i > 0)); return this.act(type, data); }
  save() { store.set(this.qKey, JSON.stringify(this.queue.filter(a => a.type !== 'img').slice(-40))); }
  async flush() {
    if (this.flushing) { this.again = true; return; }
    this.flushing = true;
    try {
      while (this.queue.length) {
        const a = this.queue[0];
        try {
          const isImg = a.type === 'img';
          const r = await fetchT(API + '?op=' + (isImg ? 'img' : 'act') + R, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a) }, isImg ? 30000 : 10000);
          if (r.status >= 500 || r.status === 429) throw new Error(r.status);
          const j = await r.json().catch(() => ({}));
          this.queue.shift(); this.save();
          if (a.onDone) a.onDone(j);
          if (j.state) this.apply(j.state);
        } catch (e) { this.onNet('down'); await sleep(1500); }
      }
    } finally { this.flushing = false; if (this.again) { this.again = false; this.flush(); } }
  }
  pending() { return this.queue.filter(a => a.type !== 'draft').length; }
}
export class Admin {
  constructor(key) { this.key = key; }
  async do(type, data = {}) {
    for (let i = 0; i < 4; i++) {
      try { const r = await fetchT(API + '?op=admin' + R, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...data, type, k: this.key }) }, 9000); if (r.status >= 500) throw 0; return await r.json(); }
      catch { await sleep(700); }
    }
    return { ok: false };
  }
}
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export function fetchT(url, opt, ms) { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); return fetch(url, { ...opt, signal: c.signal }).finally(() => clearTimeout(t)); }

// Mirror a submission straight to the Google Doc, in case this server is the thing that failed.
export function mirrorToDoc(webhook, who, kind, text, id) {
  if (!webhook || !text) return;
  try { fetch(webhook, { method: 'POST', mode: 'no-cors', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ id: id || uid(), time: new Date().toISOString(), who, kind, text, via: 'phone' }) }).catch(() => { }); } catch { }
}

export async function fontsReady() {
  try { await Promise.all([document.fonts.load('400 40px Newsreader'), document.fonts.load('italic 400 40px Newsreader'), document.fonts.load('600 40px Newsreader')]); } catch { }
  try { await document.fonts.ready; } catch { }
}

export function qrSvg(qrcode, text, dark = INK) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(); let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c},${r}h1v1h-1z`;
  return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="${dark}"/></svg>`;
}

// Fill a rows x cols grid exactly with n tiles: some tiles span two columns so there are no holes.
export function mosaicPlan(n, aspect) {
  if (n <= 0) return { cols: 1, rows: 1, spans: [] };
  let best = null;
  for (let cols = 1; cols <= Math.max(1, n); cols++) {
    const rows = Math.ceil(n / cols);
    const extra = cols * rows - n; // tiles that must span 2
    if (extra > n) continue;
    if (cols === 1 && extra > 0) continue;
    if (extra > rows) continue;
    const tileAspect = (aspect * rows) / cols; // tile w/h
    const score = Math.abs(Math.log(tileAspect)) + extra * 0.04;
    if (!best || score < best.score) best = { cols, rows, extra, score };
  }
  const spans = []; let extra = best.extra;
  // spread double-wide tiles across rows (one per row max) so no hole remains at the end
  const perRow = []; for (let r = 0; r < best.rows; r++) perRow.push(r < extra ? 1 : 0);
  extra = 0; for (let r = 0; r < best.rows; r++) extra += perRow[r];
  let i = 0;
  for (let r = 0; r < best.rows; r++) {
    let col = 0; let needSpan = perRow[r];
    while (col < best.cols && i < n) {
      const span = needSpan && col <= best.cols - 2 && (r % 2 ? col === best.cols - 2 : col === 0) ? 2 : 1;
      if (span === 2) needSpan = 0;
      spans.push({ r, c: col, span }); col += span; i++;
    }
  }
  return { cols: best.cols, rows: best.rows, spans };
}
