// The card: Pretext lays out the prose, every glyph and bar gets an identity,
// and any change (a new line, a changed pick, the reveal) morphs from where
// things were to where they now belong.
import { prepareWithSegments, layoutWithLines } from '/poetry-class/vendor/pretext/layout.js';

const INK = '#1e2420';
const ease = (t) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const lerp = (a, b, t) => a + (b - a) * t;
const CC = new Map();
function rgba(c) {
  let v = CC.get(c); if (v) return v;
  if (typeof c !== 'string') v = [255, 255, 255, 1];
  else if (c[0] === '#') { const n = parseInt(c.slice(1, 7), 16); v = [n >> 16, (n >> 8) & 255, n & 255, 1]; }
  else { const m = c.match(/[\d.]+/g) || []; v = [+m[0] || 0, +m[1] || 0, +m[2] || 0, m[3] == null ? 1 : +m[3]]; }
  CC.set(c, v); return v;
}
// Blend two colors so a change of color glides instead of snapping.
function mixColor(a, b, t) {
  if (!a || a === b || t >= 1) return b;
  const x = rgba(a), y = rgba(b);
  return `rgba(${Math.round(lerp(x[0], y[0], t))},${Math.round(lerp(x[1], y[1], t))},${Math.round(lerp(x[2], y[2], t))},${lerp(x[3], y[3], t).toFixed(3)})`;
}
const PH = 'n'; // placeholder letter used to give bars a word-like width

export class Card {
  // maxSize/minSize are fractions of the canvas width, so the layout matches the printed card at any size.
  constructor(canvas, { family = 'Newsreader', maxSize = 100 / 1200, minSize = 30 / 1200, lineGap = 1.38, padX = 0.075, padY = 0.06, align = 'left', ink = INK, weight = 400, fixed = false, rows = 0 } = {}) {
    Object.assign(this, { cv: canvas, family, maxF: maxSize, minF: minSize, lineGap, padX, padY, align, ink, weight, rowChars: rows });
    this.ctx = canvas.getContext('2d');
    this.items = new Map();
    this.tokens = [];
    this.live = null; // () => fraction remaining for the live slot
    this.measureCtx = document.createElement('canvas').getContext('2d');
    this.maxSize = this.maxF * canvas.width; this.minSize = this.minF * canvas.width;
    if (!fixed) {
      this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas);
      this.resize();
      const tick = () => { this.draw(); this.raf = requestAnimationFrame(tick); };
      this.raf = requestAnimationFrame(tick);
    }
  }
  resize() {
    const r = this.cv.getBoundingClientRect(); const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const w = Math.max(10, Math.round(r.width * dpr)), h = Math.max(10, Math.round(r.height * dpr));
    if (w === this.cv.width && h === this.cv.height) return;
    this.cv.width = w; this.cv.height = h; this.dpr = dpr;
    this.maxSize = this.maxF * w; this.minSize = this.minF * w;
    if (this.tokens.length) this.set(this.tokens, { animate: false });
  }
  font(size) { return `${this.weight} ${size}px ${this.family}, Georgia, serif`; }
  pieces(tokens) {
    return tokens.map(t => t.type === 'word' ? t.text : PH.repeat(Math.max(1, t.type === 'slot' ? (t.len || 9) : t.type === 'live' ? (t.len || 14) : t.len)));
  }
  // Find the largest size that fits, using Pretext to lay out at each candidate size.
  fit(text, W, H) {
    let lo = this.minSize, hi = this.maxSize, best = null;
    for (let k = 0; k < 14 && hi - lo > 0.25; k++) {
      const mid = (lo + hi) / 2;
      const prep = prepareWithSegments(text, this.font(mid));
      const res = layoutWithLines(prep, W, mid * this.lineGap);
      if (res.height <= H) { lo = mid; best = { size: mid, res }; } else hi = mid;
    }
    if (!best) { const prep = prepareWithSegments(text, this.font(lo)); best = { size: lo, res: layoutWithLines(prep, W, lo * this.lineGap) }; }
    return best;
  }
  // Rows mode: each writer's line keeps its own row and the size is fixed by the row count,
  // so nothing ever moves to another line or shifts vertically when a line arrives.
  layoutRows(tokens) {
    const W = this.cv.width * (1 - 2 * this.padX), H = this.cv.height * (1 - 2 * this.padY);
    const groups = []; let last = null;
    tokens.forEach((tk, i) => { const g = String(tk.key).split(':')[0]; if (g !== last) { groups.push([]); last = g; } groups[groups.length - 1].push(i); });
    const pcs = this.pieces(tokens);
    const ctx = this.measureCtx;
    ctx.font = this.font(100); const refW = ctx.measureText(PH.repeat(this.rowChars)).width / 100;
    const n = Math.max(1, groups.length);
    const size = Math.max(this.minSize, Math.min(this.maxSize, H / (n * this.lineGap), W / refW));
    const lh = size * this.lineGap;
    const top = this.cv.height * this.padY + (H - n * lh) / 2 + size * 1.0;
    const left = this.cv.width * this.padX;
    const placed = [];
    groups.forEach((idx, li) => {
      ctx.font = this.font(size);
      const sp = ctx.measureText(' ').width;
      const full = idx.reduce((a, i) => a + ctx.measureText(pcs[i]).width, 0) + sp * (idx.length - 1);
      const k = full > W ? W / full : 1; // an extra-long line sets itself a little smaller, nothing else moves
      let x = this.align === 'center' ? left + (W - full * k) / 2 : left;
      idx.forEach(i => { const w = ctx.measureText(pcs[i]).width * k; placed.push({ tk: tokens[i], x, y: top + li * lh, w, line: li, piece: pcs[i], k }); x += w + sp * k; });
    });
    return { size, placed, lines: n };
  }
  layout(tokens) {
    if (this.rowChars) return this.layoutRows(tokens);
    const W = this.cv.width * (1 - 2 * this.padX), H = this.cv.height * (1 - 2 * this.padY);
    const pcs = this.pieces(tokens);
    const text = pcs.join(' ');
    if (!text.trim()) return { size: this.maxSize, placed: [] };
    const { size, res } = this.fit(text, W, H);
    const lh = size * this.lineGap;
    const ctx = this.measureCtx; ctx.font = this.font(size);
    const top = this.cv.height * this.padY + (H - res.lines.length * lh) / 2 + size * 1.0;
    const left = this.cv.width * this.padX;
    const placed = []; let ti = 0;
    res.lines.forEach((line, li) => {
      const parts = line.text.trim().split(/ +/).filter(Boolean);
      const lw = ctx.measureText(line.text.trim()).width;
      const x0 = this.align === 'center' ? left + (W - lw) / 2 : left;
      let prefix = '';
      for (const part of parts) {
        const tk = tokens[ti]; if (!tk) break;
        const x = x0 + ctx.measureText(prefix).width;
        const w = ctx.measureText(part).width;
        placed.push({ tk, x, y: top + li * lh, w, line: li, piece: part });
        prefix += part + ' ';
        ti++;
      }
    });
    return { size, placed, lines: res.lines.length };
  }
  // tokens: [{key, type:'word'|'bar'|'slot'|'live', text, len, color, origin}]
  set(tokens, { animate = true, reveal = false } = {}) {
    this.tokens = tokens;
    const { size, placed } = this.layout(tokens);
    this.size = size;
    const ctx = this.measureCtx; ctx.font = this.font(size);
    const now = performance.now();
    const seen = new Set();
    const total = placed.length || 1;
    placed.forEach((p, order) => {
      const { tk } = p;
      const delay = !animate ? 0 : reveal ? p.line * 170 + (p.x / this.cv.width) * 260 : Math.min(400, order * 4);
      const dur = reveal ? 2000 : 1400;
      if (tk.type === 'word') {
        let cx = 0;
        const chars = Array.from(tk.text);
        chars.forEach((ch, i) => {
          const before = chars.slice(0, i).join('');
          const gx = p.x + ctx.measureText(before).width * (p.k || 1);
          const gw = ctx.measureText(ch).width * (p.k || 1);
          const key = tk.key + '#' + i;
          seen.add(key);
          const gs = size * (p.k || 1);
          const to = { x: gx, y: p.y, w: gw, h: gs, a: 1, s: gs, g: 1, color: tk.ink || this.ink };
          const spawnFrom = this.items.get(tk.key + '#bar') || (tk.origin && this.items.get(tk.origin));
          this.place(key, { kind: 'glyph', ch }, to, animate, now, delay + i * 18, dur, spawnFrom, (it) => ({ x: lerp(it.cur.x, it.cur.x + it.cur.w, (gx - p.x) / Math.max(1, p.w)), y: it.kind === 'glyph' ? it.cur.y : it.cur.y + size * 0.3, w: gw, h: size, a: 0, s: size, g: 0, color: to.color }));
          cx += gw;
        });
      } else {
        const key = tk.key + '#bar';
        seen.add(key);
        const thick = tk.type === 'slot' ? Math.max(1.5, size * 0.05) : size * 0.3;
        const to = { x: p.x, y: p.y - size * 0.3 + (tk.type === 'slot' ? size * 0.22 : 0), w: p.w, h: thick, a: tk.type === 'slot' ? 0.55 : 1, s: size, g: 1, color: tk.color };
        const spawnFrom = tk.origin && this.items.get(tk.origin);
        const glyph0 = this.items.get(tk.key + '#0');
        if (glyph0 && !this.items.get(key)) this.place(key, { kind: tk.type === 'live' ? 'live' : 'rect' }, to, animate, now, delay, dur, glyph0, () => ({ ...to, w: 0, a: 0, x: glyph0.cur.x }));
        else this.place(key, { kind: tk.type === 'live' ? 'live' : 'rect' }, to, animate, now, delay, dur, spawnFrom, (it) => ({ ...it.cur, color: to.color }));
      }
    });
    // Everything no longer present fades away (glyphs collapse into their bar if there is one)
    for (const [key, it] of this.items) {
      if (seen.has(key)) continue;
      if (it.dying) continue;
      it.dying = true;
      const base = key.split('#')[0];
      const bar = this.items.get(base + '#bar');
      const target = bar && !bar.dying && it.kind === 'glyph'
        ? { ...it.cur, x: lerp(bar.to.x, bar.to.x + bar.to.w, 0.5), a: 0, g: 0 }
        : { ...it.cur, a: 0, g: it.kind === 'glyph' ? 0.6 : 1, w: it.kind === 'glyph' ? it.cur.w : it.cur.w * 0.4 };
      it.from = { ...it.cur }; it.to = target; it.t0 = now; it.delay = 0; it.dur = animate ? (it.kind === 'live' ? 550 : 1100) : 0;
    }
  }
  place(key, meta, to, animate, now, delay, dur, src, map) {
    let it = this.items.get(key);
    if (!it) {
      it = { key, ...meta, cur: null };
      let from;
      if (animate && src && src.cur && map) from = map(src);
      if (!from) from = animate ? { ...to, a: 0, y: to.y + to.s * 0.25, g: meta.kind === 'glyph' ? 0.2 : 1 } : { ...to };
      it.cur = { ...from };
      this.items.set(key, it);
    }
    it.dying = false; it.kind = meta.kind; if (meta.ch) it.ch = meta.ch;
    it.from = { ...it.cur }; it.to = to; it.t0 = now; it.delay = delay; it.dur = animate ? dur : 0;
    if (!animate) it.cur = { ...to };
  }
  draw() {
    const ctx = this.ctx, W = this.cv.width, H = this.cv.height;
    ctx.clearRect(0, 0, W, H);
    const now = performance.now();
    for (const [key, it] of this.items) {
      if (it.dur > 0) {
        const t = Math.max(0, Math.min(1, (now - it.t0 - it.delay) / it.dur));
        const e = it.kind === 'glyph' ? ease(t) : easeOut(t);
        const c = {}; for (const k of ['x', 'y', 'w', 'h', 'a', 's', 'g']) c[k] = lerp(it.from[k] ?? it.to[k], it.to[k], e);
        c.color = mixColor(it.from.color, it.to.color, e); it.cur = c;
        if (t >= 1) { it.dur = 0; it.cur = { ...it.to }; if (it.dying) { this.items.delete(key); continue; } }
      }
      const c = it.cur; if (!c || c.a <= 0.002) continue;
      ctx.globalAlpha = Math.max(0, Math.min(1, c.a));
      ctx.fillStyle = c.color;
      if (it.kind === 'glyph') {
        ctx.font = this.font(c.s);
        if (c.g < 0.999) { ctx.save(); const midY = c.y - c.s * 0.3; ctx.translate(0, midY); ctx.scale(1, Math.max(0.02, c.g)); ctx.fillText(it.ch, c.x, (c.y - midY) / 1); ctx.restore(); }
        else ctx.fillText(it.ch, c.x, c.y);
      } else {
        let w = c.w;
        if (it.kind === 'live' && this.live) {
          const f = Math.max(0, Math.min(1, this.live()));
          ctx.globalAlpha *= 0.16; rr(ctx, c.x, c.y, c.w, c.h, c.h / 2); ctx.fill();
          ctx.globalAlpha = Math.max(0, Math.min(1, c.a)) * (0.82 + 0.18 * Math.sin(now / 420));
          w = c.w * f;
        }
        rr(ctx, c.x, c.y, Math.max(0, w), c.h, Math.min(c.h / 2, w / 2)); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
  destroy() { cancelAnimationFrame(this.raf); if (this.ro) this.ro.disconnect(); }
}
function rr(ctx, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

// Build card tokens from the room's turns.
export function poemTokens(turns, colorOf, { liveLen = 14, revealed = false } = {}) {
  const out = [];
  for (const t of turns) {
    const color = colorOf(t.color, t.sophia);
    if (t.status === 'sent' && t.tokens) {
      t.tokens.forEach((w, j) => {
        const key = `${t.id}:${j}`;
        if (typeof w === 'string') out.push({ key, type: 'word', text: w, color, origin: `${t.id}:live#bar` });
        else out.push({ key, type: 'bar', len: w, color, origin: `${t.id}:live#bar` });
      });
    } else if (revealed) continue;
    else if (t.status === 'writing') out.push({ key: `${t.id}:live`, type: 'live', len: liveLen, color, origin: `${t.id}:slot#bar` });
    else if (t.status === 'pending') out.push({ key: `${t.id}:slot`, type: 'slot', len: 9, color });
  }
  return out;
}
