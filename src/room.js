// /room: the live projection for the demo. Another window of the same browser runs the grid (/);
// the grid publishes every step on a BroadcastChannel (broadcast.js) and this page draws it on one
// canvas: black, white, monospace, hairlines. Sound starts on the first key press or click.
//
// Keys: F fullscreen · M mute · I images · R reset counters · E end view.
// Nothing here talks to a server, and nothing here can affect the grid.

const CHANNEL = 'attention-room';
const FONT = '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
const ACCENT = '#ff3b1f';                      // the one accent: the newest loss
const SUBS = ['art_historic', 'art_modern', 'news', 'ads'];
const PITCH = { art_historic: 220, art_modern: 330, news: 440, ads: 660 };
const BURST_MS = 420;                          // a tile collapsing into lines and noise
const MAX_FLASHES = 3;                         // per second, everything counted together
const END_FADE_MS = 1200;
const MASTER = 0.5, TONE = 0.16, CLICK = 0.35;

const cv = document.getElementById('room');
const g = cv.getContext('2d');
let W = 0, H = 0, DPR = 1, u = 1, L = null;

// ---------------------------------------------------------------- state

const fresh = (t0 = 0) => ({ t0, seen: 0, kept: 0, lost: 0, shownBy: {}, dwellBy: {} });
const S = {
  live: false, everLive: false, paused: false, rows: 3, cols: 6, inputMode: null,
  clock: { ts: 0, at: performance.now() },     // the grid's session clock (ms), as of room time `at`
  slots: [], c: fresh(), forgotten: [], lastLossAt: -1e9,
  images: new Map(),                           // image_id → {title, subcategory, src}
  keptIds: new Set(),
  showThumbs: true,
  end: { on: false, since: 0, mix: 0, summary: null },
  most: null, mostImg: null, mostComp: null, mostCaption: '',
};
const emptySlot = () => ({ state: 'empty', image_id: null, title: '', sub: '', src: null, attendTs: null, dwell: 0, kept: false, fill: 0, tau: 120, fadeAt: 0, fadeMs: 4000, burst: null, label: null });

function ensureSlots(n) { while (S.slots.length < n) S.slots.push(emptySlot()); }
function sessionNow() {
  return (S.live && !S.paused) ? S.clock.ts + (performance.now() - S.clock.at) : S.clock.ts;
}
function tick(ts) { if (typeof ts === 'number') S.clock = { ts, at: performance.now() }; }

// At most MAX_FLASHES bright onsets a second; past that, changes are drawn slowly and dimmer.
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
      S.slots = []; ensureSlots(S.rows * S.cols);
      S.c = fresh(m.ts || 0); S.forgotten = []; S.keptIds = new Set(); S.images.clear();
      S.most = S.mostImg = S.mostComp = null; S.mostCaption = '';
      S.end = { on: false, since: now, mix: S.end.mix, summary: null };
      tick(m.ts); stopAllTones(); layout();
      break;
    case 'meta': S.inputMode = m.input_mode || null; break;
    case 'state': catchUp(m); break;
    case 'shown': {
      tick(m.ts); ensureSlots(m.slot + 1);
      const s = Object.assign(S.slots[m.slot], emptySlot(), { state: 'shown', image_id: m.image_id, title: m.title || '', sub: m.subcategory || '', src: m.src });
      s.burst = null;
      S.images.set(m.image_id, { title: s.title, subcategory: s.sub, src: s.src });
      S.c.seen++; S.c.shownBy[s.sub] = (S.c.shownBy[s.sub] || 0) + 1;
      if (s.src) thumb(s.src);
      break;
    }
    case 'attend_start': {
      tick(m.ts); ensureSlots(m.slot + 1);
      const s = S.slots[m.slot];
      s.state = 'attended'; s.attendTs = m.ts; s.fadeAt = 0;
      s.tau = allowFlash(now) ? 70 : 450;
      toneOn(m.slot, s.sub || m.subcategory);
      break;
    }
    case 'attend_end': {
      tick(m.ts); ensureSlots(m.slot + 1);
      const s = S.slots[m.slot];
      const sub = s.sub || m.subcategory;
      S.c.dwellBy[sub] = (S.c.dwellBy[sub] || 0) + (m.dur || 0);
      s.dwell = m.total_dwell_ms ?? s.dwell; s.attendTs = null;
      if (s.state === 'attended') s.state = 'shown';
      s.tau = Math.max(180, s.tau);
      if (m.kept && !s.kept) { s.kept = true; S.c.kept++; S.keptIds.add(m.image_id); }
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
      s.burst = makeBurst(now, allowFlash(now));
      s.state = 'empty'; s.image_id = null; s.attendTs = null; s.fill = 0; s.label = null;
      click();
      if (!m.kept) {
        S.c.lost++;
        S.forgotten.unshift({ wall: m.wall || Date.now(), sub: m.subcategory || '', title: m.title || m.image_id || '', dwell: Math.round(m.total_dwell_ms || 0), text: null });
        if (S.forgotten.length > 400) S.forgotten.length = 400;
        S.lastLossAt = now;
      }
      break;
    }
    case 'pause': tick(m.ts); S.paused = true; break;
    case 'resume': tick(m.ts); S.paused = false; break;
    case 'session_end': {
      tick(m.ts); S.live = false; S.paused = false; stopAllTones();
      const ex = Array.isArray(m.exposures) ? m.exposures : [];
      const kept = ex.filter((e) => e.kept).map((e) => e.image_id);
      kept.forEach((id) => S.keptIds.add(id));
      S.end.summary = { durationMs: m.ts, seen: ex.length || S.c.seen, kept: [...new Set(kept)], lost: S.c.lost };
      openEnd(true);
      break;
    }
    case 'most': S.most = m.most || null; if (S.most) loadMost(S.most); break;
    default: break;
  }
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
    else if (e.outcome === 'faded') S.c.lost++;
  }
  for (const t of m.tiles || []) {
    if (t.slot == null || !t.image_id || t.state === 'empty' || t.state === 'gone') continue;
    ensureSlots(t.slot + 1);
    const s = Object.assign(S.slots[t.slot], emptySlot(), { image_id: t.image_id, title: t.title || '', sub: t.subcategory || '', src: t.src });
    s.state = t.state === 'fading' ? 'fading' : t.attended_since != null ? 'attended' : 'shown';
    if (s.state === 'fading') s.fadeAt = performance.now();
    if (s.state === 'attended') { s.attendTs = t.attended_since; toneOn(t.slot, s.sub); }
    const e = (m.exposures || []).find((x) => x.image_id === t.image_id && !x.outcome);
    if (e) { s.dwell = e.total_dwell_ms || 0; s.kept = !!e.kept; }
    S.images.set(t.image_id, { title: s.title, subcategory: s.sub, src: s.src });
    if (s.src) thumb(s.src);
  }
  layout();
}

// ---------------------------------------------------------------- images (greyscale, high contrast)

const thumbs = new Map();   // src → {c: canvas|null}
function thumb(src, size = 256) {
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
function grey(source, size) {
  const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height;
  const k = Math.min(sw, sh);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(source, (sw - k) / 2, (sh - k) / 2, k, k, 0, 0, size, size);
  try {
    const d = x.getImageData(0, 0, size, size), p = d.data;
    for (let i = 0; i < p.length; i += 4) {
      let v = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
      v = (v - 128) * 1.55 + 128;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      p[i] = p[i + 1] = p[i + 2] = v;
    }
    x.putImageData(d, 0, 0);
  } catch {
    // Images from another host without CORS: fall back to the browser's filter.
    x.clearRect(0, 0, size, size);
    x.filter = 'grayscale(1) contrast(1.55)';
    x.drawImage(source, (sw - k) / 2, (sh - k) / 2, k, k, 0, 0, size, size);
  }
  return c;
}

async function loadMost(most) {
  try {
    const [MV, IM] = await Promise.all([import('./mostView.js'), import('./images.js')]);
    const all = await MV.allImagesById(await IM.loadManifest());
    const img = all[most.most_image_id];
    if (img) {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.src = MV.imageUrl(img);
      await el.decode();
      S.mostImg = grey(el, 900);
      S.mostCaption = MV.shortCaption(img);
    }
    if (most.most_composite) {
      const c = MV.compositeCanvas(most.most_composite, all, { pixelRatio: 1 });
      await c.ready;
      S.mostComp = grey(c, 900);
    }
  } catch (e) { console.warn('room: the most could not be shown', e); }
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
    gn.gain.setTargetAtTime(TONE, t, 0.05);       // short fade in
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
    v.gn.gain.setTargetAtTime(0, t, 0.08);         // short fade out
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
    gn.gain.exponentialRampToValueAtTime(0.001, t + 0.03);   // ~30 ms
    s.connect(hp).connect(gn).connect(A.master);
    s.start(t); s.stop(t + 0.04);
  } catch { /* ignore */ }
}
function toggleMute() {
  A.muted = !A.muted;
  if (A.ctx) A.master.gain.setTargetAtTime(A.muted ? 0 : MASTER, A.ctx.currentTime, 0.05);
}

// ---------------------------------------------------------------- the burst

function makeBurst(now, bright) {
  // Fixed bars and grains, generated once: they collapse and drift, they do not strobe.
  let r = (Math.random() * 2 ** 31) | 0;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const bars = [], grains = [];
  for (let i = 0; i < 46; i++) bars.push({ x: rnd(), w: rnd() < 0.7 ? 1 : 1 + Math.floor(rnd() * 5), h: 0.4 + rnd() * 0.6, d: rnd() * 0.35 });
  for (let i = 0; i < 140; i++) grains.push({ x: rnd(), y: rnd(), vx: (rnd() - 0.5) * 0.5, vy: (rnd() - 0.5) * 0.5, s: rnd() < 0.8 ? 1 : 2 });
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
    g.globalAlpha = b.k * (1 - q);
    g.fillRect(Math.round(x + bar.x * s), cy - h / 2, bar.w * u, h);
  }
  g.globalAlpha = b.k * (1 - p) * 0.9;
  const t = p * BURST_MS / 1000;
  for (const gr of b.grains) {
    g.fillRect(x + (gr.x + gr.vx * t) * s, y + (gr.y + gr.vy * t) * s, gr.s * u, gr.s * u);
  }
  g.globalAlpha = b.k * (1 - p);
  g.fillRect(x, Math.round(cy), s * (1 - p), 1);
  g.restore();
  return true;
}

// ---------------------------------------------------------------- layout and type

function font(px, weight = 400) { g.font = `${weight} ${Math.round(px * u * 10) / 10}px ${FONT}`; }
function spacing(em) { if ('letterSpacing' in g) g.letterSpacing = `${em}em`; }
function fit(text, maxW) {
  text = String(text ?? '');
  if (g.measureText(text).width <= maxW) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (g.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1; }
  return text.slice(0, lo) + '…';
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

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  u = Math.min(W / 1920, H / 1080);
  layout();
}
function layout() {
  if (!W) return;
  const m = 48 * u, top = m + 52 * u, barH = 176 * u;
  const colW = Math.round(W * 0.31);
  const colX = W - m - colW;
  const gx0 = m, gx1 = colX - 56 * u, gy0 = top, gy1 = H - m - barH - 36 * u;
  const gap = 10 * u, rows = S.rows, cols = S.cols;
  const cell = Math.floor(Math.min((gx1 - gx0 - gap * (cols - 1)) / cols, (gy1 - gy0 - gap * (rows - 1)) / rows));
  const gw = cell * cols + gap * (cols - 1), gh = cell * rows + gap * (rows - 1);
  L = { m, top, barH, colW, colX, cell, gap, gx: Math.round(gx0), gy: Math.round(gy0 + (gy1 - gy0 - gh) / 2), gw, gh, listY0: top, listY1: H - m - barH - 24 * u, barY: H - m - barH };
  for (const f of S.forgotten) f.text = null;
  for (const s of S.slots) s.label = null;
}

// ---------------------------------------------------------------- drawing

let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(100, now - lastFrame); lastFrame = now;
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (!L) layout();
  const target = S.end.on ? 1 : 0;
  S.end.mix += (target - S.end.mix) * Math.min(1, dt / (END_FADE_MS / 4));
  if (Math.abs(S.end.mix - target) < 0.002) S.end.mix = target;
  if (S.end.mix < 1) { g.globalAlpha = 1; drawLive(now, dt, 1 - S.end.mix); }
  if (S.end.mix > 0) drawEnd(now, S.end.mix);
  requestAnimationFrame(frame);
}

function text(str, x, y, { size = 12, weight = 400, alpha = 1, color = '#fff', align = 'left', base = 'alphabetic', track = 0 } = {}) {
  font(size, weight); spacing(track);
  g.globalAlpha = alpha * fadeAll; g.fillStyle = color; g.textAlign = align; g.textBaseline = base;
  g.fillText(str, x, y);
  spacing(0);
}
let fadeAll = 1;   // multiplies every alpha: the cross-fade between live and end views

function hair(x0, y0, x1, y1, alpha = 1, dash = null) {
  g.globalAlpha = alpha * fadeAll; g.strokeStyle = '#fff'; g.lineWidth = 1;
  g.setLineDash(dash || []);
  g.beginPath(); g.moveTo(Math.round(x0) + 0.5, Math.round(y0) + 0.5); g.lineTo(Math.round(x1) + 0.5, Math.round(y1) + 0.5); g.stroke();
  g.setLineDash([]);
}

function drawLive(now, dt, alpha) {
  fadeAll = alpha;
  const { m } = L;
  // header
  text('ATTENTION GRID', m, m + 14 * u, { size: 13, weight: 500, track: 0.2 });
  text('/ ROOM', m + 190 * u, m + 14 * u, { size: 13, alpha: 0.5, track: 0.2 });
  let status;
  if (typeof BroadcastChannel === 'undefined') status = 'THIS BROWSER CANNOT RECEIVE THE LIVE FEED';
  else if (!S.everLive) status = 'WAITING FOR A SESSION · OPEN / IN ANOTHER WINDOW OF THIS BROWSER';
  else if (!S.live) status = 'SESSION ENDED';
  else status = (S.paused ? 'PAUSED' : 'LIVE') + ' · ' + (S.inputMode ? S.inputMode.toUpperCase() : 'INPUT …') + ` · ${S.rows}×${S.cols}`;
  const snd = !A.ctx ? 'SOUND: PRESS ANY KEY' : A.muted ? 'SOUND: MUTED' : 'SOUND: ON';
  text(status, W - m, m + 14 * u, { size: 12, align: 'right', track: 0.16, alpha: S.live && !S.paused ? 1 : 0.6 });
  text(snd, W - m, m + 32 * u, { size: 10, align: 'right', track: 0.16, alpha: 0.45 });
  if (S.live && !S.paused) {   // a steady dot, not a blink
    g.globalAlpha = alpha; g.fillStyle = '#fff';
    font(12); spacing(0.16);
    const w = g.measureText(status).width; spacing(0);
    g.fillRect(W - m - w - 14 * u, m + 8 * u, 5 * u, 5 * u);
  }
  hair(m, m + 40 * u, W - m, m + 40 * u, 0.25);

  drawGrid(now, dt);
  drawForgotten(now);
  drawBar(now);

  text('F FULLSCREEN   M MUTE   I IMAGES   R RESET   E END', W - m, H - 18 * u, { size: 9, align: 'right', track: 0.16, alpha: 0.3 });
  fadeAll = 1;
}

function drawGrid(now, dt) {
  const { gx, gy, cell, gap } = L;
  const sNow = sessionNow();
  const n = S.rows * S.cols;
  for (let i = 0; i < n; i++) {
    const s = S.slots[i] || emptySlot();
    const r = Math.floor(i / S.cols), c = i % S.cols;
    const x = gx + c * (cell + gap), y = gy + r * (cell + gap);
    // smooth fill (white = attended)
    const want = s.state === 'attended' ? 1 : 0;
    s.fill += (want - s.fill) * (1 - Math.exp(-dt / s.tau));
    if (s.fill < 0.002) s.fill = 0;

    let p = 0;
    if (s.state === 'fading') p = Math.min(1, (now - s.fadeAt) / s.fadeMs);
    const present = s.state !== 'empty';

    if (present) {
      const img = S.showThumbs && s.src ? thumb(s.src) : null;
      if (img) {
        g.globalAlpha = fadeAll * 0.92 * (1 - p);
        g.drawImage(img, x + 1, y + 1, cell - 2, cell - 2);
      } else if (!S.showThumbs) {
        if (!s.label) { font(10); s.label = fit(s.title, cell - 20 * u); }
        text(s.image_id || '', x + 10 * u, y + cell / 2 - 4 * u, { size: 10, alpha: 0.55 * (1 - p) });
        text(s.label, x + 10 * u, y + cell / 2 + 12 * u, { size: 10, alpha: 0.85 * (1 - p) });
      }
      if (s.fill > 0) {
        g.globalAlpha = fadeAll * s.fill; g.fillStyle = '#fff';
        g.fillRect(x, y, cell, cell);
      }
      // caption strip
      g.globalAlpha = fadeAll * (1 - s.fill) * 0.85; g.fillStyle = '#000';
      g.fillRect(x + 1, y + 1, cell - 2, 17 * u);
      const ink = s.fill > 0.5 ? '#000' : '#fff';
      text(pad2(i + 1) + '  ' + SUB(s.sub), x + 7 * u, y + 13 * u, { size: 9, color: ink, alpha: 0.85, track: 0.12 });
      if (s.state === 'attended' && s.attendTs != null) {
        const ms = Math.max(0, sNow - s.attendTs);
        text(String(Math.floor(ms)), x + cell / 2, y + cell / 2 + 6 * u, { size: Math.min(44, cell / u * 0.2), weight: 500, color: ink, align: 'center', base: 'middle' });
        text('MS', x + cell / 2, y + cell / 2 + cell * 0.16, { size: 9, color: ink, align: 'center', alpha: 0.7, track: 0.2 });
        text('TOTAL ' + Math.floor(s.dwell + ms), x + cell / 2, y + cell - 12 * u, { size: 9, color: ink, align: 'center', alpha: 0.6, track: 0.12 });
      } else if (s.dwell > 0) {
        text(Math.floor(s.dwell) + ' MS' + (s.kept ? ' · KEPT' : ''), x + 7 * u, y + cell - 10 * u, { size: 9, alpha: 0.85 * (1 - p), track: 0.12 });
      }
      if (s.state === 'fading') {   // what is left of its time
        g.globalAlpha = fadeAll; g.fillStyle = '#fff';
        g.fillRect(x, y + cell - 2 * u, cell * (1 - p), 2 * u);
      }
    }
    if (s.burst && !drawBurst(s.burst, x, y, cell, now)) s.burst = null;
    // outline: solid when present, dashed while fading, faint when empty
    g.globalAlpha = fadeAll * (present ? (s.state === 'fading' ? 0.8 : 0.7) : 0.22);
    g.strokeStyle = '#fff'; g.lineWidth = 1;
    g.setLineDash(s.state === 'fading' ? [3 * u, 3 * u] : []);
    g.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, cell - 1, cell - 1);
    g.setLineDash([]);
  }
}

function drawForgotten(now) {
  const { colX, colW, listY0, listY1 } = L;
  text('THE FORGOTTEN', colX, listY0 + 10 * u, { size: 11, weight: 500, track: 0.2 });
  text(String(S.c.lost), colX + colW, listY0 + 10 * u, { size: 11, align: 'right', track: 0.1, alpha: 0.7 });
  hair(colX, listY0 + 22 * u, colX + colW, listY0 + 22 * u, 0.5);
  const lh = 19 * u, y0 = listY0 + 46 * u;
  // the newest line pushes the list down
  const slide = lh * Math.max(0, 1 - (now - S.lastLossAt) / 140);
  g.save();
  g.beginPath(); g.rect(colX, listY0 + 26 * u, colW, listY1 - listY0 - 26 * u); g.clip();
  font(11);
  const tW = g.measureText('00:00:00.000  ').width, sW = g.measureText('ART_HISTORIC  ').width, dW = g.measureText('dwell 00000ms').width;
  const maxRows = Math.ceil((listY1 - y0) / lh) + 1;
  for (let i = 0; i < Math.min(S.forgotten.length, maxRows); i++) {
    const f = S.forgotten[i];
    const y = y0 + i * lh - slide;   // the newest slides in from above
    const depth = i / maxRows;
    const a = (1 - depth * 0.7);
    const fresh = i === 0 && now - S.lastLossAt < 1500;
    const color = fresh ? ACCENT : '#fff';
    if (!f.text) { font(11); f.text = fit(f.title, colW - tW - sW - dW - 12 * u); }
    text(wallText(f.wall), colX, y, { size: 11, alpha: a * 0.6, color });
    text(SUB(f.sub), colX + tW, y, { size: 11, alpha: a * 0.8, color });
    text(f.text, colX + tW + sW, y, { size: 11, alpha: a, color });
    text(`dwell ${f.dwell}ms`, colX + colW, y, { size: 11, alpha: a * 0.6, align: 'right', color });
  }
  g.restore();
  if (!S.forgotten.length) text(S.everLive ? 'nothing lost yet' : '—', colX, y0, { size: 11, alpha: 0.35 });
}

function indexRows(liveDwell = true) {
  const dwell = { ...S.c.dwellBy };
  if (liveDwell) {
    const sNow = sessionNow();
    for (const s of S.slots) if (s.state === 'attended' && s.attendTs != null) dwell[s.sub] = (dwell[s.sub] || 0) + Math.max(0, sNow - s.attendTs);
  }
  const subs = [...new Set([...SUBS, ...Object.keys(S.c.shownBy)])].filter((k) => k && (SUBS.includes(k) || S.c.shownBy[k]));
  const tD = subs.reduce((a, k) => a + (dwell[k] || 0), 0);
  const tS = subs.reduce((a, k) => a + (S.c.shownBy[k] || 0), 0);
  return subs.map((k) => {
    const att = tD ? (dwell[k] || 0) / tD : 0, app = tS ? (S.c.shownBy[k] || 0) / tS : 0;
    return { k, att, app, idx: tD && app ? att / app : null };
  });
}

function drawIndex(x, y, w, rowH, rows) {
  const labW = 150 * u, numW = 70 * u, barW = w - labW - numW - 160 * u, MAXI = 3;
  rows.forEach((r, i) => {
    const yy = y + i * rowH;
    text(SUB(r.k), x, yy, { size: 11, track: 0.12, alpha: 0.85 });
    text(r.idx == null ? '—' : r.idx.toFixed(2), x + labW + numW - 10 * u, yy, { size: 13, weight: 500, align: 'right' });
    const bx = x + labW + numW, by = yy - 5 * u;
    hair(bx, by, bx + barW, by, 0.2);
    if (r.idx != null) { g.globalAlpha = fadeAll; g.fillStyle = '#fff'; g.fillRect(bx, by - 1 * u, barW * Math.min(1, r.idx / MAXI), 3 * u); }
    hair(bx + barW / MAXI, by - 7 * u, bx + barW / MAXI, by + 6 * u, 0.6, [2, 2]);   // 1.0 = attention in step with appearances
    text(`att ${Math.round(r.att * 100)}% / seen ${Math.round(r.app * 100)}%`, x + w, yy, { size: 9, align: 'right', alpha: 0.5 });
  });
}

function drawBar() {
  const { m, barY, barH } = L;
  hair(m, barY, W - m, barY, 0.5);
  const y1 = barY + 30 * u;
  text('ELAPSED', m, y1, { size: 10, track: 0.2, alpha: 0.55 });
  text(clockText(sessionNow() - S.c.t0), m, y1 + 50 * u, { size: 40, weight: 500 });
  const cx = m + 330 * u;
  [['SEEN', S.c.seen], ['KEPT', S.c.kept], ['LOST', S.c.lost]].forEach(([k, v], i) => {
    const x = cx + i * 130 * u;
    text(k, x, y1, { size: 10, track: 0.2, alpha: 0.55 });
    text(String(v), x, y1 + 50 * u, { size: 40, weight: 500 });
  });
  const ix = Math.max(cx + 420 * u, W * 0.47), iw = W - m - ix;
  text('ATTENTION INDEX', ix, y1, { size: 10, track: 0.2, alpha: 0.55 });
  text('share of attention ÷ share of appearances · 1.00 = in step', ix + iw, y1, { size: 9, align: 'right', alpha: 0.4 });
  drawIndex(ix, y1 + 30 * u, iw, 26 * u, indexRows(true));
}

// ---------------------------------------------------------------- end view

// auto: the session ended (summary already set). By hand (E): the session so far.
function openEnd(auto) {
  if (!auto && (S.live || !S.end.summary)) S.end.summary = { durationMs: sessionNow(), seen: S.c.seen, kept: [...S.keptIds], lost: S.c.lost };
  S.end.on = true; S.end.since = performance.now();
}

function drawEnd(now, alpha) {
  fadeAll = alpha;
  const sm = S.end.summary || { durationMs: sessionNow(), seen: S.c.seen, kept: [...S.keptIds], lost: S.c.lost };
  const m = 48 * u;
  text('ATTENTION GRID', m, m + 14 * u, { size: 13, weight: 500, track: 0.2 });
  text('/ END OF SESSION', m + 190 * u, m + 14 * u, { size: 13, alpha: 0.5, track: 0.2 });
  hair(m, m + 40 * u, W - m, m + 40 * u, 0.25);

  // left column: totals and the index
  const lx = m, lw = W * 0.27, ty = m + 96 * u;
  const keptN = sm.kept.length;
  const rows = [['DURATION', clockText(sm.durationMs)], ['SEEN', sm.seen], ['KEPT', keptN], ['LOST', sm.lost], ['KEPT / SEEN', sm.seen ? Math.round(100 * keptN / sm.seen) + '%' : '—']];
  rows.forEach(([k, v], i) => {
    const y = ty + i * 76 * u;
    text(k, lx, y, { size: 10, track: 0.2, alpha: 0.55 });
    text(String(v), lx, y + 38 * u, { size: 34, weight: 500 });
  });
  const iy = ty + rows.length * 76 * u + 30 * u;
  text('ATTENTION INDEX', lx, iy, { size: 10, track: 0.2, alpha: 0.55 });
  drawIndexCompact(lx, iy + 30 * u, lw, 28 * u, indexRows(false));

  // right: the most and its composite, large, if this session has them; the kept images below
  const rx = lx + lw + 60 * u, rw = W - m - rx;
  let ky = m + 80 * u;
  const big = [S.mostImg && ['THE MOST', S.mostImg, S.mostCaption], S.mostComp && ['THE COMPOSITE', S.mostComp, 'real fragments of what was kept']].filter(Boolean);
  if (big.length) {
    const side = Math.min((rw - 40 * u) / 2, H - m - ky - 230 * u);
    big.forEach(([label, c, cap], i) => {
      const x = rx + i * (side + 40 * u);
      text(label, x, ky, { size: 10, track: 0.2, alpha: 0.55 });
      g.globalAlpha = alpha; g.drawImage(c, x, ky + 14 * u, side, side);
      g.globalAlpha = alpha * 0.6; g.strokeStyle = '#fff'; g.strokeRect(Math.round(x) + 0.5, Math.round(ky + 14 * u) + 0.5, side - 1, side - 1);
      font(10); text(fit(cap, side), x, ky + side + 34 * u, { size: 10, alpha: 0.6 });
    });
    ky += side + 70 * u;
  }
  text('KEPT', rx, ky, { size: 10, track: 0.2, alpha: 0.55 });
  text(String(keptN), rx + rw, ky, { size: 10, align: 'right', alpha: 0.55 });
  const avail = H - m - ky - 24 * u;
  if (!keptN) { text('nothing was kept: everything faded.', rx, ky + 34 * u, { size: 12, alpha: 0.7 }); }
  else {
    // largest square size that fits all kept images in the space left
    const gap = 8 * u;
    let side = Math.min(avail, 260 * u);
    while (side > 24 * u) {
      const perRow = Math.max(1, Math.floor((rw + gap) / (side + gap)));
      if (Math.ceil(keptN / perRow) * (side + gap) - gap <= avail) break;
      side -= 4 * u;
    }
    const perRow = Math.max(1, Math.floor((rw + gap) / (side + gap)));
    sm.kept.forEach((id, i) => {
      const x = rx + (i % perRow) * (side + gap), y = ky + 16 * u + Math.floor(i / perRow) * (side + gap);
      if (y + side > H) return;
      const info = S.images.get(id);
      const c = info?.src ? thumb(info.src) : null;
      if (c) { g.globalAlpha = alpha; g.drawImage(c, x, y, side, side); }
      g.globalAlpha = alpha * 0.5; g.strokeStyle = '#fff'; g.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, side - 1, side - 1);
    });
  }
  text('E BACK TO LIVE', W - m, H - 18 * u, { size: 9, align: 'right', track: 0.16, alpha: 0.3 });
  fadeAll = 1;
}

function drawIndexCompact(x, y, w, rowH, rows) {
  const labW = 140 * u, numW = 60 * u, barW = w - labW - numW, MAXI = 3;
  rows.forEach((r, i) => {
    const yy = y + i * rowH;
    text(SUB(r.k), x, yy, { size: 10, track: 0.12, alpha: 0.85 });
    text(r.idx == null ? '—' : r.idx.toFixed(2), x + labW + numW - 10 * u, yy, { size: 12, weight: 500, align: 'right' });
    const bx = x + labW + numW, by = yy - 4 * u;
    hair(bx, by, bx + barW, by, 0.2);
    if (r.idx != null) { g.globalAlpha = fadeAll; g.fillStyle = '#fff'; g.fillRect(bx, by - 1 * u, barW * Math.min(1, r.idx / MAXI), 3 * u); }
    hair(bx + barW / MAXI, by - 7 * u, bx + barW / MAXI, by + 6 * u, 0.6, [2, 2]);
  });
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
    case 'r': S.c = fresh(sessionNow()); S.forgotten = []; S.keptIds = new Set(); S.slots.forEach((s) => { s.kept = false; }); break;
    case 'e': if (S.end.on) S.end.on = false; else openEnd(false); break;
    default: return;
  }
  e.preventDefault();
});
addEventListener('pointerdown', audioStart);
addEventListener('resize', resize);

// ---------------------------------------------------------------- start

resize();
if (typeof BroadcastChannel !== 'undefined') {
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = (e) => { try { onMessage(e.data); } catch (err) { console.warn('room: bad message', err); } };
    ch.postMessage({ type: 'hello' });   // a session already running answers with its board
  } catch (e) { console.warn('room: no live feed', e); }
}
document.fonts?.ready.then(layout).catch(() => {});
requestAnimationFrame(frame);
