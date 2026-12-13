// Calibration screen for gaze mode. Runs before the grid.
//
//   const { mode, errorPx } = await runCalibration({ cols, showDot, engine });
//
// mode is 'gaze' (camera on, calibrated, ready for createGazeSource) or 'mouse'
// (camera refused, not available, or the visitor chose the mouse).
// errorPx is the measured average gaze error after calibration (stored with the session).
import { startCamera, stopCamera, showCameraPreview, capturePoint, finishCalibration, samplePredictions } from './gaze.js';

const DOT_HOLD_MS = 1200;    // after the click the dot shrinks this long while the eyes are measured
// 13 calibration dots (% of the window): centre first, then an outer ring that reaches just beyond
// the centres of the corner and edge images (so those are inside the calibrated area, not at its
// rim), then four in between.
const CALIB_POINTS = [
  [50, 50], [7, 15], [93, 15], [93, 85], [7, 85], [50, 15], [93, 50], [50, 85], [7, 50],
  [30, 34], [70, 34], [70, 66], [30, 66],
];
// 4 check dots at places that were NOT calibrated.
const CHECK_POINTS = [[40, 26], [78, 42], [60, 74], [22, 58]];
const GOOD_ERROR_TILES = 0.6;   // average error below 0.6 tile widths: gaze usually lands on the right tile

const $ = (s) => document.querySelector(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };

// Shows the text panel and resolves with the key of the button that was clicked.
function panel(title, text, buttons = []) {
  $('#calib-dot').hidden = true;
  $('#calib-panel').hidden = false;
  $('#calib-title').textContent = title;
  $('#calib-text').textContent = text;
  const box = $('#calib-actions');
  box.innerHTML = '';
  return new Promise((resolve) => {
    buttons.forEach(([key, label, link]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; if (link) b.className = 'link';
      b.onclick = () => resolve(key);
      box.append(b);
    });
  });
}

function placeDot(xPct, yPct) {
  const dot = $('#calib-dot');
  dot.style.left = `${xPct}%`; dot.style.top = `${yPct}%`;
  dot.hidden = false;
  const r = dot.getBoundingClientRect();
  return { dot, x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

// Short instruction right next to the dot, so nobody has to look away from the dot to read it.
function hint(text, xPct, yPct) {
  const el = $('#calib-hint');
  el.hidden = !text;
  if (!text) return;
  el.textContent = text;
  el.style.top = `${yPct}%`;
  el.style.left = el.style.right = 'auto';
  el.classList.toggle('above', yPct > 70);
  if (xPct < 25) { el.style.left = `calc(${xPct}% - 20px)`; el.dataset.align = 'left'; }
  else if (xPct > 75) { el.style.right = `calc(${100 - xPct}% - 20px)`; el.dataset.align = 'right'; }
  else { el.style.left = `${xPct}%`; el.dataset.align = 'center'; }
}

async function clickDots() {
  $('#calib-panel').hidden = true;
  const n = CALIB_POINTS.length;
  for (let i = 0; i < n; i++) {
    const [px, py] = CALIB_POINTS[i];
    const { dot, x, y } = placeDot(px, py);
    dot.classList.remove('check', 'shrink');
    dot.classList.add('pulse');
    hint(`Look at the dot and click it  ·  ${i + 1} / ${n}`, px, py);
    await new Promise((resolve) => { dot.onclick = resolve; });
    dot.onclick = null;
    // One click, then the dot shrinks to hold the gaze while we take the samples.
    dot.classList.remove('pulse');
    dot.classList.add('shrink');
    hint('Keep looking…', px, py);
    await capturePoint(x, y, DOT_HOLD_MS);
    dot.classList.remove('shrink');
  }
  hint('');
}

// Returns the average distance (px) between where the visitor looks and where WebGazer thinks they look.
async function checkAccuracy() {
  $('#calib-panel').hidden = true;
  const errors = [];
  for (const [px, py] of CHECK_POINTS) {
    const { dot, x, y } = placeDot(px, py);
    dot.classList.remove('pulse', 'shrink');
    dot.classList.add('check'); dot.textContent = ''; dot.onclick = null;
    hint(`Just look at the red dot, no clicking  ·  ${errors.length + 1} / ${CHECK_POINTS.length}`, px, py);
    await wait(900);                             // time for the eyes to arrive
    const pts = await samplePredictions(1200);
    const m = median(pts.map((p) => Math.hypot(p.x - x, p.y - y)));
    errors.push(m === null ? Infinity : m);
    // The error is measured; now learn from this dot too (four extra positions for free).
    await capturePoint(x, y, 450);
  }
  $('#calib-dot').hidden = true;
  hint('');
  if (errors.includes(Infinity)) return null;    // face was lost during the check
  return errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null;
}

export async function runCalibration({ cols = 6, showDot = false, engine = 'iris' } = {}) {
  const useMouse = () => { stopCamera(); return { mode: 'mouse', errorPx: null }; };

  const first = await panel(
    'This piece follows your eyes',
    'It uses your camera to see which image you are looking at. The camera picture stays on this computer and is never saved or sent anywhere; only which image has your attention is recorded.',
    [['cam', 'Turn on camera'], ['mouse', 'Use the mouse instead', true]],
  );
  if (first === 'mouse') return useMouse();
  // Full screen: bigger images are easier to tell apart by eye, and the window can't move after calibration.
  try { await document.documentElement.requestFullscreen?.(); } catch { /* not allowed: carry on in the window */ }

  panel('Starting the camera…', 'Your browser will ask for permission. The first start can take a few seconds.');
  try {
    await startCamera({ engine, showDot });
  } catch (e) {
    console.warn('gaze: camera unavailable', e);
    await panel('No camera', 'The camera could not be started, so this session uses the mouse: images you hover over stay.', [['ok', 'Continue with mouse']]);
    return useMouse();
  }

  showCameraPreview(true);
  const pos = await panel(
    'Find a comfortable position',
    'Sit about an arm’s length from the screen with your whole face in the camera picture (its frame turns green). Good light on your face helps. Try to keep your head still from here on.',
    [['go', 'Continue'], ['mouse', 'Use the mouse instead', true]],
  );
  if (pos === 'mouse') return useMouse();
  showCameraPreview(false);

  for (;;) {
    const go = await panel(
      'Teach it your eyes',
      `A dot will appear in ${CALIB_POINTS.length} places, one after another. Look straight at each dot, click it once, and keep looking while it shrinks. Move your eyes, not your head. It takes about 30 seconds.`,
      [['go', 'Start'], ['mouse', 'Use the mouse instead', true]],
    );
    if (go === 'mouse') return useMouse();
    await clickDots();
    finishCalibration();

    await panel('Quick check', 'Now just look at each of the 4 dots until it moves on. No clicking.', [['go', 'Start']]);
    const errorPx = await checkAccuracy();
    finishCalibration();   // the check dots were learned from too: tune again with all 17
    const tile = innerWidth / cols;
    const good = errorPx !== null && errorPx < GOOD_ERROR_TILES * tile;

    const figure = showDot && errorPx !== null ? `  [error: ${Math.round(errorPx)} px = ${(errorPx / tile).toFixed(2)} image widths]` : '';
    const next = await panel(
      good ? 'Ready' : 'Eye tracking is rough',
      good
        ? 'Eye tracking is working. Images you look at will stay; the ones you don’t look at fade away. Keep your head roughly where it is.' + figure
        : 'It can’t tell reliably which image you are looking at. More light on your face, a steadier head position, or removing reflective glasses usually helps. You can calibrate again or use the mouse.' + figure,
      good
        ? [['start', 'Start experience'], ['again', 'Calibrate again', true]]
        : [['again', 'Calibrate again'], ['start', 'Start anyway', true], ['mouse', 'Use the mouse instead', true]],
    );
    if (next === 'start') return { mode: 'gaze', errorPx: errorPx === null ? null : Math.round(errorPx) };
    if (next === 'mouse') return useMouse();
    // 'again': keeps what it learned and adds another round of clicks
  }
}
