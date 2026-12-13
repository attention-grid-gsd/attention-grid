// Webcam gaze attention source.
//
// Same interface as mouse.js:
//
//   const source = createGazeSource();
//   source.start(gridEl, { onEnter(slot), onLeave(slot) });
//   source.stop();
//
// Two interchangeable engines turn the camera picture into a screen position:
//   'webgazer'  WebGazer.js (learns from a small picture of each eye)
//   'iris'      MediaPipe iris landmarks + head pose (see iris.js)
// Both are large, so they are loaded only when gaze mode is used. The camera picture is processed
// in the browser and never leaves the visitor's computer; like the mouse source, this file only
// reports WHICH tile has attention.
//
// Flow (see calibrate.js): startCamera() → calibration dots → createGazeSource() → stopCamera().

// Engine interface: start({ showDot }), showPreview(on), record(x, y), setListener(fn | null), stop()
// The listener is called for every camera frame with { x, y } in window pixels, or null (no face).
let engine = null;

async function createWebgazerEngine() {
  const mod = await import('webgazer/dist/webgazer.commonjs2.js');
  // The CommonJS build nests the object differently in dev and in the production bundle; unwrap until we find it.
  let w = mod;
  for (let i = 0; i < 4 && w && !w.begin; i++) w = w.webgazer || w.default;
  if (!w?.begin) throw new Error('WebGazer failed to load');
  return {
    name: 'webgazer',
    async start({ showDot = false } = {}) {
      w.params.faceMeshSolutionPath = '/mediapipe/face_mesh';   // copied by scripts/copy-mediapipe.mjs
      w.saveDataAcrossSessions(false);   // shared laptops: every visitor calibrates from scratch
      w.applyKalmanFilter(true);
      w.setRegression('ridge');
      w.showPredictionPoints(showDot);
      await w.begin(() => {});
      // By default WebGazer learns from every mouse move and click on the page. We only want it to
      // learn from the calibration dots, so we switch that off and feed it points ourselves.
      w.removeMouseEventListeners();
    },
    showPreview(on) { w.showVideoPreview(on); },
    record(x, y) { w.recordScreenPosition(x, y, 'click'); },
    setListener(fn) { if (fn) w.setGazeListener(fn); else w.clearGazeListener(); },
    stop() { try { w.clearGazeListener(); w.pause(); w.stopVideo(); w.end(); } catch { /* already gone */ } },
  };
}

const ENGINES = {
  webgazer: createWebgazerEngine,
  iris: async () => (await import('./iris.js')).createIrisEngine(),
};

// A further engine (for example a hardware eye tracker) can be added without touching this file.
export function registerEngine(name, factory) { ENGINES[name] = factory; }

// Loads the engine and turns the camera on. Rejects if the camera is refused or unavailable.
export async function startCamera({ engine: name = 'iris', showDot = false } = {}) {
  if (engine) return engine;
  const e = await (ENGINES[name] || ENGINES.iris)();
  await e.start({ showDot });
  engine = e;
  return e;
}

export function showCameraPreview(on) { engine?.showPreview(on); }

// One calibration sample: "the visitor is looking at (x, y) right now".
export function recordPoint(x, y) { engine?.record(x, y); }

// A calibration dot at (x, y) that the visitor looks at for `ms`. Engines that can, use every camera
// frame in that time; the others get a sample every 150 ms.
export async function capturePoint(x, y, ms) {
  if (!engine) return;
  if (engine.capture) { await engine.capture(x, y, ms); return; }
  for (let t = 150; t <= ms; t += 150) {
    await new Promise((r) => setTimeout(r, 150));
    engine.record(x, y);
  }
}

// A round of calibration dots is complete: lets the engine tune itself on everything it has seen.
export function finishCalibration() { return engine?.finish?.() ?? null; }

// Collects raw predictions for `ms` and resolves with the list of {x, y}.
export function samplePredictions(ms) {
  return new Promise((resolve) => {
    const pts = [];
    engine.setListener((d) => { if (d) pts.push({ x: d.x, y: d.y }); });
    setTimeout(() => { engine.setListener(null); resolve(pts); }, ms);
  });
}

export function stopCamera() {
  if (!engine) return;
  try { engine.stop(); } catch { /* already gone */ }
  engine = null;
}

// holdMs: (smoothed) gaze must rest on a new tile this long before it counts (filters jitter and passing glances).
// lostMs: gaze must be off the grid / face lost this long before attention is released (filters blinks).
// smoothMs: predictions are averaged (median) over this window before deciding on a tile.
// stickiness: to leave the current tile, gaze must be this far from its centre, in tile widths
//             (0.5 = exactly the border); a little more than 0.5 stops flicker between neighbours.
// driftCorrection: there are only a few places to look at (the tiles), so over many looks the gaze
//             should sit, on average, on tile centres. If it sits consistently off to one side, the
//             visitor has shifted in their seat since calibration; that shift is measured and
//             subtracted, a little at a time. It can never move the gaze by more than 0.3 tiles.
export function createGazeSource({ holdMs = 120, lostMs = 400, smoothMs = 250, stickiness = 0.57, driftCorrection = true } = {}) {
  const DRIFT_RATE = 0.06;      // share of each look's offset that is taken over
  const DRIFT_MAX = 0.3;        // limit, in tile widths
  const DRIFT_MIN_FRAMES = 12;  // a look needs this many frames (about 400 ms) to count
  const DRIFT_TRUST = 0.3;      // only looks that sat this close to the tile centre (in tile widths) count:
                                // a look near a border may really belong to the neighbour, and learning
                                // from it would push the correction the wrong way and make it worse over time
  const DRIFT_SPREAD = 4;       // the last few looks must be on at least this many different tiles, so that
                                // staring at one image (or one corner) can't drag the whole screen towards it
  let driftLooks = [];          // recent trusted looks: { slot, dx, dy }
  let drift = { x: 0, y: 0 };
  let look = [];                // offsets from the tile centre during the current look: { dx, dy }
  let current = null;
  let candidate = null;
  let candidateSince = 0;
  let handlers = null;
  let grid = null;
  let tiles = [];
  let recent = [];   // predictions of the last smoothMs: { t, x, y }
  const median = (a) => { const v = [...a].sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };

  const measure = () => {
    tiles = [...grid.querySelectorAll('[data-slot]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { slot: Number(el.dataset.slot), cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height };
    });
  };

  // Nearest tile to the gaze point. Webcam gaze is only accurate to about one tile, so points
  // slightly outside the grid snap to the edge tiles; further out counts as "looking away".
  const slotAt = (x, y) => {
    let best = null, bestD = Infinity;
    for (const t of tiles) {
      const dx = (x - t.cx) / t.w, dy = (y - t.cy) / t.h;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      if (t.slot === current && d < stickiness) { best = t; bestD = d; break; }   // stay unless clearly elsewhere
      if (d < bestD) { bestD = d; best = t; }
    }
    if (!best || bestD > 1) return null;   // more than half a tile outside the grid
    // Something is covering the grid (stats overlay): nothing is attended.
    const top = document.elementFromPoint(best.cx, best.cy);
    return top && grid.contains(top) ? best.slot : null;
  };

  // A look at a tile has ended: nudge the drift estimate by where the gaze sat relative to its centre.
  const learnDrift = () => {
    const frames = look; look = [];
    if (!driftCorrection || frames.length < DRIFT_MIN_FRAMES) return;
    const t = tiles.find((q) => q.slot === current);
    if (!t) return;
    const dx = median(frames.map((f) => f.dx)), dy = median(frames.map((f) => f.dy));
    if (Math.abs(dx) > DRIFT_TRUST * t.w || Math.abs(dy) > DRIFT_TRUST * t.h) return;
    driftLooks.push({ slot: current, dx, dy });
    if (driftLooks.length > 8) driftLooks.shift();
    if (new Set(driftLooks.map((l) => l.slot)).size < DRIFT_SPREAD) return;
    // Move by a share of the typical offset of the recent looks (not just this one).
    const lim = DRIFT_MAX * t.w;
    const clamp = (v) => Math.max(-lim, Math.min(lim, v));
    drift = {
      x: clamp(drift.x + DRIFT_RATE * median(driftLooks.map((l) => l.dx))),
      y: clamp(drift.y + DRIFT_RATE * median(driftLooks.map((l) => l.dy))),
    };
  };

  const set = (slot) => {
    if (slot === current) return;
    if (current !== null) learnDrift();
    if (current !== null) handlers.onLeave(current);
    current = slot;
    if (current !== null) handlers.onEnter(current);
  };

  const onGaze = (data) => {
    const now = performance.now();
    if (data) recent.push({ t: now, x: data.x, y: data.y });
    while (recent.length && now - recent[0].t > smoothMs) recent.shift();
    // Face lost (blink, looking away): no new point; once the window empties there is no gaze.
    let slot = null;
    if (data && recent.length) {
      const x = median(recent.map((p) => p.x)) - drift.x, y = median(recent.map((p) => p.y)) - drift.y;
      slot = slotAt(x, y);
      if (slot !== null && slot === current) {
        const t = tiles.find((q) => q.slot === slot);
        look.push({ dx: x - t.cx, dy: y - t.cy });
      }
    }
    if (slot !== candidate) { candidate = slot; candidateSince = now; }
    if (candidate === current) return;
    if (now - candidateSince >= (candidate === null ? lostMs : holdMs)) set(candidate);
  };

  const onBlur = () => { candidate = null; recent = []; look = []; set(null); };
  // People look at what they click (stats, end): each click is a free calibration sample.
  const onClick = (e) => { if (e.isTrusted) recordPoint(e.clientX, e.clientY); };

  return {
    name: 'gaze',
    start(gridEl, h) {
      grid = gridEl; handlers = h;
      measure();
      window.addEventListener('resize', measure);
      window.addEventListener('blur', onBlur);
      document.addEventListener('click', onClick, true);
      engine.setListener(onGaze);
    },
    stop() {
      set(null);
      window.removeEventListener('resize', measure);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('click', onClick, true);
      stopCamera();
    },
    // Called by the engine when it pauses; forces a "leave" so no time is counted while paused.
    release() { candidate = null; recent = []; look = []; set(null); },
  };
}
