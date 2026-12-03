/* eslint-disable */
// Pure room logic for the class typewriter. No I/O here: every function takes the
// state object and the current time, so the same code runs on Vercel and on a laptop.
import crypto from 'crypto';

const MAX_CHARS = 32, MAX_SHOWN = 4, DEFAULT_SHOWN = 3, PICK_COOLDOWN = 0, MIN_TURN = 20000, FLOOD_GRACE = 2500;
const PHASES = ['join', 'm1', 'm2', 'm3', 'm4', 'reveal'];
const rid = (n = 8) => crypto.randomBytes(n).toString('hex').slice(0, n);

function fresh(keep = {}) {
  return {
    v: 1, epoch: rid(6), phase: 'join', expected: keep.expected || 18, totalSec: keep.totalSec || 600,
    people: {}, seq: 0, sophia: null, turns: [], built: false,
    tw: { started: null, pausedAt: null, paused: 0, cur: -1, done: false },
    revealed: false, hide: !!keep.hide, webhook: keep.webhook || '', controlKey: keep.controlKey || rid(6), publicUrl: keep.publicUrl || '',
    seenActions: [], log: [], logSeq: 0,
  };
}

function twElapsed(S, now) {
  const t = S.tw; if (!t.started) return 0;
  return now - t.started - t.paused - (t.pausedAt ? now - t.pausedAt : 0);
}
const words = (text) => String(text || '').trim().split(/\s+/).filter(Boolean);
function clean(text, max) { return String(text || '').replace(/[\u0000-\u001f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trimStart().slice(0, max); }
function defaultShown(n) { const out = []; for (let j = Math.max(0, n - DEFAULT_SHOWN); j < n; j++) out.push(j); return out; }
function students(S) { return Object.values(S.people).filter(p => p.role === 'student' && !p.removed).sort((a, b) => a.n - b.n); }
function personLabel(p) { return !p ? 'Kasra' : p.role === 'sophia' ? 'Sophia' : `Student ${p.color + 1}`; }
const sameArr = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Everything anyone submits goes into a log the control panel mirrors to the Google Doc.
function backup(S, now, kind, p, text, id) {
  if (!text) return;
  ++S.logSeq;
  S.log.push({ id: id || (S.epoch + '-' + S.logSeq), time: new Date(now).toISOString(), who: personLabel(p), kind, text });
  if (S.log.length > 3000) S.log.splice(0, S.log.length - 3000);
}

function makeTurn(cid, kind) { return { id: rid(6), cid, kind, status: 'pending', text: '', draft: '', shown: [], pub: [], lastPub: 0, start: 0, end: 0, sentAt: 0 }; }
function buildTurns(S) {
  if (S.built) { syncLateJoiners(S); return; }
  const first = S.turns.find(t => t.kind === 'first') || makeTurn(S.sophia, 'first');
  S.turns = [first, ...students(S).map(p => makeTurn(p.cid, 'student')), makeTurn(S.sophia, 'last')];
  for (const t of S.turns) if (t.kind !== 'student') t.cid = S.sophia;
  for (const t of S.turns) { const p = S.people[t.cid]; if (p && p.optOut && t.kind === 'student' && t.status === 'pending') t.status = 'skipped'; }
  S.built = true;
}
function syncLateJoiners(S) {
  if (!S.built) return;
  const have = new Set(S.turns.filter(t => t.kind === 'student').map(t => t.cid));
  const last = S.turns.find(t => t.kind === 'last');
  for (const p of students(S)) {
    if (have.has(p.cid)) continue;
    const t = makeTurn(p.cid, 'student'); if (p.optOut) t.status = 'skipped';
    if (last && last.status === 'pending') S.turns.splice(S.turns.indexOf(last), 0, t);
    else S.turns.push(t);
    if (S.tw.done && t.status === 'pending') S.tw.done = false;
  }
}
function remainingWriters(S, fromIdx) { let n = 0; for (let i = fromIdx; i < S.turns.length; i++) if (S.turns[i].status === 'pending' || S.turns[i].status === 'writing') n++; return n; }
function startTurn(S, i, now) {
  const t = S.turns[i]; const el = twElapsed(S, now);
  const remaining = S.totalSec * 1000 - el;
  const share = remaining / Math.max(1, remainingWriters(S, i));
  t.status = 'writing'; t.start = el; t.end = el + Math.max(MIN_TURN, share) + FLOOD_GRACE; t.draft = t.draft || '';
  S.tw.cur = i;
}
function advance(S, now) {
  const i = S.turns.findIndex(t => t.status === 'pending');
  if (i === -1) { S.tw.cur = -1; S.tw.done = true; return; }
  S.tw.done = false; startTurn(S, i, now);
}
function finishTurn(S, t, text, now, aid) {
  text = clean(text, MAX_CHARS).trim();
  if (!text) { t.status = 'skipped'; return; }
  t.text = text; t.status = 'sent'; t.sentAt = now;
  t.shown = defaultShown(words(text).length); t.pub = t.shown.slice(); t.lastPub = 0;
  backup(S, now, t.kind === 'first' ? 'first line' : t.kind === 'last' ? 'last line' : 'line', S.people[t.cid], text, aid);
}
const curTurn = (S) => S.tw.cur >= 0 ? S.turns[S.tw.cur] : null;
function sendLine(S, t, text, now, aid) {
  const wasCur = curTurn(S) === t;
  finishTurn(S, t, text, now, aid);
  if (wasCur) { S.tw.cur = -1; if (S.phase === 'm4' && !S.tw.pausedAt) advance(S, now); }
}

// Called on reads: moves the clock forward. Returns true if state changed.
function tick(S, now) {
  let dirty = false;
  if (S.phase === 'm4' && S.tw.started && !S.tw.pausedAt) {
    const t = curTurn(S);
    if (t && t.status === 'writing' && twElapsed(S, now) >= t.end) { sendLine(S, t, t.draft, now); dirty = true; }
    else if (!t && !S.tw.done) { advance(S, now); dirty = true; }
  }
  for (const t of S.turns) if (t.status === 'sent' && !S.revealed && !sameArr(t.pub, t.shown) && now - t.lastPub >= PICK_COOLDOWN) { t.pub = t.shown.slice(); t.lastPub = now; dirty = true; }
  return dirty;
}
// The next moment tick() would change something (so cheap polls can skip loading state).
function nextDeadline(S) {
  let d = Infinity;
  if (S.phase === 'm4' && S.tw.started && !S.tw.pausedAt) {
    const t = curTurn(S);
    if (t && t.status === 'writing') d = Math.min(d, S.tw.started + S.tw.paused + t.end);
    else if (!t && !S.tw.done) d = 0;
  }
  for (const t of S.turns) if (t.status === 'sent' && !S.revealed && !sameArr(t.pub, t.shown)) d = Math.min(d, t.lastPub + PICK_COOLDOWN);
  return d === Infinity ? 0 : d;
}

function act(S, cid, a, now) {
  if (a.aid) { if (S.seenActions.includes(a.aid)) return 'dup'; S.seenActions.push(a.aid); if (S.seenActions.length > 500) S.seenActions.splice(0, S.seenActions.length - 500); }
  let p = S.people[cid];
  if (p) p.seen = now;
  switch (a.type) {
    case 'join': {
      if (!p) p = S.people[cid] = { cid, n: S.seq++, role: null, color: -1, joined: now, seen: now, memories: '', memSent: false, answer: '', img: null, optOut: false };
      if (a.role === 'sophia') {
        const old = S.sophia && S.people[S.sophia];
        if (old && old.cid !== cid) { old.role = null; p.answer = p.answer || old.answer; p.memories = p.memories || old.memories; }
        p.role = 'sophia'; p.color = -1; S.sophia = cid;
        for (const t of S.turns) if (t.kind !== 'student') t.cid = cid;
      } else {
        if (S.sophia === cid) S.sophia = null;
        p.role = 'student';
        if (p.color < 0) { const used = new Set(students(S).map(s => s.color)); let c = 0; while (used.has(c)) c++; p.color = c; }
        syncLateJoiners(S);
      }
      p.removed = false;
      return true;
    }
    case 'memories': if (!p) return false; p.memories = String(a.text || '').replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, 4000); if (a.final) { p.memSent = true; backup(S, now, 'memories', p, p.memories, a.aid); } return true;
    case 'answer': if (!p || p.role !== 'sophia') return false; p.answer = clean(a.text, 1200).trim(); backup(S, now, 'picture of the class', p, p.answer, a.aid); return true;
    case 'optout': {
      if (!p) return false; p.optOut = !!a.on;
      for (const t of S.turns) {
        if (t.cid !== cid || t.kind !== 'student') continue;
        if (a.on && t.status === 'pending') t.status = 'skipped';
        else if (a.on && t.status === 'writing') { t.status = 'skipped'; if (curTurn(S) === t) { S.tw.cur = -1; if (!S.tw.pausedAt && S.phase === 'm4') advance(S, now); } }
        else if (!a.on && t.status === 'skipped' && !t.text) { t.status = 'pending'; S.tw.done = false; }
      }
      return true;
    }
    case 'draft': { const t = S.turns.find(t => t.id === a.turn && t.cid === cid); if (!t || t.status !== 'writing') return false; t.draft = clean(a.text, MAX_CHARS); return true; }
    case 'first': {
      if (!p || p.role !== 'sophia') return false;
      let t = S.turns.find(t => t.kind === 'first');
      if (!t) { t = makeTurn(cid, 'first'); S.turns.unshift(t); if (S.tw.cur >= 0) S.tw.cur++; }
      if (t.status === 'sent') return true;
      sendLine(S, t, a.text, now, a.aid); return true;
    }
    case 'send': {
      const t = S.turns.find(t => t.id === a.turn && t.cid === cid);
      if (!t || t.status !== 'writing') return false;
      sendLine(S, t, a.text, now, a.aid); return true;
    }
    case 'pick': {
      const t = S.turns.find(t => t.id === a.turn && t.cid === cid);
      if (!t || t.status !== 'sent' || S.revealed) return false;
      const n = words(t.text).length;
      let sh = [...new Set((a.shown || []).map(Number).filter(j => Number.isInteger(j) && j >= 0 && j < n))].sort((x, y) => x - y);
      const all = t.kind !== 'student' && a.all;
      if (all) sh = [...Array(n).keys()];
      if (!all && sh.length > MAX_SHOWN) return false;
      t.shown = sh;
      if (now - t.lastPub >= PICK_COOLDOWN) { t.pub = sh.slice(); t.lastPub = now; }
      return true;
    }
    case 'img': if (!p) return false; p.img = a.id; backup(S, now, 'image', p, 'photo ' + a.id); return true;
    case 'ping': return !!p;
  }
  return false;
}

function admin(S, a, now) {
  switch (a.type) {
    case 'expected': S.expected = Math.max(0, Math.min(200, +a.n || 0)); return true;
    case 'total': S.totalSec = Math.max(60, Math.min(3600, Math.round(+a.min * 60) || 600)); return true;
    case 'phase': {
      const ph = a.phase; if (!PHASES.includes(ph)) return false;
      if (ph === 'm3' || ph === 'm4') buildTurns(S);
      if (ph === 'm4' && !S.tw.started) { S.tw.started = now; S.tw.paused = 0; S.tw.pausedAt = null; }
      else if (ph === 'm4' && S.tw.pausedAt && S.phase !== 'm4') { S.tw.paused += now - S.tw.pausedAt; S.tw.pausedAt = null; }
      if (S.phase === 'm4' && ph !== 'm4' && ph !== 'reveal' && !S.tw.pausedAt && S.tw.started) S.tw.pausedAt = now;
      if (ph === 'reveal') {
        S.revealed = true; const t = curTurn(S); if (t && t.status === 'writing') finishTurn(S, t, t.draft, now); S.tw.cur = -1;
        for (const t of S.turns) if (t.status === 'sent') t.pub = t.shown.slice();
      } else S.revealed = false;
      S.phase = ph;
      if (ph === 'm4' && S.tw.cur < 0 && !S.tw.pausedAt) advance(S, now);
      return true;
    }
    case 'pause': if (S.phase !== 'm4' || !S.tw.started) return false;
      if (S.tw.pausedAt) { S.tw.paused += now - S.tw.pausedAt; S.tw.pausedAt = null; if (S.tw.cur < 0) advance(S, now); } else S.tw.pausedAt = now; return true;
    case 'skip': { const t = curTurn(S); if (!t) return false; if (t.draft.trim()) finishTurn(S, t, t.draft, now); else t.status = 'skipped'; S.tw.cur = -1; if (!S.tw.pausedAt) advance(S, now); return true; }
    case 'addmin': { S.totalSec += 60; const t = curTurn(S); if (t) t.end += 60000 / Math.max(1, remainingWriters(S, S.tw.cur)); return true; }
    case 'turnskip': { const t = S.turns.find(t => t.id === a.turn); if (!t) return false; if (t.status === 'pending') { t.status = 'skipped'; return true; } if (t.status === 'skipped' && !t.text) { t.status = 'pending'; S.tw.done = false; return true; } return false; }
    case 'role': { if (!S.people[a.cid]) return false; return act(S, a.cid, { type: 'join', role: a.role }, now); }
    case 'remove': { const p = S.people[a.cid]; if (!p) return false; p.removed = true; if (p.role === 'sophia') S.sophia = null; p.role = null; for (const t of S.turns) if (t.cid === a.cid && t.kind === 'student' && t.status === 'pending') t.status = 'skipped'; return true; }
    case 'webhook': S.webhook = String(a.url || '').trim().slice(0, 500); return true;
    case 'publicUrl': S.publicUrl = String(a.url || '').trim().slice(0, 300); return true;
    case 'testdoc': backup(S, now, 'test', null, 'Backup check from the control panel at ' + new Date(now).toISOString()); return true;
    case 'hide': S.hide = !!a.on; return true; // exquisite-corpse mode: only picked words show until the reveal
    case 'restart': { // back to the start, everyone stays joined with their color and role
      const keep = { people: S.people, sophia: S.sophia, seq: S.seq };
      for (const p of Object.values(keep.people)) Object.assign(p, { memories: '', memSent: false, answer: '', img: null, optOut: false });
      const k = fresh(S); for (const key of Object.keys(S)) delete S[key]; Object.assign(S, k, keep);
    } return true;
    case 'reset': if (a.confirm !== 'RESET') return false; { const k = fresh(S); for (const key of Object.keys(S)) delete S[key]; Object.assign(S, k); } return true;
  }
  return false;
}

function turnView(S, t, viewer, full) {
  const p = S.people[t.cid];
  const o = { id: t.id, kind: t.kind, status: t.status, color: p && p.role === 'student' ? p.color : -1, sophia: t.kind !== 'student' };
  if (t.status === 'writing') { o.start = S.tw.started + S.tw.paused + t.start; o.end = S.tw.started + S.tw.paused + t.end; o.paused = !!S.tw.pausedAt; o.typing = !!(t.draft && t.draft.trim()); }
  if (t.status === 'sent') {
    const w = words(t.text);
    if (full || S.revealed || !S.hide) o.tokens = w;
    else { const set = new Set(t.pub); o.tokens = w.map((x, j) => set.has(j) ? x : x.length); }
  }
  if (viewer && viewer === t.cid) { o.mine = true; o.text = t.text; o.shown = t.shown; o.pub = t.pub; o.lastPub = t.lastPub; if (t.status === 'writing') o.draft = t.draft; }
  return o;
}
function view(S, cid, role, now, extra = {}) {
  const isCtl = role === 'control';
  const me = cid && S.people[cid] && !S.people[cid].removed ? S.people[cid] : null;
  const o = {
    v: S.v, epoch: S.epoch, now, phase: S.phase, expected: S.expected, totalSec: S.totalSec, revealed: S.revealed, hide: !!S.hide,
    maxChars: MAX_CHARS, maxShown: MAX_SHOWN, cooldown: PICK_COOLDOWN, webhook: S.webhook, publicUrl: S.publicUrl,
    tw: { started: !!S.tw.started, elapsed: twElapsed(S, now), paused: !!S.tw.pausedAt, cur: S.tw.cur, done: S.tw.done },
    people: Object.values(S.people).filter(p => p.role && !p.removed).map(p => ({ role: p.role, color: p.color, memSent: p.memSent, answered: !!p.answer, img: p.img || null, online: now - (extra.seen && extra.seen[p.cid] || p.seen || 0) < 30000, ...(isCtl ? { cid: p.cid, n: p.n, optOut: p.optOut } : {}) })),
    sophiaAnswer: S.phase !== 'join' && S.sophia && S.people[S.sophia] ? S.people[S.sophia].answer : '',
    turns: S.turns.map(t => turnView(S, t, cid, isCtl && S.revealed)),
  };
  if (me) {
    o.me = { cid: me.cid, role: me.role, color: me.color, memories: me.memories, memSent: me.memSent, answer: me.answer, img: me.img, optOut: me.optOut };
    if (me.role === 'sophia') o.allMemories = students(S).filter(p => p.memories.trim()).map(p => ({ color: p.color, text: p.memories }));
  }
  if (isCtl) { o.controlKey = S.controlKey; o.log = S.log; }
  return o;
}

export { fresh, act, admin, tick, view, nextDeadline, rid, MAX_CHARS };
