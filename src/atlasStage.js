// The animated map: all 1,000 grid images on their CLIP map (public/cloud), reshuffled by what someone kept,
// then cut into their composite. Used for each visitor's results (a loop, with full screen and "save as
// GIF") and live on /all for the room (re-shuffles as sessions come in; full screen for projection).
//
// Everything is a sprite with a state {x, y, w, h, a, c, z, d} in world units (0–1 of a centred square):
//   thumb  an image from the CLIP atlas (or its full tile once it is drawn large)
//   piece  a tile image, cropped from the whole image (c = 0) to one fragment's grid rect (c = 1)
//   image  a whole image (the found most)
//   canvas the finished composite (drawn by composite.js)
// A pose is a set of sprite states; the stage moves between poses with eased, staggered transitions.
import { loadImage, drawComposite, gridPlacements } from './composite.js';
import { loadFragments, loadImageEmbeddings } from './embeddings.js';
import { dot } from './most.js';

const BASE_W = 0.03;                      // thumbnail size on the map (world units)
const PAD = 0.05;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const lerp = (a, b, t) => a + (b - a) * t;
const INK = '#161514';
// Dark: black ground and white type (the /room projection). The finished composite's paper is then left
// out, so the cut pieces stay on black.
let DARK = false;
export function setDark(on = true) { DARK = !!on; }
let COLOR = false;
export function setColor(on = true) { COLOR = !!on; }

// A stable pseudo-random number in [0, 1) for a string (so a reshuffle and its GIF are the same each time).
const hash01 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; };

let atlasP = null;
export function loadAtlas() {
  return (atlasP ||= (async () => {
    const layout = await fetch('/cloud/layout.json').then((r) => (r.ok ? r.json() : null));
    if (!layout) return null;
    const atlas = await loadImage('/cloud/' + layout.atlas.file);
    if (!atlas) return null;
    return { layout, atlas, items: layout.items, byId: new Map(layout.items.map((it) => [it.id, it])) };
  })().catch(() => null));
}

// ---------------------------------------------------------------- poses

const mapXY = (it) => [PAD + (1 - 2 * PAD) * it.x, PAD + (1 - 2 * PAD) * it.y];
const GAP = 0.94;   // a tile fills 94 % of its cell

// The t-SNE mosaic (figure 07): every image in its own cell of a square grid, as near as possible to
// its place on the CLIP map (cells from scripts/embeddings/cloud_grid.py). Without cells: the scatter.
export function mapPose(A, caption = '1,000 images, placed by what CLIP sees in them') {
  const sprites = new Map();
  const side = A.layout.grid?.side;
  const u = side ? (1 - 2 * PAD) / side : 0;
  for (const it of A.items) {
    if (side && it.gx != null) {
      const w = u * GAP;
      sprites.set('t:' + it.id, { kind: 'thumb', ref: it, x: PAD + (it.gx + 0.5) * u, y: PAD + (it.gy + 0.5) * u, w, h: w, a: 1, c: 0, z: 0, d: 0 });
    } else {
      const [x, y] = mapXY(it);
      sprites.set('t:' + it.id, { kind: 'thumb', ref: it, x, y, w: BASE_W, h: BASE_W, a: 1, c: 0, z: 0, d: 0 });
    }
  }
  return { sprites, bg: 0, caption };
}

// Packs square tiles (sizes in cells) onto a side × side grid, in order, each at the free place nearest
// the centre: square rings, so the result is a grid, not a circle. Within a ring the places are taken in
// a scattered (seeded random) order, not around the clock, so it reads as a shuffle, not a rotation.
// → [{gx, gy}] (top-left cells).
export function packGrid(sizes, side, seed = '') {
  const free = new Uint8Array(side * side).fill(1);
  const c = (side - 1) / 2;
  const cells = [];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) cells.push([x, y]);
  const ring = ([x, y], s) => Math.max(Math.abs(x + (s - 1) / 2 - c), Math.abs(y + (s - 1) / 2 - c));
  const ang = ([x, y], s) => hash01(`${seed}:${s}:${x}:${y}`);
  const orderFor = new Map();
  const order = (s) => orderFor.get(s) || orderFor.set(s, cells.filter(([x, y]) => x + s <= side && y + s <= side)
    .map((p) => ({ p, r: ring(p, s), a: ang(p, s) })).sort((A, B) => A.r - B.r || A.a - B.a).map((o) => o.p)).get(s);
  const fits = (x, y, s) => { for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) if (!free[(y + j) * side + x + i]) return false; return true; };
  const start = new Map();   // per size: where to resume searching (earlier places stay full)
  return sizes.map((s) => {
    const list = order(s);
    for (let k = start.get(s) || 0; k < list.length; k++) {
      const [x, y] = list[k];
      if (!fits(x, y, s)) continue;
      for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) free[(y + j) * side + x + i] = 0;
      start.set(s, k + 1);
      return { gx: x, gy: y };
    }
    return null;
  });
}

// Reshuffle around what was kept, as a grid. Every image is re-placed on square rings from the centre:
// the kept images first (larger tiles, longest looked at in the very middle), then the images most like
// any one of them, out to the edge, which holds what is least like anything kept. (At most 40 anchors:
// for the room, the 40 images it looked at longest.) With nothing kept, the order follows `vec`.
// kept: Map<id, weight>; letGo: Set<id>; shown: Set<id> (optional).
export function shufflePose(A, { vec, vectors, kept = new Map(), letGo = new Set(), shown = null, caption }) {
  const maxW = Math.max(1, ...kept.values());
  const anchors = [...kept].sort((a, b) => b[1] - a[1]).slice(0, 40)
    .map(([id, w]) => ({ id, w, v: vectors?.get(id) })).filter((a) => a.v);
  const anchorScore = new Map(anchors.map((a) => [a.id, 2 + a.w / maxW]));   // kept: always first, by dwell
  const sims = A.items.map((it) => {
    const v = vectors?.get(it.id);
    if (!v) return { it, s: -1 };
    if (anchorScore.has(it.id)) return { it, s: anchorScore.get(it.id) };
    if (anchors.length) { let m = -1; for (const a of anchors) m = Math.max(m, dot(v, a.v)); return { it, s: m }; }
    return { it, s: vec ? dot(v, vec) : 0 };
  });
  const order = [...sims].sort((a, b) => b.s - a.s || (a.it.id < b.it.id ? -1 : 1));
  // Tile sizes in cells: anchors 2–4 by dwell (the very longest 4), everything else 1.
  const size = (id) => {
    if (!anchorScore.has(id)) return 1;
    const f = Math.sqrt(kept.get(id) / maxW);
    return f > 0.75 ? 4 : f > 0.45 ? 3 : 2;
  };
  const sizes = order.map(({ it }) => size(it.id));
  const area = sizes.reduce((a, s) => a + s * s, 0);
  let side = Math.ceil(Math.sqrt(area * 1.04));
  const seed = anchors[0]?.id || '';
  let cellsAt = packGrid(sizes, side, seed);
  while (cellsAt.some((c) => !c)) { side++; cellsAt = packGrid(sizes, side, seed); }
  const u = (1 - 2 * PAD) / side;
  const sprites = new Map();
  order.forEach(({ it }, i) => {
    const sz = sizes[i], { gx, gy } = cellsAt[i];
    let a = 0.85, z = 1;
    if (anchorScore.has(it.id)) { a = 1; z = 10 + kept.get(it.id) / maxW; }
    else if (kept.has(it.id)) { a = 1; z = 5; }
    else if (letGo.has(it.id)) { a = 0.28; z = 0; }
    else if (shown && !shown.has(it.id)) { a = 0.55; }
    const w = (sz - (1 - GAP)) * u;
    // start times scattered too (the kept ones first), so the images don't sweep round in order
    const d = anchorScore.has(it.id) ? 0.1 * hash01(it.id) : 0.05 + 0.4 * hash01(seed + it.id);
    sprites.set('t:' + it.id, { kind: 'thumb', ref: it, x: PAD + (gx + sz / 2) * u, y: PAD + (gy + sz / 2) * u, w, h: w, a, c: 0, z, d });
  });
  return { sprites, bg: 0, caption };
}

export function withMost(pose, mostImg, caption) {
  const sprites = new Map(pose.sprites);
  if (mostImg) sprites.set('most', { kind: 'image', ref: mostImg, x: 0.89, y: 0.89, w: 0.18, h: 0.18, a: 1, c: 0, z: 50, d: 0 });
  return { ...pose, sprites, caption: caption ?? pose.caption };
}

// Everything needed to cut a composite: placements, loaded tile images, the finished picture.
export async function prepareCollage(recipe, srcFor, { pixelRatio = 1 } = {}) {
  if (!recipe?.items?.length) return null;
  const fr = await loadFragments(recipe.fragments_version);
  if (!fr) return null;
  const grid = gridPlacements(recipe, fr.items);
  const imgs = new Map();
  await Promise.all([...new Set(grid.placements.map((p) => p.image))].map(async (id) => imgs.set(id, await loadImage(srcFor(id)))));
  const canvas = document.createElement('canvas');
  await drawComposite(canvas, recipe, fr.items, srcFor, { pixelRatio });
  const key = recipe.items.map((i) => i.fragment_id).join('|').slice(0, 64) + recipe.items.length;
  return { recipe, grid, imgs, canvas, key, paper: canvas.mood?.paper || [235, 232, 226] };
}

// Pieces sitting exactly on their images' thumbnails in `from` (uncropped): the start of the cut.
export function preCollagePose(from, col) {
  const sprites = new Map(from.sprites);
  sprites.delete('most');
  for (const p of col.grid.placements) {
    const t = from.sprites.get('t:' + p.image);
    const img = col.imgs.get(p.image);
    if (!img) continue;
    sprites.set(`p:${col.key}:${p.k}`, { kind: 'piece', ref: { img, crop: p.crop }, x: t?.x ?? 0.5, y: t?.y ?? 0.5, w: t?.w ?? BASE_W, h: t?.h ?? BASE_W, a: t ? 1 : 0, c: 0, z: 100 + p.k, d: 0 });
  }
  return { sprites, bg: 0, paper: col.paper, caption: from.caption };
}

// Pieces enlarged, cropped and arranged on the composite's grid; the map fades away.
export function collagePose(pre, col, caption = 'cut into fragments and arranged') {
  const sprites = new Map();
  const S = col.grid.size;
  for (const [k, s] of pre.sprites) {
    if (s.kind === 'thumb') sprites.set(k, { ...s, a: 0, w: s.w * 0.6, h: s.h * 0.6, d: Math.random() * 0.3 });
  }
  const n = col.grid.placements.length;
  for (const p of col.grid.placements) {
    const key = `p:${col.key}:${p.k}`;
    if (!pre.sprites.has(key)) continue;
    const [x, y, w, h] = p.rect;
    sprites.set(key, { ...pre.sprites.get(key), x: (x + w / 2) / S, y: (y + h / 2) / S, w: w / S, h: h / S, a: 1, c: 1, d: 0.4 * (1 - p.k / n) });
  }
  return { sprites, bg: 1, paper: col.paper, caption };
}

// From one finished collage to the start of the next: the old pieces stay, the new ones appear small
// on top of old pieces (seeded), ready to fly to their places with collagePose(mid, col).
export function swapCollagePose(prev, col, seed = 0) {
  const sprites = new Map();
  const old = [];
  for (const [k, s] of prev.sprites) {
    if (s.kind === 'canvas') continue;
    sprites.set(k, { ...s, d: 0 });
    if (s.kind === 'piece' && s.a > 0.5) old.push(s);
  }
  let r = (seed * 9301 + 49297) % 233280;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  for (const p of col.grid.placements) {
    const img = col.imgs.get(p.image);
    const key = `p:${col.key}:${p.k}`;
    if (!img || sprites.has(key)) continue;
    const o = old.length ? old[Math.floor(rnd() * old.length)] : { x: 0.5, y: 0.5 };
    sprites.set(key, { kind: 'piece', ref: { img, crop: p.crop }, x: o.x + (rnd() - 0.5) * 0.1, y: o.y + (rnd() - 0.5) * 0.1, w: 0.02, h: 0.02, a: 1, c: 1, z: 200 + p.k, d: 0 });
  }
  return { sprites, bg: 1, paper: prev.paper, caption: prev.caption };
}

export function finishedPose(collage, col, caption) {
  const sprites = new Map(collage.sprites);
  sprites.set('composite:' + col.key, { kind: 'canvas', ref: col.canvas, x: 0.5, y: 0.5, w: 1, h: 1, a: 1, c: 0, z: 1000, d: 0 });
  return { ...collage, sprites, caption: caption ?? collage.caption };
}

// ---------------------------------------------------------------- the stage

function blend(A, B, t) {
  const out = [];
  const keys = new Set([...A.sprites.keys(), ...B.sprites.keys()]);
  for (const k of keys) {
    const a = A.sprites.get(k), b = B.sprites.get(k);
    const from = a || { ...b, a: 0 }, to = b || { ...a, a: 0 };
    const d = to.d || 0;
    const u = ease(Math.min(1, Math.max(0, (t - d) / (1 - d || 1))));
    out.push({
      key: k, kind: to.kind, ref: to.ref, z: u < 0.5 ? from.z : to.z,
      x: lerp(from.x, to.x, u), y: lerp(from.y, to.y, u), w: lerp(from.w, to.w, u), h: lerp(from.h, to.h, u),
      a: lerp(from.a, to.a, u), c: lerp(from.c, to.c, u),
    });
  }
  return { list: out, bg: lerp(A.bg || 0, B.bg || 0, ease(t)), paper: B.paper || A.paper, caption: t < 0.5 ? A.caption : B.caption, capA: Math.abs(1 - 2 * t) };
}
const still = (P) => blend(P, P, 1);

const hires = new Map();   // id → Image, for thumbnails drawn large
function hiresFor(it, srcFor) {
  if (!srcFor) return null;
  if (!hires.has(it.id)) { hires.set(it.id, null); loadImage(srcFor(it.id)).then((i) => hires.set(it.id, i)); }
  return hires.get(it.id);
}

export class Stage {
  constructor(canvas, A, { title = '', srcFor = null } = {}) {
    this.canvas = canvas; this.A = A; this.title = title; this.srcFor = srcFor;
    this.seq = null; this.t0 = performance.now(); this.loop = false; this.running = false;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
  }

  resize(w, h) {
    const dpr = w ? 1 : devicePixelRatio || 1;
    const r = w ? { width: w, height: h } : this.canvas.getBoundingClientRect();
    this.W = r.width; this.H = r.height; this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(this.W * dpr)); this.canvas.height = Math.max(1, Math.round(this.H * dpr));
  }

  // seq: [{pose, dur, hold}] (the first dur is ignored). loop: after the last hold, start again at
  // seq[loopFrom] (its pose must equal the last pose, so the wrap is seamless).
  play(seq, { loop = false, loopFrom = 0 } = {}) {
    this.seq = seq; this.loop = loop; this.loopFrom = loopFrom; this.t0 = performance.now();
    if (!this.running) { this.running = true; requestAnimationFrame(() => this.tick()); }
  }

  duration() {
    return this.seq.reduce((s, x, i) => s + (i ? x.dur : 0) + (Number.isFinite(x.hold) ? x.hold : 0), 0);
  }

  // Time within the sequence, folded back into the loop.
  wrap(t) {
    const seq = this.seq;
    if (this.loop) {
      const T = this.duration();
      let tk = 0;                               // when seq[loopFrom]'s hold begins
      for (let i = 0; i < this.loopFrom; i++) tk += (i ? seq[i].dur : 0) + seq[i].hold;
      if (this.loopFrom) tk += seq[this.loopFrom].dur;
      if (t > T) t = tk + ((t - tk) % Math.max(1e-3, T - tk));
    }
    return t;
  }

  // Index of the sequence entry being shown now (moving into it or holding it).
  indexNow() {
    if (!this.seq) return -1;
    const t = this.wrap((performance.now() - this.t0) / 1000);
    let acc = 0;
    for (let i = 0; i < this.seq.length; i++) {
      acc += (i ? this.seq[i].dur : 0) + this.seq[i].hold;
      if (t < acc) return i;
    }
    return this.seq.length - 1;
  }

  frameAt(t) {
    const seq = this.seq;
    t = this.wrap(t);
    let acc = 0;
    for (let i = 0; i < seq.length; i++) {
      if (i) {
        if (t < acc + seq[i].dur) return blend(seq[i - 1].pose, seq[i].pose, (t - acc) / seq[i].dur);
        acc += seq[i].dur;
      }
      if (t < acc + seq[i].hold) return still(seq[i].pose);
      acc += seq[i].hold;
    }
    return still(seq[seq.length - 1].pose);
  }

  // The current picture as a pose, to move on from it smoothly (live updates).
  snapshot() {
    const f = this.frameAt((performance.now() - this.t0) / 1000);
    const sprites = new Map();
    for (const s of f.list) sprites.set(s.key, { ...s, d: 0 });
    return { sprites, bg: f.bg, paper: f.paper, caption: f.caption };
  }

  tick() {
    if (!this.running) return;
    // (not while hidden: /room keeps its stages in a display:none layer between uses)
    if (this.seq && this.canvas.isConnected && this.canvas.getClientRects().length) this.draw(this.frameAt((performance.now() - this.t0) / 1000));
    requestAnimationFrame(() => this.tick());
  }

  stop() { this.running = false; this.ro.disconnect(); }

  draw(f, g = this.canvas.getContext('2d'), W = this.W, H = this.H, dpr = this.dpr) {
    const { atlas, layout } = this.A;
    const per = layout.atlas.per_row, th = layout.atlas.thumb;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = DARK ? '#000' : '#fff'; g.fillRect(0, 0, W, H);
    if (!DARK && f.bg > 0 && f.paper) { g.globalAlpha = f.bg; g.fillStyle = `rgb(${f.paper.join(',')})`; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
    const S = Math.min(W, H) * 0.92, ox = (W - S) / 2, oy = (H - S) / 2;
    const list = f.list.filter((s) => s.a > 0.01).sort((a, b) => a.z - b.z);
    for (const s of list) {
      const w = s.w * S, h = s.h * S, x = ox + s.x * S - w / 2, y = oy + s.y * S - h / 2;
      g.globalAlpha = Math.min(1, s.a);
      if (s.kind === 'thumb') {
        const big = w > 70 && hiresFor(s.ref, this.srcFor);
        if (big) g.drawImage(big, x, y, w, h);
        else g.drawImage(atlas, (s.ref.a % per) * th, Math.floor(s.ref.a / per) * th, th, th, x, y, w, h);
      } else if (s.kind === 'piece') {
        const { img, crop } = s.ref, iw = img.naturalWidth, ih = img.naturalHeight;
        // source rect: the whole tile (c = 0) → the fragment's crop (c = 1)
        const u = lerp(0, crop[0], s.c), v = lerp(0, crop[1], s.c), cw = lerp(1, crop[2], s.c), ch = lerp(1, crop[3], s.c);
        g.save();
        if (!COLOR) try { g.filter = `grayscale(${Math.round(s.c * 100)}%) contrast(${1 + 0.2 * s.c})`; } catch { /* unsupported */ }
        // keep the crop inside the image; what falls outside stays paper
        const su = Math.max(0, u), sv = Math.max(0, v), eu = Math.min(1, u + cw), ev = Math.min(1, v + ch);
        if (eu > su && ev > sv) g.drawImage(img, su * iw, sv * ih, (eu - su) * iw, (ev - sv) * ih, x + ((su - u) / cw) * w, y + ((sv - v) / ch) * h, ((eu - su) / cw) * w, ((ev - sv) / ch) * h);
        g.restore();
      } else if (s.kind === 'image') {
        const img = s.ref, k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        const sw = w / k, sh = h / k;
        g.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
        g.globalAlpha = Math.min(1, s.a); g.strokeStyle = DARK ? '#fff' : INK; g.lineWidth = 1.5; g.strokeRect(x, y, w, h);
      } else if (s.kind === 'canvas') {
        // the finished collage (colour blocks, duotone, marks): drawn on black too, as a paper square
        g.drawImage(s.ref, ox, oy, S, S);
      }
    }
    // caption, bottom left; title top left
    g.globalAlpha = 1;
    const fs = Math.max(11, Math.round(S * 0.018));
    g.font = `${fs}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    g.fillStyle = DARK ? '#fff' : INK;
    if (this.title) g.fillText(this.title.toUpperCase(), ox, oy - fs * 0.6 > fs ? oy - fs * 0.6 : fs * 1.4);
    if (f.caption) { g.globalAlpha = 0.25 + 0.75 * (f.capA ?? 1); g.fillText(f.caption, ox, Math.min(H - fs * 0.6, oy + S + fs * 1.4)); }
    g.globalAlpha = 1;
  }

  // Renders the loop offscreen and encodes a GIF (gifenc). Returns a Blob.
  async gif({ size = 360, fps = 8, onProgress } = {}) {
    const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d', { willReadFrequently: true });
    const enc = GIFEncoder();
    const total = this.duration(), n = Math.ceil(total * fps);
    for (let i = 0; i < n; i++) {
      this.draw(this.frameAt(i / fps), g, size, size, 1);
      const { data } = g.getImageData(0, 0, size, size);
      const palette = quantize(data, 96);
      enc.writeFrame(applyPalette(data, palette), size, size, { palette, delay: Math.round(1000 / fps) });
      if (i % 6 === 0) { onProgress?.(i / n); await new Promise((r) => setTimeout(r)); }
    }
    enc.finish();
    return new Blob([enc.bytes()], { type: 'image/gif' });
  }
}

// Full-size tiles for the given images, so a still drawn now shows them sharp (not from the 64 px atlas).
export async function preloadHires(ids, srcFor) {
  await Promise.all([...ids].map(async (id) => {
    if (!hires.get(id)) hires.set(id, await loadImage(srcFor(id)));
  }));
}

// One pose as a still picture: a canvas `size` px square (white, no captions).
export function drawStill(A, pose, { size = 720, srcFor = null } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const st = Object.create(Stage.prototype);
  Object.assign(st, { A, title: '', srcFor });
  st.draw({ ...still(pose), caption: '' }, c.getContext('2d'), size, size, 1);
  return c;
}

// A still as a <figure> with a caption and a download link.
export function stillFigure(canvas, caption, filename) {
  const f = document.createElement('figure');
  f.className = 'still';
  const img = new Image();
  img.src = canvas.toDataURL('image/png');
  img.alt = caption;
  f.append(img);
  const cap = document.createElement('figcaption');
  cap.innerHTML = `${caption}${filename ? ` · <a href="${img.src}" download="${filename}">download</a>` : ''}`;
  f.append(cap);
  return f;
}

// A figure with the canvas, a caption line and the buttons (full screen, optional GIF).
export function stageFrame(el, { gif = false, label = '' } = {}) {
  el.classList.add('stage');
  el.innerHTML = `<div class="stage-box"><canvas></canvas><button type="button" class="stage-exit">Exit full screen</button></div>
    <p class="stage-tools small">${label ? `<span>${label}</span> · ` : ''}<button type="button" class="link" data-fs>full screen</button>${gif ? ' · <button type="button" class="link" data-gif>save as GIF</button>' : ''}</p>`;
  const box = el.querySelector('.stage-box');
  el.querySelector('[data-fs]').onclick = () => (box.requestFullscreen?.() || box.webkitRequestFullscreen?.());
  el.querySelector('.stage-exit').onclick = () => document.exitFullscreen?.();
  return { canvas: el.querySelector('canvas'), gifButton: el.querySelector('[data-gif]') };
}

// ---------------------------------------------------------------- one visitor

// Loops: map → reshuffled by what they kept → their most → cut into their composite → back.
// kept: [{id, w}], letGo: ids, shown: ids, most: {most_image_id, most_composite}. Never throws.
export async function personalStage(el, { kept, letGo, shown, most, srcFor, title = 'Your map', stillsEl = null }) {
  try {
    const [A, emb] = await Promise.all([loadAtlas(), loadImageEmbeddings()]);
    if (!A || !emb || !most) return null;
    const vec = emb.vectors.get(most.most_image_id);
    const mostImg = await loadImage(srcFor(most.most_image_id));
    const col = await prepareCollage(most.most_composite, srcFor);
    const { canvas, gifButton } = stageFrame(el, { gif: true });
    el.hidden = false;
    const stage = new Stage(canvas, A, { title, srcFor });
    const map = mapPose(A);
    const sh = shufflePose(A, { vec, vectors: emb.vectors, kept: new Map(kept.map((k) => [k.id, k.w])), letGo: new Set(letGo), shown: new Set(shown), caption: 'reshuffled: what you kept in the centre, then what is most like it' });
    const seq = [{ pose: map, hold: 1.2 }, { pose: sh, dur: 3, hold: 0.8 }, { pose: withMost(sh, mostImg, 'your most: the image most like what you kept'), dur: 0.8, hold: 1.6 }];
    if (col) {
      const pre = preCollagePose(sh, col);
      const co = collagePose(pre, col, 'enlarged, cropped and arranged');
      seq.push({ pose: pre, dur: 0.6, hold: 0 }, { pose: co, dur: 3, hold: 0.3 }, { pose: finishedPose(co, col, 'your composite'), dur: 1, hold: 3 });
    }
    seq.push({ pose: map, dur: 1.6, hold: 0 });
    stage.play(seq, { loop: true });
    // At the end of the results: your map and your collage as still images.
    if (stillsEl) {
      await preloadHires(kept.slice(0, 40).map((k) => k.id), srcFor);
      stillsEl.innerHTML = '<h2>Your map and your collage</h2><p class="muted">Where everything ended up: what you kept in the centre, ringed by the images most like it; and the collage cut from what you kept.</p>';
      const row = document.createElement('div');
      row.className = 'stills';
      row.append(stillFigure(drawStill(A, sh, { size: 1080, srcFor }), 'your map', 'my-map.png'));
      if (col) row.append(stillFigure(col.canvas, 'your collage', 'my-collage.png'));
      stillsEl.append(row);
      stillsEl.hidden = false;
    }
    if (gifButton) {
      gifButton.onclick = async () => {
        const label = gifButton.textContent;
        gifButton.disabled = true;
        const blob = await stage.gif({ onProgress: (p) => { gifButton.textContent = `making GIF… ${Math.round(p * 100)} %`; } });
        gifButton.textContent = label; gifButton.disabled = false;
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'my-map.gif'; a.click();
      };
    }
    return stage;
  } catch (e) {
    console.warn('map animation failed', e);
    return null;
  }
}
