import './style.css';
import QRCode from 'qrcode';
import { supabase, isLocalMode } from './supabase.js';
import { loadSettings, isTestRun } from './config.js';
import { loadManifest, tileUrl, byId } from './images.js';
import { createClock } from './clock.js';
import { createGrid } from './grid.js';
import { emit as roomEmit } from './broadcast.js';
import { md5 } from './md5.js';
import { createRandomSampler, createAttentiveSampler } from './sampler.js';
import { loadImageEmbeddings } from './embeddings.js';
import { createMouseSource } from './attention/mouse.js';
import { createLogger } from './logger.js';
import { computeResults, renderResults, collectiveSurvival, posterPng, SUB_ORDER, SUB_LABELS } from './results.js';

const $ = (s) => document.querySelector(s);
const show = (id) => document.querySelectorAll('.screen').forEach((el) => { el.hidden = el.id !== id; });
const uuid = () => crypto.randomUUID();
const isTest = isTestRun();
// ?save=0: a dry run. Nothing is written to the database (the session, the results and the most all
// stay in this browser); the room's numbers are still read, to compare with.
const noSave = new URLSearchParams(location.search).get('save') === '0';

function participantKey() {
  try {
    let k = localStorage.getItem('ag_participant');
    if (!k) { k = uuid(); localStorage.setItem('ag_participant', k); }
    return k;
  } catch { return null; }
}

function tooSmall() {
  const coarse = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
  return coarse || innerWidth < 900 || innerHeight < 500;
}

let settings, images, imagesById;

async function init() {
  [settings, images] = await Promise.all([loadSettings(supabase), loadManifest()]);
  imagesById = byId(images);
  document.title = settings.title;
  document.querySelectorAll('[data-title]').forEach((el) => { el.textContent = settings.title; });
  if (isLocalMode) $('#mode-note').textContent = 'Local mode — nothing is saved (Supabase not configured).';
  if (isTest) $('#mode-note').textContent += ' Test run.';
  if (noSave) $('#mode-note').textContent += ' Dry run: nothing is saved.';

  if (tooSmall()) { show('screen-mobile'); return; }
  chooseMode();

  // Look with: eyes (gaze) or the mouse. Preselected from /admin or ?input=; the visitor decides.
  const pre = document.querySelector(`input[name="input"][value="${settings.inputMode === 'gaze' ? 'gaze' : 'mouse'}"]`);
  if (pre) pre.checked = true;
  // the CLIP vectors for the attentive sampler, loaded while the visitor reads the start screen
  if (settings.sampler === 'attentive') loadImageEmbeddings();

  const name = $('#name'), consent = $('#consent'), go = $('#start');
  const check = () => { go.disabled = !(name.value.trim() && consent.checked); };
  name.addEventListener('input', check);
  consent.addEventListener('change', check);
  $('#start-form').addEventListener('submit', (e) => { e.preventDefault(); if (!go.disabled) startSession(name.value.trim()); });
  // preload the first images
  images.slice(0, 40).forEach((i) => { new Image().src = tileUrl(i); });
}

// On my own, or in a room. In a room, /room opens in a second window of this browser (it hears this
// window through a BroadcastChannel); this window stays the visitor's. A browser lets one click open
// one window, so the grid stays here. ?mode=single|room skips the question (kept on "start again").
const ROOM_URL = '/room.html?color=1';
function setMode(mode) {
  const u = new URL(location.href);
  u.searchParams.set('mode', mode);
  history.replaceState(null, '', u);
}
function roomNote() {
  $('#mode-note').insertAdjacentHTML('afterbegin', 'The room is open in a second window: move it to the projector and press F there for full screen. Keep this window full width. '
    + `<a href="${ROOM_URL}" target="attention-room">Open the room again</a>. `);
}
function chooseMode() {
  const mode = new URLSearchParams(location.search).get('mode');
  if (mode === 'single') { show('screen-start'); return; }
  if (mode === 'room') { show('screen-start'); roomNote(); return; }
  show('screen-choose');
  $('#choose-single').onclick = () => { setMode('single'); show('screen-start'); };
  $('#choose-room').onclick = () => {
    const w = Math.round(screen.availWidth * 0.8), h = Math.round(screen.availHeight * 0.8);
    const win = window.open(ROOM_URL, 'attention-room', `popup=yes,width=${w},height=${h}`);
    if (!win) {
      $('#choose-note').innerHTML = `This browser blocked the second window. <a href="${ROOM_URL}" target="attention-room">Open the room</a>, then come back to this window.`;
      $('#choose-room').onclick = () => { setMode('room'); show('screen-start'); roomNote(); };
      $('#choose-room').querySelector('b').textContent = 'Continue in a room';
      return;
    }
    setMode('room');
    show('screen-start');
    roomNote();
    window.focus();
  };
}

async function startSession(displayName) {
  const sessionId = uuid();
  const clock = createClock();

  // Input: mouse by default. In gaze mode the visitor calibrates first; if the camera is refused
  // or they prefer not to, the session runs with the mouse and is recorded as such.
  let inputMode = 'mouse', gazeErrorPx = null;
  const chosen = document.querySelector('input[name="input"]:checked')?.value;
  if (chosen) settings = { ...settings, inputMode: chosen };   // recorded with the session's settings
  if (settings.inputMode === 'gaze') {
    show('screen-calibrate');
    const { runCalibration } = await import('./attention/calibrate.js');
    const showDot = new URLSearchParams(location.search).get('gazedot') === '1';   // debug: show where it thinks you look
    ({ mode: inputMode, errorPx: gazeErrorPx } = await runCalibration({ cols: settings.cols, showDot, engine: settings.gazeEngine }));
  }
  const attention = inputMode === 'gaze'
    ? (await import('./attention/gaze.js')).createGazeSource()
    : createMouseSource();
  const logger = createLogger(noSave ? null : supabase, sessionId, inputMode);
  // New images: attentive (most are the images most like what this visitor kept so far) or random.
  // Without the vectors it is random, and the session records which sampler actually ran.
  let sampler = createRandomSampler(images, settings);
  if (settings.sampler === 'attentive') {
    const emb = await loadImageEmbeddings().catch(() => null);
    if (emb?.vectors) sampler = createAttentiveSampler(images, settings, emb.vectors);
  }
  if (sampler.name !== settings.sampler) settings = { ...settings, sampler: sampler.name };

  show('screen-grid');
  const gridEl = $('#grid');
  const grid = createGrid({
    el: gridEl, settings, sampler, attention, clock, tileUrl,
    onExposureDone: (e) => logger.exposure(e),
    onEvent: (e) => logger.event(e),
  });

  const tilePx = gridEl.firstElementChild?.getBoundingClientRect().width || null;
  logger.startSession({
    participant_key: participantKey(),
    display_name: displayName,
    is_test: isTest,
    config: settings,
    viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, tile_px: Math.round(tilePx || 0), gaze_error_px: gazeErrorPx, gaze_engine: inputMode === 'gaze' ? settings.gazeEngine : null },
    user_agent: navigator.userAgent,
  });

  clock.start();
  grid.start();
  roomEmit('meta', { input_mode: inputMode, title: settings.title || null, session_key: md5(sessionId), saving: !noSave });   // for /room (demo projection)

  // ----- header controls -----
  const endBtn = $('#end'), statsBtn = $('#stats-btn'), overlay = $('#stats');
  endBtn.disabled = true;
  let ended = false;

  // "Keep going?" every settings.endPromptS seconds (session time). No answer → the session ends.
  const prompt = $('#prompt');
  let nextPromptAt = settings.endPromptS > 0 ? settings.endPromptS : Infinity;
  let nContinues = 0, promptTimer = null;
  const closePrompt = () => { clearInterval(promptTimer); promptTimer = null; prompt.hidden = true; };
  const openPrompt = () => {
    grid.pause();
    prompt.hidden = false;
    let left = Math.max(1, Math.round(settings.promptTimeoutS ?? 15));
    $('#prompt-count').textContent = left;
    promptTimer = setInterval(() => {
      left -= 1;
      $('#prompt-count').textContent = left;
      if (left <= 0) { closePrompt(); finish('prompt_timeout'); }
    }, 1000);
    $('#prompt-go').focus();
  };
  $('#prompt-go').onclick = () => {
    closePrompt();
    nContinues++;
    nextPromptAt += settings.endPromptS;
    grid.resume();
  };
  $('#prompt-end').onclick = () => { closePrompt(); finish('prompt'); };

  const finish = async (reason) => {
    if (ended) return;
    ended = true;
    clearInterval(tick);
    closePrompt();
    overlay.hidden = true;
    const durationMs = clock.now();
    grid.stop();
    show('screen-end');
    $('#end-status').textContent = 'Saving…';
    await logger.endSession(reason, durationMs, { n_continues: nContinues });
    $('#end-status').textContent = '';
    showEnd({ sessionId, displayName, grid, durationMs, logger });
  };

  const tick = setInterval(() => {
    const s = clock.now() / 1000;
    endBtn.disabled = s < settings.endEnabledAfterS;
    endBtn.title = endBtn.disabled ? `Available after ${settings.endEnabledAfterS} s` : '';
    if (s >= settings.autoEndS) finish('auto');
    else if (s >= nextPromptAt && prompt.hidden && overlay.hidden && !ended) openPrompt();
  }, 250);

  endBtn.onclick = () => finish('user');
  statsBtn.onclick = () => {
    if (!prompt.hidden) return;
    if (overlay.hidden) { grid.pause(); renderLive(grid, clock); overlay.hidden = false; }
    else { overlay.hidden = true; grid.resume(); }
  };
  $('#stats-close').onclick = () => { overlay.hidden = true; grid.resume(); };

  addEventListener('pagehide', () => { if (!ended) logger.endSession('abandoned', clock.now()); });
}

function renderLive(grid, clock) {
  const ex = grid.liveExposures();
  const s = Math.floor(clock.now() / 1000);
  const bySub = {};
  for (const e of ex) {
    const b = (bySub[e.subcategory] ||= { shown: 0, dwell: 0 });
    b.shown++; b.dwell += e.total_dwell_ms;
  }
  const total = Object.values(bySub).reduce((a, b) => a + b.dwell, 0) || 1;
  $('#stats-body').innerHTML = `
    <div class="numbers">
      <div><b>${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</b><span>time</span></div>
      <div><b>${grid.stats.seen}</b><span>images seen</span></div>
      <div><b>${grid.stats.lost}</b><span>images lost</span></div>
    </div>
    <h3>Your attention so far</h3>
    <div class="bars">${SUB_ORDER.filter((k) => bySub[k]).map((k) => {
      const v = bySub[k].dwell / total;
      return `<div class="bar-row"><span class="bar-label">${SUB_LABELS[k]}</span><span class="bar-track"><span class="bar-fill" style="width:${v * 100}%"></span></span><span class="bar-value">${Math.round(v * 100)}%</span></div>`;
    }).join('')}</div>
    <p class="muted">The grid is paused while this is open.</p>`;
}

async function showEnd({ sessionId, displayName, grid, durationMs, logger }) {
  const r = computeResults({ exposures: grid.exposures, events: grid.events, cols: settings.cols, durationMs, dwellThresholdMs: settings.dwellThresholdMs });
  let collective = null;
  if (supabase) {
    const { data } = await supabase.rpc('collective_stats', { p_include_test: isTest });
    if (data?.sessions) collective = collectiveSurvival(data);
  }
  renderResults($('#results'), r, { imagesById, tileUrl, collective, name: displayName });

  // The written reading: what was kept, what faded, compared with everyone.
  { const box = document.createElement('div'); box.className = 'summary'; box.hidden = true; $('#results').before(box);
    import('./summaryText.js').then((T) => T.personalSummary(box, { exposures: grid.exposures, imagesById, collective: collective, dwellThresholdMs: settings.dwellThresholdMs ?? 300, durationMs: r.durationMs })); }

  // RankNet: images this visitor might have been drawn to (never shown to them). Optional.
  import('./drawnView.js').then((D) => D.renderDrawnTo($('#drawn'), {
    items: grid.exposures.map((e) => ({ id: e.image_id, kept: (e.total_dwell_ms || 0) >= (settings.dwellThresholdMs ?? 300) })),
    images, who: 'you', seed: sessionId,
  })).catch((e) => console.warn('drawn to', e));

  const qrBox = $('#qr');
  if (supabase && !noSave) {
    const url = `${location.origin}/r/${sessionId}`;
    qrBox.innerHTML = '<canvas></canvas><p>Scan to take your results with you</p>';
    QRCode.toCanvas(qrBox.querySelector('canvas'), url, { width: 200, margin: 1 });
    const a = document.createElement('a'); a.href = url; a.textContent = 'open link'; a.target = '_blank';
    qrBox.querySelector('p').append(' · ', a);
  } else {
    qrBox.innerHTML = noSave ? '<p class="muted">Dry run: nothing was saved, so there is no results link.</p>' : '<p class="muted">QR code appears once the database is connected.</p>';
  }
  // The Most (found + composite). Optional: if anything is missing, the end screen stays as it was.
  let mostView = null;
  const mostReady = (async () => {
    try {
      const M = await import('./mostView.js');
      const most = await M.computeSessionMost({ sessionId, exposures: grid.exposures, settings });
      if (!most) return;
      roomEmit('most', { most });   // for /room (demo projection)
      const all = await M.allImagesById(images);
      const { splitSession: split0 } = await import('./most.js');
      const build = M.buildHref(split0(grid.exposures, settings?.dwellThresholdMs ?? 300), most);
      mostView = M.renderMost($('#most'), most, all, { build });
      await logger.saveMost(most);

      // The animated map: reshuffled by what was kept, then cut into the composite (loops; GIF; full screen).
      import('./atlasStage.js').then(async (S) => {
        const { splitSession } = await import('./most.js');
        const sp = splitSession(grid.exposures, settings?.dwellThresholdMs ?? 300);
        const el = document.createElement('figure');
        el.hidden = true;
        $('#most').before(el);
        const stills = document.createElement('section');
        stills.className = 'results'; stills.hidden = true;
        $('#results').after(stills);
        S.personalStage(el, { kept: sp.kept, letGo: sp.letGo, shown: [...sp.shown], most, srcFor: (id) => M.imageUrl(all[id] || { file: '' }), stillsEl: stills });
      }).catch((e) => console.warn('map animation', e));
    } catch (e) { console.warn('most failed', e); }
  })();

  $('#save-png').onclick = async () => {
    await mostReady;
    if (mostView?.canvas) await mostView.canvas.ready.catch(() => {});
    const blob = await posterPng(r, { imagesById, tileUrl, name: displayName, title: settings.title, most: mostView });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'my-attention.png'; a.click();
  };
  $('#again').onclick = () => location.reload();
}

init().catch((e) => {
  console.error(e);
  document.body.innerHTML = `<p style="padding:2rem">Could not start: ${String(e.message || e)}</p>`;
});
