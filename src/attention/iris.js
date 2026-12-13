// Iris-landmark gaze engine (MediaPipe Face Landmarker, runs in the browser).
//
// An alternative to WebGazer with the same job: turn the camera picture into a screen position.
// Per camera frame it measures
//   - where each iris sits inside its eye (along and across the eye-corner line),
//   - how open each eye is (lids drop when looking down),
//   - MediaPipe's own "eye look up/down/in/out" scores,
//   - the head's rotation and position,
// and a ridge regression, trained on the calibration dots, maps those numbers to screen x / y.
// Everything runs locally; no picture leaves the computer.
//
// Engine interface (shared with the WebGazer engine in gaze.js):
//   start({ showDot }), showPreview(on), record(x, y), setListener(fn | null), stop()
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

const WASM_PATH = '/mediapipe/tasks-wasm';           // copied by scripts/copy-mediapipe.mjs
const MODEL_PATH = '/models/face_landmarker.task';

// Landmark numbers (MediaPipe Face Mesh convention). A = the eye on the left of the camera image.
const EYES = [
  { iris: 468, corners: [33, 133], lids: [159, 145] },
  { iris: 473, corners: [362, 263], lids: [386, 374] },
];
const LOOK_SHAPES = [
  'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookUpLeft', 'eyeLookUpRight',
  'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight',
];
const BLINK_SHAPES = ['eyeBlinkLeft', 'eyeBlinkRight'];
const RIDGE = 1;            // regularisation strength
const MIN_SAMPLES = 24;     // no predictions before this many calibration samples

export async function loadLandmarker() {
  const files = await FilesetResolver.forVisionTasks(WASM_PATH);
  const make = (delegate) => FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
  try { return await make('GPU'); } catch { return make('CPU'); }
}

// Turns one detection result into a list of numbers, or null (no face, or mid-blink).
// Each number is scaled so its normal range is roughly -1…1; the scales are fixed rather than
// learned so that a head that kept still during calibration can't blow up the result later.
export function extractFeatures(result, w, h) {
  const lm = result.faceLandmarks?.[0];
  if (!lm || lm.length < 478) return null;

  const shapes = {};
  for (const c of result.faceBlendshapes?.[0]?.categories || []) shapes[c.categoryName] = c.score;
  if (BLINK_SHAPES.some((n) => (shapes[n] ?? 0) > 0.5)) return null;

  const pt = (i) => [lm[i].x * w, lm[i].y * h];
  const f = [];
  for (const eye of EYES) {
    const [ax, ay] = pt(eye.corners[0]), [bx, by] = pt(eye.corners[1]);
    const width = Math.hypot(bx - ax, by - ay);
    if (width < 4) return null;                        // face too small / too far away
    const ux = (bx - ax) / width, uy = (by - ay) / width;   // along the eye
    const [ix, iy] = pt(eye.iris);
    const dx = ix - (ax + bx) / 2, dy = iy - (ay + by) / 2;
    const [tx, ty] = pt(eye.lids[0]), [lx, ly] = pt(eye.lids[1]);
    f.push(
      ((dx * ux + dy * uy) / width) * 10,              // iris left/right within the eye
      ((-dx * uy + dy * ux) / width) * 10,             // iris up/down within the eye
      (Math.hypot(lx - tx, ly - ty) / width) * 3,      // eye openness
    );
  }
  for (const n of LOOK_SHAPES) f.push((shapes[n] ?? 0) * 2);

  // Head pose: 4×4 matrix, column-major. Third column ≈ where the face points; last column = position (cm).
  const m = result.facialTransformationMatrixes?.[0]?.data;
  if (m && m.length >= 16) f.push(m[8] * 3, m[9] * 3, m[1] * 3, m[12] / 10, m[13] / 10, m[14] / 50);
  else f.push(0, 0, 0, 0, 0, 0);

  f.push(1);                                           // constant term
  return f.every(Number.isFinite) ? f : null;
}

// Ridge regression: finds weights so that features · weights ≈ target. The constant term is not shrunk.
export function fitRidge(X, y, lambda = RIDGE) {
  const d = X[0].length;
  const A = Array.from({ length: d }, () => new Float64Array(d + 1));
  for (let r = 0; r < X.length; r++) {
    const x = X[r];
    for (let i = 0; i < d; i++) {
      A[i][d] += x[i] * y[r];
      for (let j = 0; j < d; j++) A[i][j] += x[i] * x[j];
    }
  }
  for (let i = 0; i < d - 1; i++) A[i][i] += lambda;
  A[d - 1][d - 1] += 1e-9;
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < d; c++) {
    let p = c;
    for (let r = c + 1; r < d; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const piv = A[c][c];
    if (Math.abs(piv) < 1e-12) continue;
    for (let r = 0; r < d; r++) {
      if (r === c) continue;
      const k = A[r][c] / piv;
      if (k) for (let j = c; j <= d; j++) A[r][j] -= k * A[c][j];
    }
  }
  return A.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[d] / row[i]));
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

export async function createIrisEngine() {
  let landmarker = null, stream = null, video = null, box = null, dotEl = null;
  let running = false, listener = null, lastFeat = null, lastFeatAt = 0, lastTs = -1;
  const X = [], Yx = [], Yy = [];
  let wx = null, wy = null, dirty = false;
  let capture = null;        // while a calibration dot is held: every frame's measurements are collected here

  const refit = () => {
    dirty = false;
    if (X.length < MIN_SAMPLES) { wx = wy = null; return; }
    wx = fitRidge(X, Yx); wy = fitRidge(X, Yy);
  };

  const onFrame = () => {
    if (!running) return;
    if (video.readyState >= 2 && video.videoWidth) {
      const now = performance.now();
      const ts = Math.max(now, lastTs + 1); lastTs = ts;   // timestamps must increase
      let feat = null;
      try { feat = extractFeatures(landmarker.detectForVideo(video, ts), video.videoWidth, video.videoHeight); }
      catch (e) { console.warn('iris: detect failed', e); }
      if (feat) { lastFeat = feat; lastFeatAt = now; }
      if (feat && capture && now >= capture.from) capture.frames.push(feat);
      box.dataset.face = feat ? 'yes' : 'no';
      if (dirty) refit();
      const p = feat && wx ? { x: dot(feat, wx), y: dot(feat, wy) } : null;
      if (dotEl) {
        dotEl.hidden = !p;
        if (p) dotEl.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
      listener?.(p, now);
    }
    schedule();
  };
  const schedule = () => {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
    else requestAnimationFrame(onFrame);
  };

  return {
    name: 'iris',
    async start({ showDot = false } = {}) {
      // Camera first, so a refusal is reported before the model download.
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false,
      });
      try { landmarker = await loadLandmarker(); }
      catch (e) { stream.getTracks().forEach((t) => t.stop()); throw e; }

      box = document.createElement('div');
      box.className = 'iris-preview'; box.hidden = true;
      video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.srcObject = stream;
      box.append(video);
      document.body.append(box);
      if (showDot) {
        dotEl = document.createElement('div');
        dotEl.className = 'iris-dot'; dotEl.hidden = true;
        document.body.append(dotEl);
      }
      await video.play();
      running = true;
      schedule();
    },
    showPreview(on) { if (box) box.hidden = !on; },
    // "The visitor is looking at (x, y) right now": keep the current measurements with that answer.
    record(x, y) {
      if (!lastFeat || performance.now() - lastFeatAt > 200) return;   // no fresh look at the eyes
      X.push(lastFeat); Yx.push(x); Yy.push(y);
      dirty = true;
    },
    // Calibration dot at (x, y), looked at for `ms`: keep EVERY camera frame in that time (about 30 a
    // second) instead of a handful, then drop the frames where the eyes were clearly somewhere else
    // (a glance away, a half blink).
    async capture(x, y, ms) {
      capture = { from: performance.now() + 150, frames: [] };   // first 150 ms: eyes may still be settling
      await new Promise((r) => setTimeout(r, ms));
      const frames = capture.frames;
      capture = null;
      if (frames.length < 4) return 0;
      const EYE = [0, 1, 3, 4];                                   // iris position numbers of both eyes
      const med = EYE.map((i) => { const v = frames.map((f) => f[i]).sort((a, b) => a - b); return v[v.length >> 1]; });
      const dist = frames.map((f) => EYE.reduce((sum, i, k) => sum + Math.abs(f[i] - med[k]), 0));
      const typical = [...dist].sort((a, b) => a - b)[dist.length >> 1];
      let kept = 0;
      frames.forEach((f, i) => {
        if (dist[i] > 2.5 * typical + 0.05) return;
        X.push(f); Yx.push(x); Yy.push(y); kept++;
      });
      dirty = true;
      return kept;
    },
    setListener(fn) { listener = fn; },
    stop() {
      running = false; listener = null;
      stream?.getTracks().forEach((t) => t.stop());
      try { landmarker?.close(); } catch { /* already closed */ }
      box?.remove(); dotEl?.remove();
    },
  };
}
