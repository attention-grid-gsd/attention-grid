// Iris-landmark gaze engine (MediaPipe Face Landmarker, runs in the browser).
//
// An alternative to WebGazer with the same job: turn the camera picture into a screen position.
// Per camera frame it measures
//   - where each iris sits inside its eye (along and across the eye-corner line),
//   - how open each eye is (lids drop when looking down),
//   - MediaPipe's own "eye look up/down/in/out" scores,
//   - the head's rotation and position,
// and a ridge regression, trained on the calibration dots and tuned by cross-validation
// (regress.js), maps those numbers to screen x / y.
// Everything runs locally; no picture leaves the computer.
//
// Engine interface (shared with the WebGazer engine in gaze.js):
//   start({ showDot }), showPreview(on), record(x, y), setListener(fn | null), stop()
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { createRegressor } from './regress.js';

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
// Eyelids drop when looking down, which MediaPipe partly reads as a blink. Only a clear blink is
// discarded; a lower limit throws away the frames for the bottom row of images.
const BLINK_LIMIT = 0.8;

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
  if (BLINK_SHAPES.every((n) => (shapes[n] ?? 0) > BLINK_LIMIT)) return null;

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

  // The eye is a ball, so the iris moves less per centimetre of screen towards the edges.
  // Squared terms let the fit bend to follow that instead of assuming a straight-line relation.
  const u = (f[0] + f[3]) / 2, v = (f[1] + f[4]) / 2;
  f.push(u * u * 0.5, v * v * 0.5, u * v * 0.5);

  f.push(1);                                           // constant term
  return f.every(Number.isFinite) ? f : null;
}

export async function createIrisEngine() {
  let landmarker = null, stream = null, video = null, box = null, dotEl = null;
  let running = false, listener = null, lastFeat = null, lastFeatAt = 0, lastTs = -1;
  const reg = createRegressor();
  let capture = null;        // while a calibration dot is held: every frame's measurements are collected here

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
      const p = feat ? reg.predict(feat) : null;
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
      reg.add(reg.group(x, y), lastFeat);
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
      const g = reg.group(x, y);
      let kept = 0;
      frames.forEach((f, i) => {
        if (dist[i] > 2.5 * typical + 0.05) return;
        reg.add(g, f); kept++;
      });
      return kept;
    },
    // Call when a round of calibration dots is complete: cross-validates and tunes the fit.
    finish() {
      const info = reg.tune();
      console.info('iris calibration', info);
      return info;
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
