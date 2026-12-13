// Copies the files the two gaze engines load at run time into public/mediapipe/ so the site can serve them:
//   face_mesh/   face model for WebGazer
//   tasks-wasm/  MediaPipe runtime for the iris engine (its model is public/models/face_landmarker.task)
// Runs automatically before `npm run dev` and `npm run build` (see package.json).
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const copies = [
  ['node_modules/webgazer/dist/mediapipe/face_mesh', 'public/mediapipe/face_mesh'],
  ['node_modules/@mediapipe/tasks-vision/wasm', 'public/mediapipe/tasks-wasm'],
];
for (const [src, dst] of copies) {
  const from = resolve(root, src), to = resolve(root, dst);
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(from)) {
    if (/\.(js|wasm|data|binarypb)$/.test(f)) cpSync(resolve(from, f), resolve(to, f));
  }
}
console.log('copied gaze engine files → public/mediapipe/');
