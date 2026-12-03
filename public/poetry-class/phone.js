import { Sync, getCid, colorOf, onColor, esc, $, imgUrl, mirrorToDoc, sleep, store, SOPHIA } from '/poetry-class/common.js';

const Q = new URLSearchParams(location.search);
const SIM = Q.has('sim');
let AUTO = Q.get('auto') === '1';
const cid = getCid();
const app = $('#app');
const net = $('#net');
let st = null, curKey = '', cur = null;
const ui = { editing: {}, flooded: new Set(JSON.parse(store.get('poem_flooded') || '[]')), picks: {}, nudged: new Set(), sending: {} };

const sync = new Sync({
  cid, interval: 1200, onState: (s) => { st = s; render(); if (AUTO) autoStep(); },
  onNet: (s) => { net.className = 'net' + (s === 'down' ? ' down' : ''); },
});

// ---------- small helpers ----------
const me = () => st && st.me;
const myColor = () => me() ? colorOf(me().color, me().role === 'sophia') : '#d9d9d9';
function paint() { const c = myColor(); document.documentElement.style.setProperty('--me', c); document.documentElement.style.setProperty('--on', onColor(c)); }
const whoLabel = () => me() ? (me().role === 'sophia' ? 'Sophia' : `Student ${me().color + 1}`) : 'someone';
function h(html) { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; }
function fmt(ms) { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
const words = (t) => String(t || '').trim().split(/\s+/).filter(Boolean);

// sound + buzz (sound needs one tap first on iPhone; joining is that tap)
let actx = null;
function unlockAudio() { if (SIM) return; try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state !== 'running') actx.resume(); } catch { } }
document.addEventListener('pointerdown', unlockAudio, { passive: true });
function chime(soft) {
  if (SIM || !actx) return;
  try {
    const t0 = actx.currentTime;
    (soft ? [660] : [523.25, 783.99, 1046.5]).forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      const t = t0 + i * 0.13; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(soft ? 0.12 : 0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
      o.start(t); o.stop(t + 1.3);
    });
  } catch { }
}
function buzz(p) { if (!SIM) try { navigator.vibrate && navigator.vibrate(p); } catch { } }
let wakeLock = null;
async function keepAwake() { if (SIM) return; try { if ('wakeLock' in navigator && !document.hidden && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { } }
document.addEventListener('visibilitychange', keepAwake);

// ---------- which screen ----------
function myTurns() { return st.turns.filter(t => t.mine); }
function turnsBefore(t) { const i = st.turns.findIndex(x => x.id === t.id); let n = 0; for (let k = 0; k < i; k++) if (st.turns[k].status === 'pending' || st.turns[k].status === 'writing') n++; return n; }
function screenKey() {
  const m = me();
  if (!st) return 'loading';
  if (!m || !m.role) return 'join';
  const sophia = m.role === 'sophia';
  switch (st.phase) {
    case 'join': return 'hello';
    case 'm1': return sophia ? (ui.editing.m1 || !m.answer ? 'm1s' : 'm1s-done') : (ui.editing.m1 || !m.memSent ? 'm1' : 'm1-done');
    case 'm2': {
      if (!sophia) return ui.editing.m2 || !m.img ? 'm2' : 'm2-done';
      const f = myTurns().find(t => t.kind === 'first');
      return f && f.status === 'sent' ? 'sophia-home' : 'first';
    }
    case 'm3': return sophia ? 'sophia-home' : 'm3';
    case 'm4': {
      const w = myTurns().find(t => t.status === 'writing');
      if (w) return (ui.flooded.has(w.id) ? 'write:' : 'flood:') + w.id;
      if (sophia) return 'sophia-home';
      const sent = myTurns().find(t => t.status === 'sent');
      if (sent) return 'pick:' + sent.id;
      const pend = myTurns().find(t => t.status === 'pending');
      if (pend) return 'wait';
      if (myTurns().some(t => t.status === 'skipped')) return 'passed';
      return 'wait';
    }
    case 'reveal': return 'reveal';
  }
  return 'hello';
}
function render() {
  // A new room (Start over or a reset) clears what this phone remembered from the last run.
  if (st && st.epoch && store.get('poem_epoch') !== st.epoch) {
    if (store.get('poem_epoch')) { for (const k of ['poem_m1', 'poem_m1s', 'poem_flooded', 'poem_draft_first']) store.set(k, ''); ui.flooded = new Set(); ui.picks = {}; ui.nudged = new Set(); ui.imgBusy = false; curKey = null; }
    store.set('poem_epoch', st.epoch);
  }
  paint();
  const key = screenKey();
  if (key !== curKey) {
    const old = curKey; curKey = key;
    cur = build(key, old) || { update() { } };
  }
  cur.update && cur.update();
}
function mount(html) { app.innerHTML = ''; const el = h(html); app.appendChild(el); window.scrollTo(0, 0); return el; }

// ---------- screens ----------
const TEXT = {
  m1s: 'Sophia, where has this class taken place, spiritually? Paint me a picture. It can be rough, just get it on the page. It will go on the screen once you submit it! No pressure :-)',
  m1: 'My Fellow Student, quickly run through the highlight reel of this class in your head. Write out the best moments. These may be shared with Sophia, so write what you can share :)',
  m2: 'My Fellow Student, find one image that feels like this class: from your camera roll, Pinterest, anywhere. These will combine into a collage. This collage is gonna be so beautiful!',
  first: 'Sophia, please write the first line of this poem. You’re shaping the poem, and therefore shaping what the class says. I want this to be something you cherish deeply.',
  last: 'Sophia, please write the last line of this poem. Write the bookend that makes it treasured.',
};

function build(key, oldKey) {
  const [name, arg] = key.split(':');
  switch (name) {
    case 'loading': mount(`<div class="scr center"><p class="small">Connecting…</p></div>`); return;
    case 'join': {
      const el = mount(`<div class="scr center">
        <p class="bigl" style="font-size:30px">Who are you?</p>
        <button class="choice" data-r="sophia">Sophia</button>
        <button class="choice" data-r="student">Student</button></div>`);
      el.querySelectorAll('.choice').forEach(b => b.onclick = () => { unlockAudio(); chime(true); buzz(30); keepAwake(); sync.act('join', { role: b.dataset.r }); el.querySelectorAll('.choice').forEach(x => x.disabled = true); b.textContent = '…'; });
      return;
    }
    case 'hello': {
      mount(`<div class="scr center flood"><p class="bigl" style="font-size:34px">This is your color</p><p class="small" style="margin-top:30px">Look up at the screen.</p></div>`);
      keepAwake(); return;
    }
    case 'm1s': case 'm1': {
      const sophia = name === 'm1s';
      const el = mount(`<div class="scr">
        <p class="prompt">${esc(sophia ? TEXT.m1s : TEXT.m1)}</p>
        <textarea class="grow" id="t" placeholder="${sophia ? 'Start anywhere…' : 'One moment per line…'}"></textarea>
        <button class="btn me" id="go">${sophia ? 'Put it on the screen' : 'Share with Sophia'}</button></div>`);
      const t = $('#t', el), go = $('#go', el);
      t.value = sophia ? (me().answer || store.get('poem_m1s') || '') : (me().memories || store.get('poem_m1') || '');
      let tm;
      t.oninput = () => { store.set(sophia ? 'poem_m1s' : 'poem_m1', t.value); if (!sophia) { clearTimeout(tm); tm = setTimeout(() => sync.actLatest('memories', { text: t.value, final: false }), 1500); } };
      go.onclick = () => {
        const v = t.value.trim(); if (!v) { t.focus(); return; }
        ui.editing.m1 = false;
        if (sophia) { const aid = sync.act('answer', { text: v }); mirrorToDoc(st.webhook, 'Sophia', 'picture of the class', v, aid); }
        else { const aid = sync.act('memories', { text: t.value, final: true }); mirrorToDoc(st.webhook, whoLabel(), 'memories', t.value.replace(/\s+$/, ''), aid); }
        go.disabled = true; go.textContent = 'Sending…';
      };
      return;
    }
    case 'm1s-done': case 'm1-done': {
      const sophia = name === 'm1s-done';
      const el = mount(`<div class="scr center">
        <p class="bigl">${sophia ? 'It’s on the screen.' : 'Shared with Sophia.'}</p>
        <div class="mem"><p id="txt" style="white-space:pre-wrap"></p></div>
        <button class="link" id="ed">${sophia ? 'Edit' : 'Add more'}</button></div>`);
      $('#txt', el).textContent = sophia ? me().answer : me().memories;
      $('#ed', el).onclick = () => { ui.editing.m1 = true; render(); };
      return;
    }
    case 'm2': {
      const el = mount(`<div class="scr">
        <p class="prompt">${esc(TEXT.m2)}</p>
        <label class="drop" id="drop"><span id="dl">Tap to choose a photo</span><input type="file" id="f" accept="image/*" hidden></label>
        <button class="btn me" id="go" disabled>Put it on the screen</button></div>`);
      let data = null;
      $('#f', el).onchange = async (e) => {
        const file = e.target.files && e.target.files[0]; if (!file) return;
        $('#dl', el).textContent = 'Getting it ready…';
        try { data = await shrink(file); $('#drop', el).innerHTML = `<img class="thumb" src="${data}" alt="">`; $('#go', el).disabled = false; }
        catch { $('#dl', el).textContent = 'That one didn’t open. Try another photo.'; }
      };
      $('#go', el).onclick = () => {
        if (!data) return; const go = $('#go', el); go.disabled = true; go.textContent = 'Uploading…';
        ui.editing.m2 = false;
        sync.queue.push({ type: 'img', data, aid: crypto.randomUUID ? crypto.randomUUID() : String(Math.random()), cid, onDone: (j) => { if (!j.ok) { go.disabled = false; go.textContent = 'Try again'; } } });
        sync.flush();
      };
      return;
    }
    case 'm2-done': {
      const el = mount(`<div class="scr center"><img class="thumb" src="${imgUrl(me().img)}" alt=""><p class="bigl">It’s on the screen.</p><button class="link" id="ch">Choose a different one</button></div>`);
      $('#ch', el).onclick = () => { ui.editing.m2 = true; render(); };
      return;
    }
    case 'first': return buildWrite(null);
    case 'm3': {
      const el = mount(`<div class="scr center"><div class="spacer"></div><p class="small">You’re line</p><p class="big" id="n"></p><p class="bigl" id="of"></p><div class="spacer"></div><div class="mem" id="mem"></div></div>`);
      return { update() { const t = myTurns()[0]; const i = t ? st.turns.findIndex(x => x.id === t.id) : -1; $('#n', el).textContent = i >= 0 ? i + 1 : '–'; $('#of', el).textContent = `of ${st.turns.length}`; memBlock($('#mem', el)); } };
    }
    case 'wait': {
      const el = mount(`<div class="scr center"><div class="spacer"></div><p class="big" id="n"></p><p class="bigl" id="lbl"></p><div class="spacer"></div><div class="mem" id="mem"></div><button class="link" id="pass">I’d rather pass</button></div>`);
      $('#pass', el).onclick = () => { $('#pass', el).textContent = 'Passing…'; sync.act('optout', { on: true }); };
      memBlock($('#mem', el));
      return { update() {
        const pend = myTurns().find(t => t.status === 'pending');
        const n = pend ? turnsBefore(pend) : null;
        $('#n', el).textContent = n == null ? '…' : n;
        $('#lbl', el).textContent = n == null ? 'Waiting for the typewriter' : n === 1 ? 'turn until you. You’re next.' : 'turns until you';
        if (n === 1 && pend && !ui.nudged.has(pend.id)) { ui.nudged.add(pend.id); buzz(60); chime(true); }
      } };
    }
    case 'passed': {
      const el = mount(`<div class="scr center"><p class="bigl">You passed. Enjoy the poem.</p><button class="link" id="back">Actually, I’ll write</button></div>`);
      $('#back', el).onclick = () => sync.act('optout', { on: false });
      return;
    }
    case 'flood': {
      const el = mount(`<div class="scr center flood" style="cursor:pointer"><p class="bigl" style="font-size:46px">You’re up</p><p class="small">tap anywhere</p></div>`);
      buzz([300, 120, 300, 120, 400]); chime(false); keepAwake();
      const go = () => { ui.flooded.add(arg); store.set('poem_flooded', JSON.stringify([...ui.flooded].slice(-20))); render(); };
      el.onclick = go; const tm = setTimeout(go, 2600);
      return { update() { }, tm };
    }
    case 'write': return buildWrite(arg);
    case 'pick': return buildPick(arg, $('#app'));
    case 'sophia-home': return buildSophiaHome();
    case 'reveal': {
      const el = mount(`<div class="scr"><p class="lbl">Our poem</p><div class="poem" id="poem"></div></div>`);
      return { update() {
        $('#poem', el).innerHTML = st.turns.filter(t => t.status === 'sent' && t.tokens).map(t => {
          const c = colorOf(t.color, t.sophia);
          return t.tokens.map(w => t.mine ? `<span style="color:${c}">${esc(w)}</span>` : `<span class="w">${esc(w)}</span>`).join(' ');
        }).join(' ');
      } };
    }
  }
}

function memBlock(box) {
  const lines = String(me().memories || '').split('\n').map(s => s.trim()).filter(Boolean);
  box.innerHTML = lines.length ? `<h3>Your memories</h3>${lines.slice(0, 6).map(l => `<p>${esc(l)}</p>`).join('')}` : '';
}

// Writing a line: timer, the words passed to you, the line, Send.
function buildWrite(turnId) {
  const first = !turnId;
  const t0 = turnId && st.turns.find(t => t.id === turnId);
  const isLast = t0 && t0.kind === 'last';
  const prompt = first ? TEXT.first : isLast ? TEXT.last : '';
  const el = mount(`<div class="scr">
    ${first ? '' : '<div><div class="timer"><i id="bar"></i></div><p class="secs" id="secs"></p></div>'}
    ${prompt ? `<p class="prompt">${esc(prompt)}</p>` : ''}
    <p class="passed" id="passed"></p>
    <textarea id="t" rows="2" maxlength="${st.maxChars}" enterkeyhint="send" placeholder="${first ? 'The first line…' : 'Your line…'}" autocapitalize="sentences"></textarea>
    <p class="gauge" id="g"></p>
    <div class="spacer"></div>
    <button class="btn me" id="go">Send</button></div>`);
  const t = $('#t', el), g = $('#g', el), go = $('#go', el);
  const dkey = 'poem_draft_' + (turnId || 'first');
  t.value = (t0 && t0.draft) || store.get(dkey) || '';
  const gauge = () => { const n = t.value.length; g.textContent = `${n} / ${st.maxChars}`; g.className = 'gauge' + (n > st.maxChars - 6 ? ' near' : ''); };
  gauge();
  let tm;
  t.oninput = () => { t.value = t.value.replace(/\n/g, ' '); store.set(dkey, t.value); gauge(); if (turnId) { clearTimeout(tm); tm = setTimeout(() => sync.actLatest('draft', { turn: turnId, text: t.value }), 300); } };
  t.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } };
  const send = () => {
    const v = t.value.trim(); if (!v) { t.focus(); t.classList.add('shake'); setTimeout(() => t.classList.remove('shake'), 400); return; }
    go.disabled = true; go.textContent = 'Sending…'; t.blur();
    const aid = first ? sync.act('first', { text: v }) : sync.act('send', { turn: turnId, text: v });
    mirrorToDoc(st.webhook, whoLabel(), first ? 'first line' : isLast ? 'last line' : 'line', v.replace(/\s+/g, ' ').slice(0, st.maxChars), aid);
  };
  go.onclick = send;
  if (!SIM) setTimeout(() => t.focus(), 50);
  // passed words: the shown words of the line just before mine
  const passed = () => {
    if (first || !st.hide) return ''; // by default writers look up at the projector; only hide mode passes words to the phone
    const i = st.turns.findIndex(x => x.id === turnId);
    for (let k = i - 1; k >= 0; k--) { const p = st.turns[k]; if (p.status === 'sent' && p.tokens) { const ws = p.tokens.filter(w => typeof w === 'string'); return ws.length ? `<span style="--pc:${colorOf(p.color, p.sophia)}">${ws.map(esc).join(' &nbsp; ')}</span>` : ''; } }
    return '';
  };
  let raf;
  const frame = () => {
    const tt = st.turns.find(x => x.id === turnId);
    if (tt && tt.status === 'writing' && $('#bar', el)) {
      const now = sync.serverNow(); const left = tt.end - now; const f = Math.max(0, Math.min(1, left / (tt.end - tt.start)));
      $('#bar', el).style.width = (f * 100) + '%'; $('#secs', el).textContent = tt.paused ? 'paused' : '';
    }
    if (el.isConnected) raf = requestAnimationFrame(frame);
  };
  frame();
  return { update() { const p = passed(); const pe = $('#passed', el); if (pe.innerHTML !== p) pe.innerHTML = p; } };
}

// After sending: tap words to choose what shows.
function buildPick(turnId, root, inline) {
  const box = inline || mount(`<div class="scr"></div>`);
  const card = h(`<div style="display:flex;flex-direction:column;gap:16px"><p class="lbl" id="lbl"></p><div class="words" id="w"></div><p class="status" id="s"></p><div id="extra"></div></div>`);
  box.appendChild(card);
  let shake = -1;
  const update = () => {
    const t = st.turns.find(x => x.id === turnId); if (!t || !t.text) return;
    const ws = words(t.text);
    if (!st.hide) { // every word shows: just the sent line, in your color
      $('#lbl', card).textContent = t.kind === 'first' ? 'Your first line' : t.kind === 'last' ? 'Your last line' : 'Sent';
      $('#w', card).innerHTML = `<span style="color:var(--me)">${ws.map(esc).join(' ')}</span>`;
      $('#s', card).textContent = 'It’s on the screen.'; $('#extra', card).innerHTML = ''; return;
    }
    const local = ui.picks[turnId];
    if (local && sameArr(local, t.shown)) delete ui.picks[turnId];
    const shown = new Set(ui.picks[turnId] || t.shown);
    const all = shown.size === ws.length && ws.length > st.maxShown;
    $('#lbl', card).textContent = t.kind === 'first' ? 'Your first line · tap words to show them' : t.kind === 'last' ? 'Your last line · tap words to show them' : 'Sent. Tap words to show or hide them.';
    $('#w', card).innerHTML = ws.map((w, j) => `<button class="${shown.has(j) ? 'on' : ''}${j === shake ? ' shake' : ''}" data-j="${j}">${esc(w)}</button>`).join('');
    shake = -1;
    const pub = new Set(t.pub);
    const live = [...shown].every(j => pub.has(j)) && shown.size === pub.size;
    const s = $('#s', card);
    if (st.revealed) s.textContent = 'The poem is revealed.';
    else if (live) s.textContent = `${shown.size} ${shown.size === 1 ? 'word' : 'words'} on the screen.`;
    else s.textContent = 'Sending…';
    card.querySelectorAll('#w button').forEach(b => b.onclick = () => {
      if (st.revealed) return;
      const j = +b.dataset.j; const cur = new Set(ui.picks[turnId] || t.shown);
      if (cur.has(j)) cur.delete(j);
      else if (cur.size >= st.maxShown && !(t.sophia && all)) { shake = j; s.textContent = `Up to ${st.maxShown} words. Tap a lit word to hide it.`; buzz(20); update(); return; }
      else cur.add(j);
      ui.picks[turnId] = [...cur].sort((a, b) => a - b);
      sync.actLatest('pick', { turn: turnId, shown: ui.picks[turnId] });
      update();
    });
    const ex = $('#extra', card);
    if (t.sophia && !st.revealed) {
      if (!ex.firstChild) ex.innerHTML = `<button class="btn ghost" id="all"></button>`;
      const btn = $('#all', ex); btn.textContent = all ? 'Choose words instead' : 'Show the whole line';
      btn.onclick = () => { if (all) { ui.picks[turnId] = ws.map((_, j) => j).slice(-3); sync.actLatest('pick', { turn: turnId, shown: ui.picks[turnId] }); } else { ui.picks[turnId] = ws.map((_, j) => j); sync.actLatest('pick', { turn: turnId, all: true }); } update(); };
    } else ex.innerHTML = '';
  };
  const timer = setInterval(() => { if (!card.isConnected) return clearInterval(timer); update(); }, 1000);
  update();
  return { update };
}
const sameArr = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Sophia between her turns: her line picks, how far until her last line, and every memory.
function buildSophiaHome() {
  const el = mount(`<div class="scr"><div id="picks" style="display:flex;flex-direction:column;gap:26px"></div><div id="waitbox" class="center" style="display:flex;flex-direction:column;align-items:center"></div><div class="mem" style="margin-top:28px;padding-top:28px"><h2 style="font:400 34px/1.15 var(--f);color:var(--ink);margin:0 0 6px;letter-spacing:0;text-transform:none">While You Wait</h2><p style="font:italic 400 17px/1.4 var(--f);color:var(--ink2);margin:0 0 18px">this is what the class remembers</p><div class="memlist" id="ml"></div></div></div>`);
  const pickers = {};
  return { update() {
    for (const t of myTurns().filter(t => t.status === 'sent')) if (!pickers[t.id]) { const holder = h('<div></div>'); $('#picks', el).appendChild(holder); pickers[t.id] = buildPick(t.id, null, holder); }
    for (const id in pickers) pickers[id].update();
    const last = myTurns().find(t => t.kind === 'last');
    const wb = $('#waitbox', el);
    if (st.phase === 'm4' && last && last.status === 'pending') { const n = turnsBefore(last); wb.innerHTML = `<p class="big" style="font-size:110px">${n}</p><p class="bigl">turns until your last line</p>`; if (n === 1 && !ui.nudged.has(last.id)) { ui.nudged.add(last.id); buzz(60); chime(true); } }
    else if (st.phase === 'm3') wb.innerHTML = `<p class="bigl">You open and close the poem.</p>`;
    else wb.innerHTML = '';
    const mem = st.allMemories || [];
    const html = mem.map(m => m.text.split('\n').filter(s => s.trim()).map(l => `<div><i style="background:${colorOf(m.color)}"></i><span>${esc(l)}</span></div>`).join('')).join('');
    if ($('#ml', el).innerHTML !== html) $('#ml', el).innerHTML = html;
  } };
}

// Shrink a photo on the phone so it uploads fast on weak wifi.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const max = 1000, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

// ---------- simulator autopilot (only with ?auto=1) ----------
const FILL = ['window', 'chalk', 'rain', 'margin', 'lamp', 'river', 'hallway', 'paper', 'orange', 'quiet', 'bell', 'stairs', 'moth', 'glass', 'salt', 'winter', 'radio', 'thread', 'harbor', 'ink'];
const pickW = (n) => Array.from({ length: n }, () => FILL[Math.floor(Math.random() * FILL.length)]).join(' ');
let autoBusy = false;
addEventListener('message', (e) => { if (e.data && e.data.poemAuto !== undefined) { AUTO = !!e.data.poemAuto; if (AUTO) autoStep(); } });
async function autoStep() {
  if (autoBusy || !st) return; autoBusy = true;
  try {
    const n = +(cid.match(/(\d+)$/) || [0, 0])[1];
    const m = me(); const key = curKey;
    await sleep(300 + Math.random() * 1500);
    if (!AUTO) return;
    if (!m || !m.role) { sync.act('join', { role: n === 0 ? 'sophia' : 'student' }); return; }
    if (st.phase === 'm1' && m.role === 'sophia' && !m.answer) sync.act('answer', { text: 'test picture of the room from the simulator' });
    if (st.phase === 'm1' && m.role === 'student' && !m.memSent) sync.act('memories', { text: `test memory ${n} ${pickW(3)}\nanother ${pickW(2)}`, final: true });
    if (st.phase === 'm2' && m.role === 'student' && !m.img && !ui.imgBusy) { ui.imgBusy = true; const data = Q.get('photos') === 'real' ? await realImage(n) : fakeImage(n); sync.queue.push({ type: 'img', data, aid: 'img-' + cid + '-' + st.epoch, cid }); sync.flush(); }
    if (st.phase === 'm2' && key === 'first') sync.act('first', { text: pickW(5).slice(0, 32) });
    const w = myTurns().find(t => t.status === 'writing');
    if (w && (st.phase === 'm4')) {
      ui.flooded.add(w.id);
      const left = w.end - sync.serverNow();
      await sleep(Math.min(Math.max(0, left - 3000), 1500 + Math.random() * 5000));
      if (Math.random() < 0.1) { sync.actLatest('draft', { turn: w.id, text: 'unsent draft ' + pickW(2) }); }
      else sync.act('send', { turn: w.id, text: pickW(3 + Math.floor(Math.random() * 3)).slice(0, 32) });
    }
    const sent = myTurns().find(t => t.status === 'sent' && !ui.picks[t.id] && Math.random() < 0.3);
    if (sent && !st.revealed && st.hide) { const k = words(sent.text).length; const sh = [...new Set([0, Math.floor(Math.random() * k)])]; ui.picks[sent.id] = sh.sort(); sync.act('pick', { turn: sent.id, shown: ui.picks[sent.id] }); }
  } finally { autoBusy = false; }
}
// Real photos for the simulator, in the shapes people actually bring:
// phone portraits and landscapes, screenshots, panoramas, squares, tiny saves.
const SHAPES = [[1200, 1600], [1600, 1200], [740, 1600], [1600, 530], [530, 1600], [1000, 1000], [320, 240], [1600, 900], [900, 1350], [1400, 1050], [480, 1920], [2000, 600]];
async function realImage(n) {
  if (n % 9 === 8) return screenshotImage(n);
  const [w, h] = SHAPES[n % SHAPES.length];
  const extra = n % 5 === 3 ? '?grayscale' : n % 7 === 4 ? '?blur=2' : '';
  try {
    const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 8000);
    const r = await fetch(`https://picsum.photos/seed/class-${n}-${st.epoch}/${w}/${h}${extra}`, { signal: ac.signal }); clearTimeout(to);
    if (!r.ok) throw new Error('photo ' + r.status);
    const b = await r.blob(); clearTimeout(to);
    return await shrink(new File([b], 'photo.jpg', { type: b.type || 'image/jpeg' }));
  } catch (e) { console.warn('real photo failed, using a stand-in', e); return fakeImage(n); }
}
function screenshotImage(n) {
  const c = document.createElement('canvas'); c.width = 590; c.height = 1280; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#111'; g.font = '600 34px -apple-system, Helvetica, Arial';
  g.fillText('Notes', 40, 110); g.font = '28px -apple-system, Helvetica, Arial'; g.fillStyle = '#333';
  ['the day we read', 'out loud in the rain', 'everyone laughed at', 'the wrong line', '', 'remember this ' + n].forEach((t, i) => g.fillText(t, 40, 190 + i * 46));
  return c.toDataURL('image/jpeg', 0.82);
}
function fakeImage(n) {
  const c = document.createElement('canvas'); c.width = 400; c.height = 300 + (n % 3) * 80; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, c.width, c.height); gr.addColorStop(0, `hsl(${n * 47 % 360} 50% 70%)`); gr.addColorStop(1, `hsl(${n * 47 + 120 % 360} 40% 40%)`);
  g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height); g.fillStyle = 'rgba(255,255,255,.85)'; g.font = '600 90px Georgia'; g.fillText(String(n), 30, 120);
  return c.toDataURL('image/jpeg', 0.8);
}
setInterval(() => { if (AUTO) autoStep(); }, 2500);
