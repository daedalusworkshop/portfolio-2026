import { Sync, Admin, colorOf, esc, $, imgUrl, qrSvg, mosaicPlan, fontsReady, SOPHIA, PALETTE } from '/poetry-class/common.js';
import { Card, poemTokens } from '/poetry-class/morph.js';
import qrcode from '/poetry-class/vendor/qrcode.js';

await fontsReady();
const KEY = location.hash.slice(1) || 'open'; // no key needed unless POETRY_CLASS_REQUIRE_KEY=1
let st = null, lastQr = '', lastAns = '', lastPoem = '', wasRevealed = null;
const views = ['join', 'm1', 'm2', 'board'];
const INKW = 'rgba(255,255,255,.88)';
const ans1 = new Card($('#ans1'), { ink: INKW, align: 'center', maxSize: 0.045, minSize: 0.012, padX: 0.02, padY: 0.04, lineGap: 1.3 });
const ans2 = new Card($('#ans2'), { ink: INKW, align: 'left', maxSize: 0.075, minSize: 0.02, padX: 0.02, padY: 0.04, lineGap: 1.3 });
const poem = new Card($('#poem'), { ink: INKW, rows: 24 });
poem.live = () => {
  const t = st && st.turns.find(t => t.status === 'writing'); if (!t) return 1;
  const now = sync.serverNow(); return (t.end - now) / Math.max(1, t.end - t.start);
};

const sync = new Sync({ role: 'screen', interval: 500, onState: (s) => { st = s; render(); }, onNet: (s) => { $('#net').className = 'net' + (s === 'down' ? ' down' : ''); } });

function phoneUrl() { return st.publicUrl || (location.origin + '/poetry-class' + location.search); }
function render() {
  const ph = st.phase;
  const view = ph === 'join' ? 'join' : ph === 'm1' ? 'm1' : ph === 'm2' ? 'm2' : 'board';
  for (const v of views) $('#' + v).classList.toggle('on', v === view);
  document.body.classList.toggle('hideqr', view === 'join' || ph === 'reveal');
  // QR always available for latecomers
  const url = phoneUrl();
  if (url !== lastQr) { lastQr = url; const svg = qrSvg(qrcode, url); $('#qrc').innerHTML = svg; $('#bigqr').innerHTML = svg; const short = url.replace(/^https?:\/\//, '').replace(/\/$/, ''); $('#qru').textContent = short; $('#url').textContent = short; }
  const people = [...st.people].sort((a, b) => (a.role === 'sophia' ? -1 : 0) - (b.role === 'sophia' ? -1 : 0) || a.color - b.color);
  const dot = (p, on) => `<i style="background:${colorOf(p.color, p.role === 'sophia')}" class="${on ? '' : 'off'}"></i>`;
  if (view === 'join') $('#jdots').innerHTML = people.map(p => dot(p, true)).join('');
  if (view === 'm1') $('#m1dots').innerHTML = people.map(p => dot(p, p.role === 'sophia' ? p.answered : p.memSent)).join('');
  // Sophia's picture of the class
  if (st.sophiaAnswer !== lastAns) {
    lastAns = st.sophiaAnswer;
    const toks = String(lastAns || '').split(/\s+/).filter(Boolean).map((w, j) => ({ key: 'ans:' + j, type: 'word', text: w }));
    ans1.set(toks); ans2.set(toks, { animate: false });
  }
  $('#m1').classList.toggle('has', !!st.sophiaAnswer);
  if (view === 'm2' || view === 'board') renderMosaic(view === 'm2' ? $('#mos2') : $('#mos'), people.filter(p => p.img));
  if (view === 'board') {
    const toks = poemTokens(st.turns, colorOf, { revealed: st.revealed });
    const sig = JSON.stringify(toks.map(t => [t.key, t.type, t.text, t.len]));
    const reveal = st.revealed && wasRevealed === false;
    if (sig !== lastPoem || reveal) { lastPoem = sig; poem.set(toks, { animate: wasRevealed !== null || reveal, reveal }); }
    wasRevealed = st.revealed;
  }
}

// If a writer hasn't typed anything 10 seconds into their turn, a calm prompt in their color appears.
function nudge() {
  const t = st && st.phase === 'm4' && !st.revealed ? st.turns.find(x => x.status === 'writing') : null;
  const on = !!(t && !t.typing && !t.paused && sync.serverNow() - t.start > 10000);
  const el = $('#nudge'); if (t) el.style.setProperty('--c', colorOf(t.color, t.sophia));
  el.classList.toggle('on', on);
}
setInterval(nudge, 500);
const tiles = new Map();
function renderMosaic(box, list) {
  const sig = list.map(p => p.img).join(',') + '|' + box.id;
  if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  const r = box.getBoundingClientRect();
  const plan = mosaicPlan(list.length, (r.width || 600) / (r.height || 800));
  box.style.gridTemplateColumns = `repeat(${plan.cols}, 1fr)`; box.style.gridTemplateRows = `repeat(${plan.rows}, 1fr)`;
  const keep = new Set();
  list.forEach((p, i) => {
    const k = box.id + p.img; keep.add(k);
    let d = tiles.get(k);
    if (!d) { d = document.createElement('div'); d.innerHTML = `<img alt="" src="${imgUrl(p.img)}">`; tiles.set(k, d); }
    d.style.setProperty('--c', colorOf(p.color, p.role === 'sophia'));
    const s = plan.spans[i]; d.style.gridRow = `${s.r + 1}`; d.style.gridColumn = `${s.c + 1} / span ${s.span}`;
    if (d.parentNode !== box) box.appendChild(d);
  });
  for (const [k, d] of tiles) if (k.startsWith(box.id) && !keep.has(k)) { d.remove(); tiles.delete(k); }
}

// Keys work here too if the page was opened with the control key (#key), for a one-window setup.
let revealArm = 0;
if (KEY) {
  const admin = new Admin(KEY);
  const order = ['join', 'm1', 'm2', 'm3', 'm4'];
  addEventListener('keydown', (e) => {
    if (!st) return;
    const i = order.indexOf(st.phase);
    if (e.key === 'ArrowRight' && i >= 0 && i < order.length - 1) admin.do('phase', { phase: order[i + 1] });
    if (e.key === 'ArrowLeft' && i > 0) admin.do('phase', { phase: order[i - 1] });
    if (e.key === 's' || e.key === 'S') admin.do('skip');
    if (e.key === 'p' || e.key === 'P') admin.do('pause');
    if (e.key === 'r' || e.key === 'R') { if (Date.now() - revealArm < 2500) admin.do('phase', { phase: 'reveal' }); else revealArm = Date.now(); }
  });
}
let mt; addEventListener('mousemove', () => { document.body.classList.add('cur'); clearTimeout(mt); mt = setTimeout(() => document.body.classList.remove('cur'), 2000); });
addEventListener('resize', () => { document.querySelectorAll('.mosaic').forEach(m => m.dataset.sig = ''); if (st) render(); });
