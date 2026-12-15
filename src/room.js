// /room: the live projection for the demo. A collective attention map of every session, with the
// visitor in the other window of this browser drawn on top of it as it happens.
//
//  · Map: all grid images at their CLIP positions and k-means clusters from /cloud (layout.json),
//    brightness = the room's attention index, size = the room's total dwell.
//  · Right: "The forgotten" of every session, each line prefixed by a 4-character session code.
//  · Bottom: the room's numbers, with ticks for the current visitor. Bottom left: the visitor's grid.
//  · Statements (Truisms-style) from fixed templates with live numbers (roomStatements.js).
//
// The visitor arrives through the BroadcastChannel (broadcast.js): instantly, no server. Other
// sessions arrive by polling the read-only view v_most_exposures every 5 s (roomData.js). If the
// database can't be reached the page carries on with the live visitor only.
//
// After a session: the visitor's own animation full screen (their map reshuffled, their most, cut into
// their composite), then their results for 20 s, then the room's map and composite side by side
// (atlasStage.js / roomLive.js, as on /all) with statements, until the next visitor starts.
//
// Keys: F fullscreen · M mute · I images · W warp · S statements · R reset · E results · L room animation.
// Nothing here writes anywhere, and nothing here can affect the grid.

import { createCollective, POLL_MS } from './roomData.js';
import { loadManifest, tileUrl, byId } from './images.js';
import { imageLabel } from './imageLabel.js';
import { md5 } from './md5.js';
import { barStats, CATS, CAT_NAME } from './roomBars.js';
import { youStatements, roomStatements, withinStatements, pickStatement, lossEvent, endEvents, LOSS_STEPS } from './roomStatements.js';

const CHANNEL = 'attention-room';
const FONT = '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
const ACCENT = '#ff3b1f';                      // the one accent: the newest loss
const SUBS = ['art_historic', 'art_modern', 'news', 'ads'];
const PITCH = { art_historic: 220, art_modern: 330, news: 440, ads: 660 };
const BURST_MS = 420;                          // a tile collapsing into lines and noise
const MAX_FLASHES = 3;                         // per second, everything bright counted together
const END_FADE_MS = 1200;
const MASTER = 0.5, TONE = 0.16, CLICK = 0.35, TICK = 0.035;
const WARP_TAU = 2600;                         // ms: how slowly points move in and out of warp
const PULSE_MS = 800;
const params = new URLSearchParams(location.search);
const ST_EVERY = Math.max(4, Number(params.get('every')) || 9) * 1000;
// ?color=1: the page stays black and white, but the images and composites keep their colours.
const COLOR = params.get('color') === '1';
if (COLOR) document.documentElement.classList.add('color');
const ST_IN = 300, ST_HOLD = 3000, ST_OUT = 600, ST_GAP = 4000, ST_REPEAT = 60000;
const RESULTS_MS = 20000;                      // the results, before the room's animation takes over
const MOST_WAIT_MS = 15000;                    // how long to wait for the visitor's most after the end

const cv = document.getElementById('room');
const top = document.getElementById('room-top');
const stageEl = document.getElementById('room-stage');
const gMain = cv.getContext('2d'), gTop = top.getContext('2d');
let g = gMain;
let W = 0, H = 0, DPR = 1, u = 1, L = null;

// ---------------------------------------------------------------- state: the visitor (live)

const fresh = (t0 = 0) => ({ t0, seen: 0, kept: 0, lost: 0, lostUnseen: 0, shownBy: {}, dwellBy: {}, lastLook: {}, longest: null, steps: new Set(), kinds: {} });
const S = {
  live: false, everLive: false, paused: false, rows: 3, cols: 6, inputMode: null,
  sk: null, code: '····', saving: true, startedIso: null, dwellThr: 300, exposures: [],
  clock: { ts: 0, at: performance.now() },     // the grid's session clock (ms), as of room time `at`
  slots: [], c: fresh(), keptIds: new Set(), lostIds: new Set(), seenIds: new Set(),
  showThumbs: true, warp: false,
  end: { on: false, mix: 0, summary: null },
  most: null, mostImg: null, mostComp: null, mostCaption: '', roomComp: null, roomCompBusy: false,
};
const emptySlot = () => ({ state: 'empty', image_id: null, title: '', sub: '', src: null, attendTs: null, dwell: 0, kept: false, fill: 0, tau: 120, fadeAt: 0, fadeMs: 4000, burst: null, lastPulse: 0 });
function ensureSlots(n) { while (S.slots.length < n) S.slots.push(emptySlot()); }
function sessionNow() { return (S.live && !S.paused) ? S.clock.ts + (performance.now() - S.clock.at) : S.clock.ts; }
function tick(ts) { if (typeof ts === 'number') S.clock = { ts, at: performance.now() }; }
// 4 anonymous characters per session (session keys are md5 already; anything else is hashed first).
const codeOf = (sk) => (!sk ? '····' : /^[0-9a-f]{4}/.test(sk) ? sk.slice(0, 4) : md5(sk).slice(0, 4));

// ---------------------------------------------------------------- state: the room (collective)

let images = {};                 // manifest by id
let layout = null, items = [], itemById = new Map(), greyAtlas = null;
let C = null;                    // createCollective(...)
let kinds = {};                  // image id → kind (news topic, ad product, historic medium, modern style)
function kindCount(sub, id, f) {
  const k = kinds[id];
  if (!sub || !k) return;
  const t = ((S.c.kinds[sub] ||= {})[k] ||= { shown: 0, dwell: 0, zero: 0 });
  f(t);
}
let order = [], orderAgg = null; // draw order (small first), recomputed when the data changes
const forgotten = [];            // {code, wall, sub, title, dwell, text}
const listed = new Set();        // `${session_key}|${image_id}` already in the forgotten list
let lastLossAt = -1e9;
const pulses = [];               // {id, at, k, kind}
const queue = [];                // {at, fn}: animations released over the poll interval
const dim = new Map();           // image id → steps dimmed by the visitor's losses

// At most MAX_FLASHES bright onsets a second; past that, changes are drawn dimmer and slower.
const flashes = [];
function allowFlash(now) {
  while (flashes.length && now - flashes[0] > 1000) flashes.shift();
  if (flashes.length >= MAX_FLASHES) return false;
  flashes.push(now);
  return true;
}

// ---------------------------------------------------------------- events from the grid

function onMessage(m) {
  if (!m || typeof m !== 'object') return;
  const now = performance.now();
  switch (m.type) {
    case 'session_start':
      S.live = true; S.everLive = true; S.paused = false;
      S.rows = m.rows || 3; S.cols = m.cols || 6; S.inputMode = null;
      S.sk = null; S.code = '····'; S.startedIso = new Date().toISOString(); S.exposures = [];
      S.dwellThr = m.dwell_threshold_ms || 300;
      S.slots = []; ensureSlots(S.rows * S.cols);
      S.c = fresh(m.ts || 0); S.keptIds = new Set(); S.lostIds = new Set(); S.seenIds = new Set(); dim.clear();
      S.most = S.mostImg = S.mostComp = null; S.mostCaption = '';
      S.end = { on: false, mix: S.end.mix, summary: null };
      tick(m.ts); stopAllTones(); layoutAll();
      setPhase('live');
      break;
    case 'meta':
      S.inputMode = m.input_mode || null; S.saving = m.saving !== false;
      if (m.session_key) { S.sk = m.session_key; S.code = codeOf(m.session_key); }
      break;
    case 'state': catchUp(m); break;
    case 'shown': {
      tick(m.ts); ensureSlots(m.slot + 1);
      const img = images[m.image_id];
      const s = Object.assign(S.slots[m.slot], emptySlot(), { state: 'shown', image_id: m.image_id, title: img ? imageLabel(img) : (m.title || ''), sub: m.subcategory || '', src: m.src });
      S.seenIds.add(m.image_id);
      S.c.seen++; S.c.shownBy[s.sub] = (S.c.shownBy[s.sub] || 0) + 1;
      kindCount(s.sub, m.image_id, (t) => { t.shown++; });
      if (s.src) thumb(s.src);
      break;
    }
    case 'attend_start': {
      tick(m.ts); ensureSlots(m.slot + 1);
      const s = S.slots[m.slot];
      s.state = 'attended'; s.attendTs = m.ts; s.fadeAt = 0;
      const bright = allowFlash(now);
      s.tau = bright ? 70 : 450;
      s.lastPulse = now;
      pulses.push({ id: s.image_id, at: now, k: bright ? 1 : 0.5, kind: 'pulse' });
      toneOn(m.slot, s.sub || m.subcategory);
      break;
    }
    case 'attend_end': {
      tick(m.ts); ensureSlots(m.slot + 1);
      const s = S.slots[m.slot];
      const sub = s.sub || m.subcategory;
      S.c.dwellBy[sub] = (S.c.dwellBy[sub] || 0) + (m.dur || 0);
      S.c.lastLook[sub] = m.ts;
      kindCount(sub, m.image_id, (t) => { t.dwell += m.dur || 0; });
      s.dwell = m.total_dwell_ms ?? s.dwell; s.attendTs = null;
      if (s.state === 'attended') s.state = 'shown';
      s.tau = Math.max(180, s.tau);
      if (!S.c.longest || s.dwell > S.c.longest.ms) S.c.longest = { id: m.image_id, ms: s.dwell };
      if (m.kept && !s.kept) {
        s.kept = true; S.c.kept++; S.keptIds.add(m.image_id);
        mine(m.image_id, s.dwell, true);
      }
      toneOff(m.slot);
      break;
    }
    case 'fade_start': {
      tick(m.ts); ensureSlots(m.slot + 1);
      const s = S.slots[m.slot];
      if (s.state !== 'empty') { s.state = 'fading'; s.fadeAt = now; s.fadeMs = m.fade_ms || 4000; }
      break;
    }
    case 'gone': {
      tick(m.ts); ensureSlots(m.slot + 1);
      const s = S.slots[m.slot];
      toneOff(m.slot);
      const bright = allowFlash(now);
      s.burst = makeBurst(now, bright);
      const id = m.image_id;
      s.state = 'empty'; s.image_id = null; s.attendTs = null; s.fill = 0;
      click();
      mine(id, m.total_dwell_ms || 0, !!m.kept);
      if (!m.kept) {
        S.c.lost++;
        S.lostIds.add(id);
        if (!(m.total_dwell_ms > 0)) { S.c.lostUnseen++; kindCount(m.subcategory, id, (t) => { t.zero++; }); }
        dim.set(id, Math.min(3, (dim.get(id) || 0) + 1));
        pulses.push({ id, at: now, k: bright ? 1 : 0, kind: 'flicker' });
        addForgotten({ session_key: S.sk || 'live', image_id: id, total_dwell_ms: m.total_dwell_ms || 0 }, Date.now(), true);
        if (LOSS_STEPS.includes(S.c.lost) && !S.c.steps.has(S.c.lost)) { S.c.steps.add(S.c.lost); stEvent(lossEvent(S.c.lost)); }
      }
      break;
    }
    case 'pause': tick(m.ts); S.paused = true; break;
    case 'resume': tick(m.ts); S.paused = false; break;
    case 'session_end': {
      tick(m.ts); S.live = false; S.paused = false; stopAllTones();
      const ex = Array.isArray(m.exposures) ? m.exposures : [];
      const per = new Map();
      for (const e of ex) {
        const a = per.get(e.image_id) || { dwell: 0, kept: false };
        a.dwell += e.total_dwell_ms || 0; a.kept ||= !!e.kept;
        per.set(e.image_id, a);
      }
      for (const [id, a] of per) mine(id, a.dwell, a.kept);
      const kept = [...per].filter(([, a]) => a.kept).map(([id]) => id);
      kept.forEach((id) => S.keptIds.add(id));
      const lostIds = [...new Set(ex.filter((e) => !e.kept && e.outcome === 'faded').map((e) => e.image_id))].filter((id) => !per.get(id)?.kept);
      S.end.summary = { durationMs: m.ts, seen: ex.length || S.c.seen, kept, lost: S.c.lost, lostIds };
      S.exposures = ex;
      endEvents({ kept: kept.length, lost: S.c.lost }, roomFacts()).forEach(stEvent);
      setPhase('ending');
      break;
    }
    case 'most': S.most = m.most || null; if (S.most) loadMost(S.most); break;
    default: break;
  }
}

// The visitor's own rows go into the room's data at once (the database would add them later, or never
// with ?save=0); they share the visitor's session_key, so nothing is counted twice.
function mine(imageId, dwell, kept) {
  if (!C || !imageId) return;
  C.upsert({ session_key: S.sk || 'live', image_id: imageId, total_dwell_ms: dwell, attended: kept, started_at: S.startedIso });
}

// A /room opened mid-session asks the grid for the board as it is now.
function catchUp(m) {
  S.live = true; S.everLive = true; S.paused = !!m.paused;
  S.rows = m.rows || 3; S.cols = m.cols || 6;
  S.slots = []; ensureSlots(S.rows * S.cols);
  tick(m.ts);
  S.inputMode = m.input_mode || S.inputMode;
  S.c = fresh(0); S.keptIds = new Set();
  for (const e of m.exposures || []) {
    const k = e.subcategory || '';
    S.c.seen++;
    S.c.shownBy[k] = (S.c.shownBy[k] || 0) + 1;
    S.c.dwellBy[k] = (S.c.dwellBy[k] || 0) + (e.total_dwell_ms || 0);
    if (e.kept) { S.c.kept++; S.keptIds.add(e.image_id); }
    else if (e.outcome === 'faded') { S.c.lost++; if (!(e.total_dwell_ms > 0)) S.c.lostUnseen++; }
    if (!S.c.longest || e.total_dwell_ms > S.c.longest.ms) S.c.longest = { id: e.image_id, ms: e.total_dwell_ms || 0 };
  }
  LOSS_STEPS.filter((n) => n <= S.c.lost).forEach((n) => S.c.steps.add(n));
  for (const t of m.tiles || []) {
    if (t.slot == null || !t.image_id || t.state === 'empty' || t.state === 'gone') continue;
    ensureSlots(t.slot + 1);
    const img = images[t.image_id];
    const s = Object.assign(S.slots[t.slot], emptySlot(), { image_id: t.image_id, title: img ? imageLabel(img) : (t.title || ''), sub: t.subcategory || '', src: t.src });
    s.state = t.state === 'fading' ? 'fading' : t.attended_since != null ? 'attended' : 'shown';
    if (s.state === 'fading') s.fadeAt = performance.now();
    if (s.state === 'attended') { s.attendTs = t.attended_since; toneOn(t.slot, s.sub); }
    const e = (m.exposures || []).find((x) => x.image_id === t.image_id && !x.outcome);
    if (e) { s.dwell = e.total_dwell_ms || 0; s.kept = !!e.kept; }
    if (s.src) thumb(s.src);
  }
  layoutAll();
}

// ---------------------------------------------------------------- the room: polls

function addForgotten(row, wall, fromVisitor = false) {
  const k = row.session_key + '|' + row.image_id;
  if (listed.has(k)) return false;
  listed.add(k);
  const img = images[row.image_id];
  forgotten.unshift({ code: fromVisitor ? S.code : codeOf(row.session_key), wall, sub: img?.subcategory || '', title: img ? imageLabel(img) : 'Untitled', dwell: Math.round(row.total_dwell_ms || 0), text: null, you: fromVisitor });
  if (forgotten.length > 400) forgotten.length = 400;
  lastLossAt = performance.now();
  return true;
}

// Changes from other sessions: released one by one over the poll interval, never all at once.
function onPoll(changes) {
  const others = changes.filter((c) => c.row.session_key !== S.sk && c.row.session_key !== 'live');
  if (!others.length) return;
  const now = performance.now(), span = Math.max(1000, POLL_MS - 1000);
  others.forEach((c, i) => {
    queue.push({
      at: now + (i * span) / others.length,
      fn: (t) => {
        if (c.gained > 0 || c.row.attended) pulses.push({ id: c.row.image_id, at: t, k: allowFlash(t) ? 0.9 : 0.4, kind: 'pulse' });
        if (c.lostNow) addForgotten(c.row, Date.now());
        if (i < 10) soundTick();
      },
    });
  });
}

function seedForgotten() {
  const lost = C.rows().filter((r) => !r.attended).sort((a, b) => String(a.started_at || '').localeCompare(String(b.started_at || '')));
  for (const r of lost.slice(-300)) addForgotten(r, r.started_at ? Date.parse(r.started_at) : Date.now());
  lastLossAt = -1e9;
}

function roomFacts() {
  if (!C) return null;
  const A = C.aggregates();
  let worst = null;
  A.clusterIdx.forEach((v, i) => { if (v != null && (!worst || v < worst.idx)) worst = { idx: v, label: String(layout.clusters[i]?.label || '').toUpperCase() }; });
  return { sessions: A.sessions, keptTotal: A.kept, lostTotal: A.lost, neverLooked: A.neverLooked, index: A.index, worstCluster: worst, avgMs: A.avgMs };
}

function youFacts() {
  const sNow = sessionNow();
  const dwellBy = { ...S.c.dwellBy }, since = {};
  for (const s of S.slots) if (s.state === 'attended' && s.attendTs != null) dwellBy[s.sub] = (dwellBy[s.sub] || 0) + Math.max(0, sNow - s.attendTs);
  for (const k of Object.keys(S.c.shownBy)) {
    const looking = S.slots.some((s) => s.state === 'attended' && s.sub === k);
    since[k] = looking ? 0 : sNow - (S.c.lastLook[k] ?? S.c.t0);
  }
  const longest = S.c.longest && images[S.c.longest.id] ? { img: images[S.c.longest.id], ms: S.c.longest.ms } : null;
  const idx = visitorIndex();
  return { active: S.live, elapsedMs: sNow - S.c.t0, lost: S.c.lost, lostUnseen: S.c.lostUnseen, dwellBy, shownBy: S.c.shownBy, sinceLookBy: since, longest, index: Object.fromEntries(idx.map((r) => [r.k, r.idx])) };
}

function visitorIndex() {
  const sNow = sessionNow();
  const dwell = { ...S.c.dwellBy };
  for (const s of S.slots) if (s.state === 'attended' && s.attendTs != null) dwell[s.sub] = (dwell[s.sub] || 0) + Math.max(0, sNow - s.attendTs);
  const tD = SUBS.reduce((a, k) => a + (dwell[k] || 0), 0), tS = SUBS.reduce((a, k) => a + (S.c.shownBy[k] || 0), 0);
  return SUBS.map((k) => {
    const att = tD ? (dwell[k] || 0) / tD : 0, app = tS ? (S.c.shownBy[k] || 0) / tS : 0;
    return { k, idx: tD && app ? att / app : null };
  });
}

// ---------------------------------------------------------------- statements

const ST = { on: true, cur: null, start: 0, lastStart: -1e9, nextAt: performance.now() + 5000, lastWho: null, lastShown: new Map(), events: [] };
function stEvent(s) { if (ST.on) ST.events.push(s); }
function stShow(s, now) {
  ST.cur = s; ST.start = now; ST.lastStart = now; ST.lastWho = s.who; ST.lastShown.set(s.id, now);
  ST.nextAt = now + ST_EVERY;
}
function stUpdate(now) {
  if (ST.cur && now - ST.start > ST_IN + ST_HOLD + ST_OUT) ST.cur = null;
  if (ST.cur || !ST.on || now - ST.lastStart < ST_GAP) return;
  if (PH.name === 'personal' || PH.name === 'results') return;   // the visitor's own animation and results stay clear
  if (ST.events.length) { stShow(ST.events.shift(), now); return; }
  if (now < ST.nextAt) return;
  let s = null;
  try {
    const room = roomFacts();
    const yf = youFacts();
    const youList = youStatements(yf, room);
    if (yf.active && yf.elapsedMs >= 30000) youList.push(...withinStatements(S.c.kinds, { who: 'YOU', minN: 3 }));
    const roomList = roomStatements(room);
    if (room && room.sessions >= 3) roomList.push(...withinStatements(C.aggregates().kinds, { who: 'THE ROOM', minN: 10 }));
    s = pickStatement({ you: youList, room: roomList, lastWho: ST.lastWho, lastShown: ST.lastShown, now, repeatMs: ST_REPEAT });
  } catch (e) { console.warn('room: statement', e); }
  if (s) stShow(s, now); else ST.nextAt = now + 2000;
}
function stAlpha(now) {
  if (!ST.cur) return 0;
  const t = now - ST.start;
  if (t < ST_IN) return t / ST_IN;
  if (t < ST_IN + ST_HOLD) return 1;
  return Math.max(0, 1 - (t - ST_IN - ST_HOLD) / ST_OUT);
}
function drawStatement(now, a) {
  if (!ST.cur || a <= 0) return;
  const x = Math.round(W * 0.07), maxW = W * 0.86;
  let size = H * 0.095, lines;
  for (;;) {
    g.font = `700 ${size}px ${FONT}`; spacing(-0.01);
    lines = wrap(ST.cur.text, maxW);
    if (lines.length <= 2 || size < H * 0.045) break;
    size *= 0.92;
  }
  lines = lines.slice(0, 2);
  const lh = size * 1.08, blockH = lines.length * lh;
  const y0 = H * 0.47 - blockH / 2;
  text(ST.cur.who, x + 4 * u, y0 - 18 * u, { size: 14, weight: 500, track: 0.24, alpha: a * 0.8, raw: true });
  g.globalAlpha = a; g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'top';
  g.font = `700 ${size}px ${FONT}`; spacing(-0.01);
  lines.forEach((ln, i) => g.fillText(ln, x, y0 + i * lh));
  spacing(0);
}
function wrap(str, maxW) {
  const words = String(str).split(/\s+/), out = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (g.measureText(t).width <= maxW || !cur) cur = t; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out;
}

// ---------------------------------------------------------------- images (greyscale, high contrast)

const thumbs = new Map();   // src|size → {c: canvas|null}
function thumb(src, size = 192) {
  const key = src + '|' + size;
  let t = thumbs.get(key);
  if (t) return t.c;
  t = { c: null }; thumbs.set(key, t);
  if (thumbs.size > 600) thumbs.delete(thumbs.keys().next().value);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  img.onload = () => { try { t.c = grey(img, size); } catch { t.c = null; } };
  img.src = src;
  return null;
}
function grey(source, size, { square = true, w: ow, h: oh } = {}) {
  const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height;
  const c = document.createElement('canvas');
  const x = c.getContext('2d', { willReadFrequently: true });
  if (square) {
    const k = Math.min(sw, sh);
    c.width = c.height = size;
    x.drawImage(source, (sw - k) / 2, (sh - k) / 2, k, k, 0, 0, size, size);
  } else {
    c.width = ow || sw; c.height = oh || sh;
    x.drawImage(source, 0, 0, c.width, c.height);
  }
  if (COLOR) return c;
  try {
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) {
      let v = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
      v = (v - 128) * 1.55 + 128;
      p[i] = p[i + 1] = p[i + 2] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    x.putImageData(d, 0, 0);
  } catch {
    // Images from another host without CORS: the browser's filter instead.
    x.clearRect(0, 0, c.width, c.height);
    x.filter = 'grayscale(1) contrast(1.55)';
    if (square) { const k = Math.min(sw, sh); x.drawImage(source, (sw - k) / 2, (sh - k) / 2, k, k, 0, 0, size, size); }
    else x.drawImage(source, 0, 0, c.width, c.height);
  }
  return c;
}

let mostCtx = null;
async function mostTools() {
  return (mostCtx ||= (async () => {
    const MV = await import('./mostView.js');
    const all = await MV.allImagesById(Object.values(images));
    return { MV, all };
  })());
}
async function loadMost(most) {
  try {
    const { MV, all } = await mostTools();
    const img = all[most.most_image_id];
    if (img) {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.src = MV.imageUrl(img);
      await el.decode();
      S.mostImg = grey(el, 900);
      S.mostCaption = imageLabel(img);
    }
    if (most.most_composite) {
      const c = MV.compositeCanvas(most.most_composite, all, { pixelRatio: 1 });
      await c.ready;
      S.mostComp = grey(c, 900);
    }
  } catch (e) { console.warn('room: the most could not be shown', e); }
}
// The room's composite (or most), for the end view; computed in this browser from the same rows.
async function loadRoomMost() {
  if (S.roomCompBusy || !C || C.aggregates().sessions < 1) return;
  S.roomCompBusy = true;
  try {
    const [{ MV, all }, { computeRoomMost }] = await Promise.all([mostTools(), import('./most.js')]);
    const ctx = await MV.loadMostContext();
    if (!ctx) return;
    const most = computeRoomMost(C.rows(), ctx, {});
    if (!most) return;
    if (most.most_composite) {
      const c = MV.compositeCanvas(most.most_composite, all, { pixelRatio: 1 });
      await c.ready;
      S.roomComp = { c: grey(c, 900), label: "THE ROOM'S COMPOSITE", cap: `real fragments of what ${C.aggregates().sessions} sessions kept` };
    } else if (all[most.most_image_id]) {
      const el = new Image(); el.crossOrigin = 'anonymous'; el.src = MV.imageUrl(all[most.most_image_id]); await el.decode();
      S.roomComp = { c: grey(el, 900), label: "THE ROOM'S MOST", cap: imageLabel(all[most.most_image_id]) };
    }
  } catch (e) { console.warn('room: the room\'s most could not be shown', e); }
  finally { S.roomCompBusy = false; }
}

// ---------------------------------------------------------------- sound

const A = { ctx: null, master: null, noise: null, muted: false, voices: new Map() };
function audioStart() {
  try {
    if (A.ctx) { if (A.ctx.state === 'suspended') A.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    A.ctx = new AC();
    A.master = A.ctx.createGain();
    A.master.gain.value = A.muted ? 0 : MASTER;
    const comp = A.ctx.createDynamicsCompressor();
    A.master.connect(comp).connect(A.ctx.destination);
    const n = Math.round(A.ctx.sampleRate * 0.05);
    A.noise = A.ctx.createBuffer(1, n, A.ctx.sampleRate);
    const ch = A.noise.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = Math.random() * 2 - 1;
    S.slots.forEach((s, i) => { if (s.state === 'attended') toneOn(i, s.sub); });
  } catch (e) { console.warn('room: no sound', e); A.ctx = null; }
}
function toneOn(slot, sub) {
  if (!A.ctx) return;
  toneOff(slot);
  try {
    const o = A.ctx.createOscillator(), gn = A.ctx.createGain(), t = A.ctx.currentTime;
    o.type = 'sine';
    o.frequency.value = PITCH[sub] || 550;
    gn.gain.setValueAtTime(0, t);
    gn.gain.setTargetAtTime(TONE, t, 0.05);
    o.connect(gn).connect(A.master);
    o.start(t);
    A.voices.set(slot, { o, gn });
  } catch { /* ignore */ }
}
function toneOff(slot) {
  const v = A.voices.get(slot);
  if (!v || !A.ctx) return;
  A.voices.delete(slot);
  try {
    const t = A.ctx.currentTime;
    v.gn.gain.cancelScheduledValues(t);
    v.gn.gain.setValueAtTime(v.gn.gain.value, t);
    v.gn.gain.setTargetAtTime(0, t, 0.08);
    v.o.stop(t + 0.6);
  } catch { /* ignore */ }
}
function stopAllTones() { [...A.voices.keys()].forEach(toneOff); }
function click() {
  if (!A.ctx || !A.noise) return;
  try {
    const t = A.ctx.currentTime, s = A.ctx.createBufferSource(), hp = A.ctx.createBiquadFilter(), gn = A.ctx.createGain();
    s.buffer = A.noise;
    hp.type = 'highpass'; hp.frequency.value = 1800;
    gn.gain.setValueAtTime(CLICK, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    s.connect(hp).connect(gn).connect(A.master);
    s.start(t); s.stop(t + 0.04);
  } catch { /* ignore */ }
}
// Another session's change: a very quiet, very short tick.
function soundTick() {
  if (!A.ctx) return;
  try {
    const t = A.ctx.currentTime, o = A.ctx.createOscillator(), gn = A.ctx.createGain();
    o.type = 'sine'; o.frequency.value = 2400 + Math.random() * 400;
    gn.gain.setValueAtTime(TICK, t);
    gn.gain.exponentialRampToValueAtTime(0.0005, t + 0.015);
    o.connect(gn).connect(A.master);
    o.start(t); o.stop(t + 0.02);
  } catch { /* ignore */ }
}
function toggleMute() {
  A.muted = !A.muted;
  if (A.ctx) A.master.gain.setTargetAtTime(A.muted ? 0 : MASTER, A.ctx.currentTime, 0.05);
}

// ---------------------------------------------------------------- the burst (a lost tile)

function makeBurst(now, bright) {
  // Fixed bars and grains, generated once: they collapse and drift, they don't strobe.
  let r = (Math.random() * 2 ** 31) | 0;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const bars = [], grains = [];
  for (let i = 0; i < 30; i++) bars.push({ x: rnd(), w: rnd() < 0.7 ? 1 : 1 + Math.floor(rnd() * 3), h: 0.4 + rnd() * 0.6, d: rnd() * 0.35 });
  for (let i = 0; i < 60; i++) grains.push({ x: rnd(), y: rnd(), vx: (rnd() - 0.5) * 0.5, vy: (rnd() - 0.5) * 0.5 });
  return { at: now, k: bright ? 1 : 0.4, bars, grains };
}
function drawBurst(b, x, y, s, now) {
  const p = (now - b.at) / BURST_MS;
  if (p >= 1) return false;
  g.save();
  g.beginPath(); g.rect(x, y, s, s); g.clip();
  g.fillStyle = '#fff';
  const cy = y + s / 2;
  for (const bar of b.bars) {
    const q = Math.min(1, Math.max(0, (p - bar.d) / (1 - bar.d)));
    const h = s * bar.h * (1 - q) * (1 - q);
    if (h < 0.5) continue;
    g.globalAlpha = fadeAll * b.k * (1 - q);
    g.fillRect(Math.round(x + bar.x * s), cy - h / 2, bar.w, h);
  }
  g.globalAlpha = fadeAll * b.k * (1 - p) * 0.9;
  const t = p * BURST_MS / 1000;
  for (const gr of b.grains) g.fillRect(x + (gr.x + gr.vx * t) * s, y + (gr.y + gr.vy * t) * s, 1, 1);
  g.restore();
  return true;
}

// ---------------------------------------------------------------- layout and type

let fadeAll = 1;   // multiplies every alpha: dimming behind statements, cross-fade to the end view
function font(px, weight = 400) { g.font = `${weight} ${Math.round(px * u * 10) / 10}px ${FONT}`; }
function spacing(em) { if ('letterSpacing' in g) g.letterSpacing = `${em}em`; }
function text(str, x, y, { size = 12, weight = 400, alpha = 1, color = '#fff', align = 'left', base = 'alphabetic', track = 0, raw = false } = {}) {
  font(size, weight); spacing(track);
  g.globalAlpha = alpha * (raw ? 1 : fadeAll); g.fillStyle = color; g.textAlign = align; g.textBaseline = base;
  g.fillText(str, x, y);
  spacing(0);
}
function hair(x0, y0, x1, y1, alpha = 1, dash = null) {
  g.globalAlpha = alpha * fadeAll; g.strokeStyle = '#fff'; g.lineWidth = 1;
  g.setLineDash(dash || []);
  g.beginPath(); g.moveTo(Math.round(x0) + 0.5, Math.round(y0) + 0.5); g.lineTo(Math.round(x1) + 0.5, Math.round(y1) + 0.5); g.stroke();
  g.setLineDash([]);
}
function fit(str, maxW) {
  str = String(str ?? '');
  if (g.measureText(str).width <= maxW) return str;
  let lo = 0, hi = str.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (g.measureText(str.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1; }
  return str.slice(0, lo) + '…';
}
const pad2 = (n) => String(n).padStart(2, '0');
const pad3 = (n) => String(n).padStart(3, '0');
function clockText(ms) {
  ms = Math.max(0, Math.floor(ms));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return (h ? h + ':' + pad2(m) : pad2(m)) + ':' + pad2(s) + '.' + pad3(ms % 1000);
}
function wallText(t) { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`; }
const SUB = (s) => String(s || '').toUpperCase();
const num = (n) => Math.round(n || 0).toLocaleString('en-US');

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  top.width = cv.width; top.height = cv.height;
  u = Math.min(W / 1920, H / 1080);
  layoutAll();
}
function layoutAll() {
  if (!W) return;
  const m = 40 * u, top = m + 64 * u, barH = 150 * u, barY = H - m - barH;
  const colW = Math.round(W * 0.29), colX = W - m - colW;
  // the visitor's grid, large, on the left; the map in the space between it and the list
  const gap = Math.round(6 * u);
  const cell = Math.floor(Math.min(64 * u, (W * 0.21 - (S.cols - 1) * gap) / S.cols, (barY - top - 120 * u - (S.rows - 1) * gap) / S.rows));
  const iw = S.cols * cell + (S.cols - 1) * gap, ih = S.rows * cell + (S.rows - 1) * gap;
  const rx0 = m + iw + 48 * u, rx1 = colX - 40 * u, ry0 = top, ry1 = barY - 28 * u;
  const side = Math.min(rx1 - rx0, ry1 - ry0) * 0.95;
  L = {
    m, top, barH, barY, colW, colX,
    mapX: rx0 + (rx1 - rx0 - side) / 2, mapY: ry0 + (ry1 - ry0 - side) / 2, side,
    cell, gap, ix: m, iy: Math.round(ry1 - ih), iw, ih,
    listY0: top, listY1: barY - 24 * u,
  };
  for (const f of forgotten) f.text = null;
}

// ---------------------------------------------------------------- drawing

let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(100, now - lastFrame); lastFrame = now;
  try {
    while (queue.length && queue[0].at <= now) queue.shift().fn(now);
    stUpdate(now);
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (!L) layoutAll();
    const target = S.end.on ? 1 : 0;
    S.end.mix += (target - S.end.mix) * Math.min(1, dt / (END_FADE_MS / 4));
    if (Math.abs(S.end.mix - target) < 0.002) S.end.mix = target;
    phaseStep(now);
    const sa = stAlpha(now), behind = 1 - 0.7 * sa;   // everything dims to 30 % under a statement
    const anim = PH.name === 'personal' || PH.name === 'roomloop';
    PH.mix += ((anim ? 1 : 0) - PH.mix) * Math.min(1, dt / 250);
    stageEl.style.opacity = String(PH.mix * behind);
    if (PH.mix > 0.01) drawAnimFrame(now, PH.mix * behind);
    if (S.end.mix < 1 && PH.mix < 0.99) drawLive(now, dt, (1 - S.end.mix) * (1 - PH.mix) * behind);
    else stepWarp(dt);
    if (S.end.mix > 0) drawEnd(now, S.end.mix * behind);
    gTop.setTransform(DPR, 0, 0, DPR, 0, 0);
    gTop.clearRect(0, 0, W, H);
    g = gTop;
    try { drawStatement(now, sa); } finally { g = gMain; }
  } catch (e) { console.warn('room: frame', e); }
  requestAnimationFrame(frame);
}

function drawLive(now, dt, alpha) {
  fadeAll = alpha;
  const { m } = L;
  stepWarp(dt);
  drawMap(now);
  drawInset(now, dt);
  drawLinks(now);
  drawForgotten(now);
  drawBar();

  // header
  text('ATTENTION GRID', m, m + 14 * u, { size: 13, weight: 500, track: 0.2 });
  text('/ ROOM', m + 190 * u, m + 14 * u, { size: 13, alpha: 0.5, track: 0.2 });
  let you;
  if (typeof BroadcastChannel === 'undefined') you = 'THIS BROWSER CANNOT RECEIVE THE LIVE FEED';
  else if (!S.everLive) you = 'NO VISITOR · OPEN / IN ANOTHER WINDOW OF THIS BROWSER';
  else if (!S.live) you = 'SESSION ENDED';
  else you = (S.paused ? 'PAUSED' : 'LIVE') + ' · ' + (S.inputMode ? S.inputMode.toUpperCase() : 'INPUT …') + ` · ${S.rows}×${S.cols}`;
  text(you, W - m, m + 14 * u, { size: 12, align: 'right', track: 0.16, alpha: S.live && !S.paused ? 1 : 0.6 });
  text(roomStatus(), W - m, m + 32 * u, { size: 10, align: 'right', track: 0.16, alpha: 0.55 });
  const flags = [!A.ctx ? 'SOUND: PRESS ANY KEY' : A.muted ? 'SOUND: MUTED' : 'SOUND: ON', S.warp ? 'WARP' : null, ST.on ? null : 'STATEMENTS OFF'].filter(Boolean).join(' · ');
  text(flags, W - m, m + 48 * u, { size: 10, align: 'right', track: 0.16, alpha: 0.4 });
  hair(m, m + 56 * u, W - m, m + 56 * u, 0.25);
  drawKeys();
  fadeAll = 1;
}

// The keys, small, bottom right of every screen, for whoever runs the projection.
const KEYS = 'F FULL SCREEN · M MUTE · I IMAGES · W WARP · S STATEMENTS · R RESET · E RESULTS · L ROOM ANIMATION';
function drawKeys() {
  text(KEYS, W - 40 * u, H - 16 * u, { size: 10, align: 'right', track: 0.14, alpha: 0.45 });
}

function roomStatus() {
  if (!C) return 'THE ROOM: LOADING';
  const n = C.aggregates().sessions;
  const ses = `${num(n)} SESSION${n === 1 ? '' : 'S'}`;
  if (C.status === 'live') return `THE ROOM: ${ses} · UPDATED ${Math.max(0, Math.round((Date.now() - C.lastOk) / 1000))} S AGO`;
  if (C.status === 'stale') return `THE ROOM: ${ses} · DATABASE NOT ANSWERING, RETRYING`;
  if (C.status === 'loading') return 'THE ROOM: LOADING';
  return `THE ROOM: LOCAL ONLY · ${ses}`;
}

// --- the map

function mapXY(it) { return [L.mapX + it.x * L.side, L.mapY + it.y * L.side]; }

// Warp: each point relaxes towards the balance of three forces: a pull to the centre that grows with
// its attention index, a push outward if nobody ever looked at it, and a loose spring to its CLIP
// position. Off: everything eases back to the CLIP positions. Slow and continuous (time constant 2.6 s).
function stepWarp(dt) {
  if (!items.length) return;
  const A = C ? C.aggregates() : null, k = 1 - Math.exp(-dt / WARP_TAU);
  for (const it of items) {
    let tx = it.ox, ty = it.oy;
    if (S.warp && A) {
      const a = A.perImage.get(it.id);
      const f = a?.dwell > 0 ? 1 / (1 + 1.4 * (a.idx || 0)) : 1.28;
      tx = 0.5 + (it.ox - 0.5) * f; ty = 0.5 + (it.oy - 0.5) * f;
      tx = Math.max(-0.06, Math.min(1.06, tx)); ty = Math.max(-0.06, Math.min(1.06, ty));
    }
    it.x += (tx - it.x) * k; it.y += (ty - it.y) * k;
  }
}

function sizeOf(a, A, base) {
  if (!(a?.dwell > 0)) return base * 0.55;
  return Math.min(base * 2.6, base * (0.7 + 1.7 * Math.sqrt(a.dwell / A.maxDwell)));
}
function alphaOf(a, id) {
  let v = a?.dwell > 0 && a.idx != null ? Math.min(1, 0.2 + 0.5 * a.idx) : 0.07;   // never attended: near black
  const d = dim.get(id);
  if (d) v *= 1 - 0.2 * d;
  return v;
}

function drawMap(now) {
  if (!items.length) {
    text('loading the map…', L.mapX + L.side / 2, L.mapY + L.side / 2, { size: 11, align: 'center', alpha: 0.4 });
    return;
  }
  const A = C.aggregates();
  if (orderAgg !== A) { order = [...items].sort((p, q) => (A.perImage.get(p.id)?.dwell || 0) - (A.perImage.get(q.id)?.dwell || 0)); orderAgg = A; }
  const base = L.side / 52;
  const atlasOn = S.showThumbs && greyAtlas;
  const { thumb: ts, per_row: per } = layout.atlas;
  g.fillStyle = '#fff';
  for (const it of order) {
    const a = A.perImage.get(it.id);
    const s = sizeOf(a, A, base), [x, y] = mapXY(it);
    g.globalAlpha = fadeAll * alphaOf(a, it.id);
    if (atlasOn) g.drawImage(greyAtlas, (it.a % per) * ts, Math.floor(it.a / per) * ts, ts, ts, x - s / 2, y - s / 2, s, s);
    else g.fillRect(x - s / 2, y - s / 2, s, s);
  }
  // pulses and flickers
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i], t = (now - p.at) / PULSE_MS;
    if (t >= 1) { pulses.splice(i, 1); continue; }
    const it = itemById.get(p.id);
    if (!it) continue;
    const a = A.perImage.get(it.id), s = sizeOf(a, A, base), [x, y] = mapXY(it);
    if (p.kind === 'flicker') {
      if (p.k > 0 && t < 0.14) { g.globalAlpha = fadeAll * p.k * 0.9; g.fillStyle = '#fff'; g.fillRect(x - s / 2 - 1, y - s / 2 - 1, s + 2, s + 2); }
    } else {
      const r = s / 2 + 22 * u * t;
      g.globalAlpha = fadeAll * p.k * (1 - t) * 0.85; g.strokeStyle = '#fff'; g.lineWidth = 1;
      g.strokeRect(Math.round(x - r) + 0.5, Math.round(y - r) + 0.5, Math.round(2 * r), Math.round(2 * r));
    }
  }
  // cluster labels, where their images are now
  const cx = new Float64Array(layout.clusters.length), cy = new Float64Array(layout.clusters.length), cn = new Float64Array(layout.clusters.length);
  for (const it of items) { cx[it.c] += it.x; cy[it.c] += it.y; cn[it.c]++; }
  font(9); spacing(0.14);
  layout.clusters.forEach((c, i) => {
    if (!cn[i]) return;
    const x = L.mapX + (cx[i] / cn[i]) * L.side, y = L.mapY + (cy[i] / cn[i]) * L.side;
    const label = c.label.toUpperCase(), w = g.measureText(label).width + 10 * u;
    g.globalAlpha = fadeAll * 0.72; g.fillStyle = '#000';
    g.fillRect(x - w / 2, y - 8 * u, w, 16 * u);
  });
  spacing(0);
  layout.clusters.forEach((c, i) => {
    if (!cn[i]) return;
    const x = L.mapX + (cx[i] / cn[i]) * L.side, y = L.mapY + (cy[i] / cn[i]) * L.side;
    text(c.label.toUpperCase(), x, y, { size: 9, align: 'center', base: 'middle', track: 0.14, alpha: 0.8 });
  });
}

// --- the visitor's grid, small, bottom left

function drawInset(now, dt) {
  const { ix, iy, cell, gap, iw } = L;
  const sNow = sessionNow();
  const label = S.everLive
    ? `YOU · ${S.code}${S.live ? '' : ' · ENDED'}`
    : 'YOU · NO VISITOR';
  text(label, ix, iy - 46 * u, { size: 12, weight: 500, track: 0.18, alpha: 0.9 });
  if (S.everLive) {
    text(`${clockText(sNow - S.c.t0)}   SEEN ${S.c.seen}  KEPT ${S.c.kept}  LOST ${S.c.lost}`, ix, iy - 26 * u, { size: 11, track: 0.08, alpha: 0.65 });
  }
  g.globalAlpha = fadeAll * 0.85; g.fillStyle = '#000';
  g.fillRect(ix - 6 * u, iy - 6 * u, iw + 12 * u, L.ih + 12 * u);
  const n = S.rows * S.cols;
  for (let i = 0; i < n; i++) {
    const s = S.slots[i] || emptySlot();
    const r = Math.floor(i / S.cols), c = i % S.cols;
    const x = ix + c * (cell + gap), y = iy + r * (cell + gap);
    const want = s.state === 'attended' ? 1 : 0;
    s.fill += (want - s.fill) * (1 - Math.exp(-dt / s.tau));
    if (s.fill < 0.002) s.fill = 0;
    const p = s.state === 'fading' ? Math.min(1, (now - s.fadeAt) / s.fadeMs) : 0;
    const present = s.state !== 'empty';
    if (present) {
      const img = S.showThumbs && s.src ? thumb(s.src) : null;
      if (img) { g.globalAlpha = fadeAll * 0.9 * (1 - p); g.drawImage(img, x + 1, y + 1, cell - 2, cell - 2); }
      if (s.fill > 0) { g.globalAlpha = fadeAll * s.fill; g.fillStyle = '#fff'; g.fillRect(x, y, cell, cell); }
      if (s.state === 'attended' && s.attendTs != null) {
        text(String(Math.floor(Math.max(0, sNow - s.attendTs))), x + cell / 2, y + cell / 2, { size: Math.max(9, cell / u * 0.22), weight: 500, color: '#000', align: 'center', base: 'middle' });
      }
      if (s.state === 'fading') { g.globalAlpha = fadeAll; g.fillStyle = '#fff'; g.fillRect(x, y + cell - 2, cell * (1 - p), 2); }
    }
    if (s.burst && !drawBurst(s.burst, x, y, cell, now)) s.burst = null;
    g.globalAlpha = fadeAll * (present ? (s.state === 'fading' ? 0.8 : 0.7) : 0.22);
    g.strokeStyle = '#fff'; g.lineWidth = 1;
    g.setLineDash(s.state === 'fading' ? [2, 2] : []);
    g.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, cell - 1, cell - 1);
    g.setLineDash([]);
  }
}

// A thin line from the attended cell to its image on the map; the point pulses while it is looked at.
function drawLinks(now) {
  const { ix, iy, cell, gap } = L;
  S.slots.forEach((s, i) => {
    if (s.state !== 'attended' || !s.image_id) return;
    const it = itemById.get(s.image_id);
    if (!it) return;
    const r = Math.floor(i / S.cols), c = i % S.cols;
    const x0 = ix + c * (cell + gap) + cell / 2, y0 = iy + r * (cell + gap) + cell / 2;
    const [x1, y1] = mapXY(it);
    hair(x0, y0, x1, y1, 0.75 * s.fill);
    if (now - s.lastPulse > 1100) { s.lastPulse = now; pulses.push({ id: s.image_id, at: now, k: 0.55, kind: 'pulse' }); }
  });
}

// --- the forgotten, all sessions

function drawForgotten(now) {
  const { colX, colW, listY0, listY1 } = L;
  text('THE FORGOTTEN', colX, listY0 + 10 * u, { size: 11, weight: 500, track: 0.2 });
  text('ALL SESSIONS', colX + colW, listY0 + 10 * u, { size: 9, align: 'right', track: 0.16, alpha: 0.5 });
  hair(colX, listY0 + 22 * u, colX + colW, listY0 + 22 * u, 0.5);
  const lh = 19 * u, y0 = listY0 + 46 * u;
  const slide = lh * Math.max(0, 1 - (now - lastLossAt) / 140);
  g.save();
  g.beginPath(); g.rect(colX, y0 - 13 * u, colW, listY1 - y0 + 13 * u); g.clip();   // rows slide in from under the rule
  font(11);
  const cW = g.measureText('0000  ').width, tW = g.measureText('00:00:00.000  ').width, sW = g.measureText('ART_HISTORIC  ').width, dW = g.measureText('dwell 0000ms').width;
  const maxRows = Math.ceil((listY1 - y0) / lh) + 1;
  for (let i = 0; i < Math.min(forgotten.length, maxRows); i++) {
    const f = forgotten[i];
    const y = y0 + i * lh - slide;
    const a = 1 - (i / maxRows) * 0.7;
    const color = i === 0 && now - lastLossAt < 1500 ? ACCENT : '#fff';
    if (!f.text) { font(11); f.text = fit(f.title, colW - cW - tW - sW - dW - 12 * u); }
    text(f.code, colX, y, { size: 11, alpha: a * (f.you ? 1 : 0.55), color, weight: f.you ? 500 : 400 });
    text(wallText(f.wall), colX + cW, y, { size: 11, alpha: a * 0.5, color });
    text(SUB(f.sub), colX + cW + tW, y, { size: 11, alpha: a * 0.75, color });
    text(f.text, colX + cW + tW + sW, y, { size: 11, alpha: a, color });
    text(f.dwell > 0 ? `dwell ${f.dwell}ms` : 'never seen', colX + colW, y, { size: 11, alpha: a * 0.55, align: 'right', color });
  }
  g.restore();
  if (!forgotten.length) text('nothing lost yet', colX, y0, { size: 11, alpha: 0.35 });
}

// --- the room's numbers, with the visitor's ticks

function drawBar() {
  const { m, barY } = L;
  hair(m, barY, W - m, barY, 0.5);
  const y1 = barY + 30 * u;
  const A = C ? C.aggregates() : { sessions: 0, seen: 0, kept: 0, lost: 0, index: {}, share: {} };
  text('THE ROOM', m, y1, { size: 10, weight: 500, track: 0.2, alpha: 0.8 });
  [['SESSIONS', A.sessions], ['SEEN', A.seen], ['KEPT', A.kept], ['LOST', A.lost]].forEach(([k, v], i) => {
    const x = m + i * 150 * u;
    text(k, x, y1 + 26 * u, { size: 10, track: 0.2, alpha: 0.55 });
    text(num(v), x, y1 + 70 * u, { size: 36, weight: 500 });
  });
  const ix = Math.max(m + 640 * u, W * 0.4), iw = W - m - ix;
  text('ATTENTION INDEX', ix, y1, { size: 10, track: 0.2, alpha: 0.55 });
  text('bar = the room · solid tick = you · dashed = 1.00, in step with appearances', ix + iw, y1, { size: 9, align: 'right', alpha: 0.4 });
  const you = Object.fromEntries(visitorIndex().map((r) => [r.k, r.idx]));
  const labW = 150 * u, numW = 70 * u, barW = iw - labW - numW - 170 * u, MAXI = 3, rowH = 24 * u;
  SUBS.forEach((k, i) => {
    const yy = y1 + 28 * u + i * rowH, v = A.index[k] ?? null;
    text(SUB(k), ix, yy, { size: 11, track: 0.12, alpha: 0.85 });
    text(v == null ? '—' : v.toFixed(2), ix + labW + numW - 10 * u, yy, { size: 13, weight: 500, align: 'right' });
    const bx = ix + labW + numW, by = yy - 5 * u;
    hair(bx, by, bx + barW, by, 0.2);
    if (v != null) { g.globalAlpha = fadeAll; g.fillStyle = '#fff'; g.fillRect(bx, by - 1 * u, barW * Math.min(1, v / MAXI), 3 * u); }
    hair(bx + barW / MAXI, by - 7 * u, bx + barW / MAXI, by + 6 * u, 0.6, [2, 2]);
    if (you[k] != null && S.everLive) {
      const tx = bx + barW * Math.min(1, you[k] / MAXI);
      g.globalAlpha = fadeAll; g.fillStyle = '#fff'; g.fillRect(Math.round(tx) - 1, by - 9 * u, 2, 18 * u);
    }
    const sh = A.share?.[k];
    text(sh ? `att ${Math.round(sh.att * 100)}% / seen ${Math.round(sh.app * 100)}%` : '', ix + iw, yy, { size: 9, align: 'right', alpha: 0.5 });
    text(you[k] != null && S.everLive ? `you ${you[k].toFixed(2)}` : '', ix + iw - 130 * u, yy, { size: 9, align: 'right', alpha: 0.7 });
  });
}

// ---------------------------------------------------------------- end view

// ---------------------------------------------------------------- phases after a session
// live → (session ends) ending: the end statements, waiting for the visitor's most → personal: their
// animation, full screen → results (20 s) → roomloop: the room's map and composite, side by side,
// with statements, until the next visitor starts (→ live).

const PH = { name: 'live', since: performance.now(), mix: 0, pers: null, persEnd: 0, roomP: null };
const $ = (s) => document.querySelector(s);

function setPhase(name) {
  const now = performance.now();
  if (PH.name === 'personal' && name !== 'personal') stopPersonal();
  PH.name = name; PH.since = now;
  S.end.on = name === 'results';
  if (name === 'results') openEnd(!S.live);
  $('#pers').hidden = name !== 'personal';
  document.querySelector('#room-stage .pair').hidden = name !== 'roomloop';
  stageEl.classList.toggle('loop', name === 'roomloop');
  if (name === 'personal') startPersonal();
  if (name === 'roomloop') startRoomLoop();
  if (name === 'roomloop' || name === 'live') ST.nextAt = Math.min(ST.nextAt, now + 3000);
}

function phaseStep(now) {
  const t = now - PH.since;
  if (PH.name === 'ending') {
    const statementsDone = !ST.cur && !ST.events.length && t > 1500;
    if (S.most && statementsDone) setPhase('personal');
    else if (t > MOST_WAIT_MS && statementsDone) setPhase('results');
  } else if (PH.name === 'personal') {
    if (PH.persEnd && now > PH.persEnd) setPhase('results');
    else if (!PH.persEnd && t > 8000) setPhase('results');   // the animation could not start
  } else if (PH.name === 'results' && !S.live && t > RESULTS_MS) {
    setPhase('roomloop');
  }
}

async function startPersonal() {
  PH.persEnd = 0;
  const el = $('#pers');
  el.innerHTML = '';
  try {
    const [AS, { MV, all }, M] = await Promise.all([import('./atlasStage.js'), mostTools(), import('./most.js')]);
    AS.setDark(true); AS.setColor(COLOR);
    const sp = M.splitSession(S.exposures, S.dwellThr);
    const stage = await AS.personalStage(el, {
      kept: sp.kept, letGo: sp.letGo, shown: [...sp.shown], most: S.most,
      srcFor: (id) => MV.imageUrl(all[id] || { file: '' }), title: `You · ${S.code}`,
    });
    if (PH.name !== 'personal') { stage?.stop(); return; }
    if (!stage) { setPhase('results'); return; }
    PH.pers = stage;
    // once through: map, reshuffle, most, cut, composite (not the way back to the map)
    PH.persEnd = performance.now() + Math.max(4, stage.duration() - 1.6) * 1000;
  } catch (e) {
    console.warn('room: personal animation', e);
    if (PH.name === 'personal') setPhase('results');
  }
}
function stopPersonal() {
  try { PH.pers?.stop(); } catch { /* ignore */ }
  PH.pers = null;
  $('#pers').innerHTML = '';
}

// The room's animation (as on /all), fed from this page's rows: started once, kept running hidden.
function startRoomLoop() {
  if (PH.roomP || !C) return;
  PH.roomP = Promise.all([import('./roomLive.js'), import('./atlasStage.js')]).then(([RL, AS]) => (AS.setDark(true), AS.setColor(COLOR), RL.roomLive($('#st-map'), $('#st-cut'), {
    supabase: null, images: Object.values(images), includeTest: false, intervalS: 10,
    rowsSource: async () => C.rows().map((r) => ({ ...r, started_at: r.started_at || S.startedIso || new Date().toISOString() })),
  }))).then((h) => { PH.room = h || null; }).catch((e) => console.warn('room: room animation', e));
}

// Under the animations: a black page with a line saying what is playing.
function drawAnimFrame(now, alpha) {
  fadeAll = alpha;
  const m = 40 * u;
  text('ATTENTION GRID', m, m + 14 * u, { size: 13, weight: 500, track: 0.2 });
  const what = PH.name === 'personal'
    ? `/ YOU · ${S.code} · WHAT YOU KEPT, RESHUFFLED, AND CUT INTO YOUR COMPOSITE`
    : `/ THE ROOM · ${num(C ? C.aggregates().sessions : 0)} SESSIONS · MAP AND COMPOSITE, SESSION BY SESSION`;
  text(what, m + 190 * u, m + 14 * u, { size: 13, alpha: 0.55, track: 0.2 });
  if (PH.name === 'roomloop' && S.everLive && !S.live) text('WAITING FOR THE NEXT VISITOR', m, H - 16 * u, { size: 10, track: 0.2, alpha: 0.5 });
  if (PH.name === 'roomloop') drawBars(now);
  drawKeys();
  fadeAll = 1;
}

// Under the room's animation: bar graphs for the sessions shown so far, moving on with each session.
// Left: survival and attention index per category. Then, per category, its five best-kept kinds.
const BARS = { key: null, stats: null, disp: new Map(), last: 0 };
function barsTarget() {
  const cur = PH.room?.now?.();
  if (!cur) return BARS.stats;
  if (cur.key !== BARS.key) {
    BARS.key = cur.key;
    BARS.stats = { ...barStats(cur.rows(), { subOf: (id) => images[id]?.subcategory, kindOf: (id) => kinds[id] }), n: cur.n, total: cur.total };
  }
  return BARS.stats;
}
// Displayed values ease toward their targets: bars grow and shrink, rows slide when the order changes.
function ease(key, target, k) {
  let d = BARS.disp.get(key);
  if (!d) { d = { ...target, a: 0 }; BARS.disp.set(key, d); }
  for (const f in target) d[f] += (target[f] - d[f]) * k;
  d.a += (1 - d.a) * k; d.seen = BARS.frame;
  return d;
}
function bar(x, y, w, frac, alpha) {
  const h = Math.max(2, 4 * u);
  g.globalAlpha = 0.14 * alpha * fadeAll; g.fillStyle = '#fff'; g.fillRect(x, y, w, h);
  g.globalAlpha = 0.92 * alpha * fadeAll; g.fillRect(x, y, Math.max(0, Math.min(1, frac)) * w, h);
}
function drawBars(now) {
  const st = barsTarget();
  if (!st || !st.shown) return;
  const dt = Math.min(100, now - (BARS.last || now)); BARS.last = now;
  const k = Math.min(1, dt / 220);
  BARS.frame = (BARS.frame || 0) + 1;
  const m = 40 * u, y0 = H - 290 * u, rh = 22 * u;
  const pct = (v) => `${Math.round(v * 100)}%`;
  hair(m, y0 - 26 * u, W - m, y0 - 26 * u, 0.25);
  text(`THE ROOM AFTER ${num(st.n)} OF ${num(st.total)} SESSIONS · ${num(st.shown)} APPEARANCES`, m, y0 - 36 * u, { size: 10, track: 0.2, alpha: 0.55 });

  // left column: survival, then attention index, per category
  const cw0 = 400 * u, bx = m + 118 * u, bw = cw0 - 118 * u - 58 * u;
  const maxS = Math.max(...CATS.map((c) => st.cats[c].survival), 0.01);
  const maxI = Math.max(1.2, ...CATS.map((c) => st.cats[c].index));
  text('SURVIVAL · SHARE OF APPEARANCES WITH A GLANCE', m, y0, { size: 9, track: 0.16, alpha: 0.55 });
  CATS.forEach((c, i) => {
    const d = ease(`s|${c}`, { v: st.cats[c].survival }, k), y = y0 + 22 * u + i * rh;
    text(CAT_NAME[c].toUpperCase(), m, y, { size: 10, track: 0.1, alpha: 0.85 });
    bar(bx, y - 5 * u, bw, d.v / maxS, 1);
    text(pct(d.v), m + cw0, y, { size: 11, weight: 500, align: 'right' });
  });
  const yi = y0 + 22 * u + 4 * rh + 18 * u;
  text('ATTENTION INDEX · 1.0 = ITS FAIR SHARE', m, yi, { size: 9, track: 0.16, alpha: 0.55 });
  hair(bx + bw / maxI, yi + 8 * u, bx + bw / maxI, yi + 14 * u + 4 * rh - 10 * u, 0.45, [2, 3]);
  CATS.forEach((c, i) => {
    const d = ease(`i|${c}`, { v: st.cats[c].index }, k), y = yi + 22 * u + i * rh;
    text(CAT_NAME[c].toUpperCase(), m, y, { size: 10, track: 0.1, alpha: 0.85 });
    bar(bx, y - 5 * u, bw, d.v / maxI, 1);
    text(d.v.toFixed(2), m + cw0, y, { size: 11, weight: 500, align: 'right' });
  });

  // then one column per category: its kinds, best kept first
  const gap = 44 * u, x1 = m + cw0 + 64 * u, cw = (W - m - x1 - gap * 3) / 4, kh = 42 * u;
  CATS.forEach((c, ci) => {
    const x = x1 + ci * (cw + gap), C0 = st.cats[c];
    text(CAT_NAME[c].toUpperCase(), x, y0, { size: 10, weight: 500, track: 0.16 });
    font(10); spacing(0.16);
    const hw = g.measureText(CAT_NAME[c].toUpperCase()).width; spacing(0);
    text(`· ${pct(C0.survival)} KEPT`, x + hw + 8 * u, y0, { size: 10, track: 0.16, alpha: 0.55 });
    if (!C0.kinds.length) { text('not enough yet', x, y0 + 30 * u, { size: 11, alpha: 0.4 }); return; }
    const maxK = Math.max(...C0.kinds.map((t) => t.survival), 0.01);
    C0.kinds.forEach((t, i) => {
      const d = ease(`k|${c}|${t.kind}`, { v: t.survival, y: i }, k);
      const y = y0 + 28 * u + d.y * kh;
      font(11);
      const lab = fit(`${t.kind} (${num(t.n)})`, cw - 52 * u);
      text(lab, x, y, { size: 11, alpha: 0.9 * d.a });
      text(pct(d.v), x + cw, y, { size: 11, weight: 500, align: 'right', alpha: d.a });
      bar(x, y + 9 * u, cw, d.v / maxK, d.a);
    });
  });
  // rows that dropped out of a top five: forget them (they fade in again if they come back)
  for (const [key, d] of BARS.disp) if (d.seen !== BARS.frame) BARS.disp.delete(key);
}

// A block of square thumbnails, as large as fits in w × h, with a label and a count.
function tiles(ids, x0, y0, w, h, { label, empty, a, dashed }) {
  text(label, x0, y0, { size: 10, track: 0.2, alpha: 0.55 });
  text(num(ids.length), x0 + w, y0, { size: 10, align: 'right', alpha: 0.55 });
  if (!ids.length) { text(empty, x0, y0 + 34 * u, { size: 12, alpha: 0.7 }); return; }
  const gp = 6 * u;
  let side = Math.min(h, 180 * u);
  while (side > 14 * u) {
    const perRow = Math.max(1, Math.floor((w + gp) / (side + gp)));
    if (Math.ceil(ids.length / perRow) * (side + gp) - gp <= h) break;
    side -= 2 * u;
  }
  const perRow = Math.max(1, Math.floor((w + gp) / (side + gp)));
  ids.forEach((id, i) => {
    const x = x0 + (i % perRow) * (side + gp), y = y0 + 16 * u + Math.floor(i / perRow) * (side + gp);
    if (y + side > H) return;
    const img = images[id];
    const c = img ? thumb(tileUrl(img)) : null;
    if (c) { g.globalAlpha = fadeAll * a; g.drawImage(c, x, y, side, side); }
    g.globalAlpha = fadeAll * 0.5; g.strokeStyle = '#fff'; g.lineWidth = 1;
    g.setLineDash(dashed ? [3, 3] : []);
    g.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, side - 1, side - 1);
    g.setLineDash([]);
  });
}

// auto: the session ended (summary already set). By hand (E): the session so far.
function openEnd(auto) {
  if (!auto && (S.live || !S.end.summary)) S.end.summary = { durationMs: sessionNow() - S.c.t0, seen: S.c.seen, kept: [...S.keptIds], lost: S.c.lost, lostIds: [...S.lostIds].filter((id) => !S.keptIds.has(id)) };
  S.end.on = true;
  S.roomComp = null;
  loadRoomMost();
}

function drawEnd(now, alpha) {
  fadeAll = alpha;
  const sm = S.end.summary || { durationMs: sessionNow() - S.c.t0, seen: S.c.seen, kept: [...S.keptIds], lost: S.c.lost };
  const m = 40 * u;
  text('ATTENTION GRID', m, m + 14 * u, { size: 13, weight: 500, track: 0.2 });
  text(`/ END OF SESSION · ${S.code}`, m + 190 * u, m + 14 * u, { size: 13, alpha: 0.5, track: 0.2 });
  hair(m, m + 40 * u, W - m, m + 40 * u, 0.25);

  const lx = m, lw = W * 0.24, ty = m + 96 * u;
  const keptN = sm.kept.length;
  const rows = [['DURATION', clockText(sm.durationMs)], ['SEEN', num(sm.seen)], ['KEPT', num(keptN)], ['LOST', num(sm.lost)], ['KEPT / SEEN', sm.seen ? Math.round(100 * keptN / sm.seen) + '%' : '—']];
  rows.forEach(([k, v], i) => {
    const y = ty + i * 72 * u;
    text(k, lx, y, { size: 10, track: 0.2, alpha: 0.55 });
    text(String(v), lx, y + 36 * u, { size: 32, weight: 500 });
  });
  const iy = ty + rows.length * 72 * u + 24 * u;
  text('ATTENTION INDEX · YOU (BAR) · THE ROOM (TICK)', lx, iy, { size: 10, track: 0.16, alpha: 0.55 });
  const roomIdx = C ? C.aggregates().index : {};
  visitorIndex().forEach((r, i) => {
    const yy = iy + 30 * u + i * 28 * u, labW = 130 * u, numW = 56 * u, barW = lw - labW - numW, MAXI = 3;
    text(SUB(r.k), lx, yy, { size: 10, track: 0.12, alpha: 0.85 });
    text(r.idx == null ? '—' : r.idx.toFixed(2), lx + labW + numW - 10 * u, yy, { size: 12, weight: 500, align: 'right' });
    const bx = lx + labW + numW, by = yy - 4 * u;
    hair(bx, by, bx + barW, by, 0.2);
    if (r.idx != null) { g.globalAlpha = fadeAll; g.fillStyle = '#fff'; g.fillRect(bx, by - 1 * u, barW * Math.min(1, r.idx / MAXI), 3 * u); }
    hair(bx + barW / MAXI, by - 7 * u, bx + barW / MAXI, by + 6 * u, 0.6, [2, 2]);
    if (roomIdx[r.k] != null) { const tx = bx + barW * Math.min(1, roomIdx[r.k] / MAXI); g.globalAlpha = fadeAll; g.fillRect(Math.round(tx) - 1, by - 9 * u, 2, 18 * u); }
  });

  // right: the visitor's most and composite, the room's composite; the kept images below
  const rx = lx + lw + 60 * u, rw = W - m - rx;
  let ky = m + 80 * u;
  const big = [
    S.mostImg && ['YOUR MOST', S.mostImg, S.mostCaption],
    S.mostComp && ['YOUR COMPOSITE', S.mostComp, 'real fragments of what you kept'],
    S.roomComp && [S.roomComp.label, S.roomComp.c, S.roomComp.cap],
  ].filter(Boolean);
  if (big.length) {
    const gapB = 32 * u;
    const side = Math.min((rw - gapB * (big.length - 1)) / big.length, H - m - ky - 250 * u, 620 * u);
    big.forEach(([label, c, cap], i) => {
      const x = rx + i * (side + gapB);
      text(label, x, ky, { size: 10, track: 0.2, alpha: 0.55 });
      g.globalAlpha = alpha; g.drawImage(c, x, ky + 14 * u, side, side);
      g.globalAlpha = alpha * 0.6; g.strokeStyle = '#fff'; g.strokeRect(Math.round(x) + 0.5, Math.round(ky + 14 * u) + 0.5, side - 1, side - 1);
      font(10); text(fit(cap, side), x, ky + side + 34 * u, { size: 10, alpha: 0.6 });
    });
    ky += side + 70 * u;
  }
  // what they kept (bright, solid outline) beside what they lost (faded, dashed outline)
  const lostIds = sm.lostIds || [];
  const avail = H - m - ky - 40 * u, gapK = 40 * u;
  const share = keptN + lostIds.length ? Math.min(0.62, Math.max(0.3, keptN / (keptN + lostIds.length))) : 0.5;
  const kw = (rw - gapK) * share, lw2 = rw - gapK - kw;
  tiles(sm.kept, rx, ky, kw, avail, { label: 'KEPT', empty: 'nothing was kept: everything faded.', a: 1, dashed: false });
  tiles(lostIds, rx + kw + gapK, ky, lw2, avail, { label: 'LOST', empty: 'nothing was lost.', a: 0.38, dashed: true });
  drawKeys();
  fadeAll = 1;
}

// ---------------------------------------------------------------- input

function toggleFullscreen() {
  try {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  } catch { /* ignore */ }
}
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  audioStart();
  switch (e.key.toLowerCase()) {
    case 'f': toggleFullscreen(); break;
    case 'm': toggleMute(); break;
    case 'i': S.showThumbs = !S.showThumbs; break;
    case 'w': S.warp = !S.warp; break;
    case 's': ST.on = !ST.on; if (!ST.on) { ST.events.length = 0; } break;
    case 'r': S.c = fresh(sessionNow()); S.keptIds = new Set(); S.lostIds = new Set(); dim.clear(); S.slots.forEach((s) => { s.kept = false; }); break;
    case 'e': setPhase(PH.name === 'results' ? (S.live ? 'live' : 'roomloop') : 'results'); break;
    case 'l': setPhase(PH.name === 'roomloop' ? (S.live ? 'live' : 'results') : 'roomloop'); break;
    default: return;
  }
  e.preventDefault();
});
addEventListener('pointerdown', audioStart);
addEventListener('resize', resize);

// ---------------------------------------------------------------- start

async function loadRoom() {
  try {
    const [lay, manifest, kj] = await Promise.all([
      fetch('/cloud/layout.json').then((r) => r.json()), loadManifest(),
      fetch('/cloud/kinds.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    kinds = kj?.kinds || {};
    images = byId(manifest);
    layout = lay;
    items = layout.items.filter((it) => images[it.id]).map((it) => ({ ...it, ox: it.x, oy: it.y }));
    itemById = new Map(items.map((it) => [it.id, it]));
    for (const s of S.slots) if (s.image_id && images[s.image_id]) s.title = imageLabel(images[s.image_id]);
    C = createCollective({
      subOf: (id) => images[id]?.subcategory,
      clusterOf: (id) => itemById.get(id)?.c,
      kindOf: (id) => kinds[id],
      allIds: Object.keys(images),
      nClusters: layout.clusters.length,
    });
    await C.load();
    seedForgotten();
    C.start(onPoll);
    // the atlas, in greyscale (optional: plain squares without it)
    const atlas = new Image();
    atlas.src = '/cloud/' + layout.atlas.file;
    atlas.decode().then(() => { greyAtlas = grey(atlas, 0, { square: false }); }).catch(() => {});
  } catch (e) {
    console.warn('room: the map could not be loaded', e);
  }
}

resize();
if (typeof BroadcastChannel !== 'undefined') {
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = (e) => { try { onMessage(e.data); } catch (err) { console.warn('room: bad message', err); } };
    ch.postMessage({ type: 'hello' });   // a session already running answers with its board
  } catch (e) { console.warn('room: no live feed', e); }
}
loadRoom();
document.fonts?.ready.then(layoutAll).catch(() => {});
requestAnimationFrame(frame);
