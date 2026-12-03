import { Sync, Admin, colorOf, esc, $, store, sleep, imgUrl } from '/poetry-class/common.js';

const KEY = location.hash.slice(1) || store.get('poem_key') || 'open';
if (KEY) store.set('poem_key', KEY);
const admin = new Admin(KEY);
const KH = KEY === 'open' ? '' : '#' + KEY;
let st = null;
const PH = [['join', 'Join'], ['m1', '1'], ['m2', '2'], ['m3', '3'], ['m4', '4'], ['reveal', 'Reveal']];
const order = PH.map(p => p[0]);

const sync = new Sync({ role: 'control', key: KEY, interval: 1000, onState: (s) => { st = s; render(); pump(); }, onNet: (s) => {
  $('#net').className = 'net' + (s === 'down' ? ' down' : '');
  if (s === 'key') $('#hdr').innerHTML = '<span class="warn">Wrong or missing key. Open the link with #key at the end.</span>';
} });
const go = async (type, data) => { const r = await admin.do(type, data); if (r && r.state) sync.apply(r.state); return r; };
const fmt = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

$('#phases').innerHTML = PH.map(([k, l]) => `<button data-p="${k}">${l}</button>`).join('');
$('#phases').onclick = (e) => { const p = e.target.dataset.p; if (!p) return; if (p === 'reveal') return armReveal(); go('phase', { phase: p }); };
$('#next').onclick = () => step(1); $('#back').onclick = () => step(-1);
$('#reveal').onclick = () => armReveal();
$('#hide').onchange = (e) => go('hide', { on: e.target.checked });
$('#skip').onclick = () => go('skip'); $('#pause').onclick = () => go('pause'); $('#addmin').onclick = () => go('addmin');
$('#exp').onchange = (e) => go('expected', { n: e.target.value });
$('#tot').onchange = (e) => go('total', { min: e.target.value });
$('#savehook').onclick = () => go('webhook', { url: $('#hook').value });
$('#testhook').onclick = async () => { await go('webhook', { url: $('#hook').value }); go('testdoc'); };
let rsArm = 0;
$('#restart').onclick = () => { if (Date.now() - rsArm < 3000) { rsArm = 0; go('restart'); $('#rsarm').textContent = 'Started over.'; } else { rsArm = Date.now(); $('#rsarm').textContent = 'Press again to start over.'; } };
$('#reset').onclick = () => { if ($('#rst').value === 'RESET') { go('reset', { confirm: 'RESET' }); $('#rst').value = ''; } };
const RQ = location.search;
for (const [id, path] of [['lscreen', 'screen'], ['lexp', 'export']]) $('#' + id).href = `/poetry-class/${path}${RQ}${KH}`;
$('#lsim').href = `/poetry-class/sim?room=sim${KH}`;

function step(d) { const i = order.indexOf(st.phase); const j = i + d; if (j < 0 || j >= order.length) return; if (order[j] === 'reveal') return armReveal(); go('phase', { phase: order[j] }); }
let armed = 0;
function armReveal() {
  if (Date.now() - armed < 3000) { armed = 0; $('#arm').textContent = ''; go('phase', { phase: 'reveal' }); return; }
  armed = Date.now(); $('#arm').textContent = st && !st.hide ? 'Press again to finish' : 'Press again to reveal the whole poem';
  setTimeout(() => { if (Date.now() - armed >= 3000) $('#arm').textContent = ''; }, 3100);
}
addEventListener('keydown', (e) => {
  if (!st || e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 's' || e.key === 'S') go('skip');
  else if (e.key === 'p' || e.key === 'P') go('pause');
  else if (e.key === 'r' || e.key === 'R') armReveal();
  else if (e.key === 'e' || e.key === 'E') open(`/poetry-class/export${RQ}${KH}`, '_blank');
});

function render() {
  document.querySelectorAll('#phases button').forEach(b => b.classList.toggle('cur', b.dataset.p === st.phase));
  if (document.activeElement !== $('#exp')) $('#exp').value = st.expected;
  if (document.activeElement !== $('#tot')) $('#tot').value = Math.round(st.totalSec / 60);
  if (document.activeElement !== $('#hook') && !$('#hook').value) $('#hook').value = st.webhook || '';
  const ppl = [...st.people].sort((a, b) => (a.role === 'sophia' ? -1 : 0) - (b.role === 'sophia' ? -1 : 0) || a.n - b.n);
  const studs = ppl.filter(p => p.role === 'student');
  const soph = ppl.find(p => p.role === 'sophia');
  $('#dots').innerHTML = ppl.map(p => `<i style="background:${colorOf(p.color, p.role === 'sophia')}" class="${p.online ? '' : 'off'}" title="${p.online ? 'online' : 'not seen lately'}"></i>`).join('');
  const m1 = studs.filter(p => p.memSent).length, m2 = studs.filter(p => p.img).length;
  $('#roomtxt').innerHTML = `${studs.length} of ${st.expected} students joined · Sophia ${soph ? '<span class="ok">✓</span>' : '<span class="warn">not joined</span>'}<br><span class="muted">Memories ${m1}/${studs.length} · Images ${m2}/${studs.length}${soph ? ` · Sophia’s picture ${soph.answered ? '✓' : '–'}` : ''}</span>`;
  $('#hdr').textContent = st.revealed ? (st.hide ? 'Revealed' : 'Finished') : `Move: ${st.phase}`;
  if (document.activeElement !== $('#hide')) $('#hide').checked = !!st.hide;
  const endWord = st.hide ? 'Reveal' : 'Finish';
  $('#reveal').textContent = endWord + ' (R twice)'; $('#rkey').textContent = endWord.toLowerCase() + ' (press twice)';
  const rb = $('#phases').querySelector('[data-p="reveal"]'); if (rb) rb.textContent = endWord;
  $('#purl').textContent = (st.publicUrl || location.origin + '/poetry-class' + RQ).replace(/^https?:\/\//, '');
  $('#hdr').textContent += RQ.includes('room=') ? ' · TEST ROOM ' + RQ : '';
  // typewriter
  const pend = st.turns.filter(t => t.status === 'pending' || t.status === 'writing').length;
  const left = st.totalSec * 1000 - st.tw.elapsed;
  $('#left').textContent = st.tw.started ? fmt(left) + ' left' : fmt(st.totalSec * 1000);
  $('#per').textContent = pend ? `about ${fmt(left / pend)} per turn · ${pend} writers to go${st.tw.paused ? ' · PAUSED' : ''}${st.tw.done ? ' · all done' : ''}` : (st.tw.done ? 'every line is in' : '');
  $('#pause').textContent = st.tw.paused ? 'Resume (P)' : 'Pause (P)';
  const now = sync.serverNow();
  $('#q').innerHTML = st.turns.length ? st.turns.map((t, i) => {
    const c = colorOf(t.color, t.sophia);
    const label = t.kind === 'first' ? 'Sophia · first line' : t.kind === 'last' ? 'Sophia · last line' : `Student ${t.color + 1}`;
    const what = t.status === 'writing' ? `writing · ${fmt(t.end - now)}` : t.status === 'sent' ? (t.tokens ? t.tokens.map(w => typeof w === 'string' ? esc(w) : '▬').join(' ') : 'sent') : t.status;
    const btn = t.status === 'pending' ? `<button data-t="${t.id}">skip</button>` : t.status === 'skipped' ? `<button data-t="${t.id}">un-skip</button>` : '';
    return `<div class="${t.status === 'writing' ? 'now' : ''}"><i style="background:${c}"></i><span class="${t.status === 'skipped' ? 'skipped' : ''}">${i + 1}. ${label}</span><span class="t">${what}</span>${btn}</div>`;
  }).join('') : '<span class="muted">The order is made when you go to Move 3.</span>';
  $('#q').querySelectorAll('button[data-t]').forEach(b => b.onclick = () => go('turnskip', { turn: b.dataset.t }));
  // people
  $('#people').innerHTML = ppl.map(p => `<div class="${p.online ? '' : 'off'}"><i class="dot" style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${colorOf(p.color, p.role === 'sophia')}"></i><span>${p.role === 'sophia' ? 'Sophia' : 'Student ' + (p.color + 1)}${p.optOut ? ' · passing' : ''}${p.online ? '' : ' · not seen lately'}</span>
    <span style="margin-left:auto"></span>${p.role === 'sophia' ? `<button data-c="${p.cid}" data-r="student">make student</button>` : `<button data-c="${p.cid}" data-r="sophia">make Sophia</button>`}<button data-c="${p.cid}" data-x="1">remove</button></div>`).join('') || '<span class="muted">Nobody yet.</span>';
  $('#people').querySelectorAll('button').forEach(b => b.onclick = () => b.dataset.x ? go('remove', { cid: b.dataset.c }) : go('role', { cid: b.dataset.c, role: b.dataset.r }));
  const KIND = { memories: 'memories', answer: 'answer', line: 'line', first: 'first line', last: 'last line', img: 'image', test: 'test' };
  const log = (st.log || []).filter(x => x.kind !== 'test');
  const rsig = log.length + ':' + (log.length ? log[log.length - 1].id : '');
  if ($('#resp').dataset.sig !== rsig) {
    $('#resp').dataset.sig = rsig; $('#respn').textContent = log.length ? '· ' + log.length : '';
    $('#resp').innerHTML = log.length ? log.slice().reverse().map(x => `<div><span class="who">${esc(x.who)} · ${esc(KIND[x.kind] || x.kind)} · ${esc(new Date(x.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</span>${x.kind === 'image' ? `<a href="${imgUrl(x.text.slice(6))}" target="_blank"><img alt="" src="${imgUrl(x.text.slice(6))}" style="max-width:220px;max-height:160px;display:block;margin-top:6px"></a>` : `<p>${esc(x.text)}</p>`}</div>`).join('') : '<span class="muted">Nothing yet. Memories, Sophia\'s answer and every poem line appear here as they come in, full text.</span>';
  }
  $('#hookst').innerHTML = st.webhook ? `${(st.log || []).length} items logged · <span class="${pumpErr ? 'warn' : 'ok'}">${pumpErr || 'mirroring'}</span>` : '<span class="warn">Not set. Lines are still saved in the database.</span>';
}
setInterval(() => { if (st) render(); }, 1000);
// Save everything people gave: a readable text file and the raw JSON (photos are linked and kept on the server).
$('#dl').onclick = () => {
  const log = (st && st.log || []).filter(x => x.kind !== 'test');
  const txt = log.map(x => `${new Date(x.time).toLocaleString()} · ${x.who} · ${x.kind}\n${x.kind === 'image' ? location.origin + imgUrl(x.text.slice(6)) : x.text}\n`).join('\n');
  for (const [name, body, type] of [['class-poem-everything.txt', txt, 'text/plain'], ['class-poem-everything.json', JSON.stringify({ saved: new Date().toISOString(), log, turns: st.turns }, null, 2), 'application/json']]) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
};

// Mirror every logged submission to the Google Doc (the Apps Script ignores repeats by id).
let pumping = false, pumpErr = '';
const doneKey = () => 'poem_pumped_' + (st && st.epoch);
async function pump() {
  if (pumping || !st || !st.webhook || !st.log) return;
  pumping = true;
  try {
    let done; try { done = new Set(JSON.parse(store.get(doneKey()) || '[]')); } catch { done = new Set(); }
    for (const item of st.log) {
      if (done.has(item.id)) continue;
      try {
        await fetch(st.webhook, { method: 'POST', mode: 'no-cors', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ ...item, text: item.kind === 'image' ? location.origin + imgUrl(item.text.slice(6)) : item.text, via: 'control panel' }) });
        done.add(item.id); store.set(doneKey(), JSON.stringify([...done].slice(-600))); pumpErr = '';
      } catch (e) { pumpErr = 'could not reach the doc, retrying'; break; }
      await sleep(250);
    }
  } finally { pumping = false; }
}
setInterval(pump, 10000);
