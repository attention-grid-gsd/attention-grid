// Draws a composite from its recipe. No cut-out files exist: each fragment is the original tile image,
// clipped by the fragment's polygon. The recipe says which fragments, how big and in what order; this
// file decides the look, so every saved composite (old ones too) is drawn in the current style.
//
// Style: a Swiss-grid collage. Everything snaps to a 12-column grid; each fragment's outline is
// rebuilt from grid squares, so edges are blocky and cut, not traced. Photos are printed as a duotone
// (ink on paper). One accent colour is taken from the mood of the fragments themselves (their average
// hue), and the paper is a pale tint of it. Accent, ink and paper blocks, displaced squares, circles,
// hairlines and small numbers taken from the recipe make the collage. Same recipe → same picture.
import { seededRandom } from './most.js';

const imgCache = new Map();
export function loadImage(src) {
  if (!imgCache.has(src)) {
    imgCache.set(src, new Promise((res) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = src;
    }));
  }
  return imgCache.get(src);
}

const COLS = 12;          // grid columns (and rows) on the canvas
const SUB = 2;            // a fragment's outline is rebuilt from squares of 1/SUB grid cell
const INK = [22, 21, 20];

// ---------------------------------------------------------------- colour

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}
const css = ([r, g, b], a = 1) => `rgba(${r},${g},${b},${a})`;

// The mood of the composite: saturation-weighted average hue of its fragments (weighted by rank).
// Returns { accent, paper } as [r,g,b]. Grey or sepia inputs still get a colour, from their faint tint.
export function moodColours(samples) {
  let x = 0, y = 0, w = 0, sat = 0;
  for (const { rgb, weight } of samples) {
    const [h, s, l] = rgbToHsl(rgb);
    const ww = weight * (0.05 + s) * (1 - Math.abs(l - 0.5));
    x += Math.cos((h * Math.PI) / 180) * ww; y += Math.sin((h * Math.PI) / 180) * ww;
    w += ww; sat += s * weight;
  }
  const hue = w ? ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 : 18;
  const wsum = samples.reduce((a, s) => a + s.weight, 0) || 1;
  // Printed, slightly dusty colour (risograph-like), never neon: yellow-greens are the loudest, so less.
  const loud = hue > 50 && hue < 170 ? 0.75 : 1;
  const s = Math.min(0.6, Math.max(0.34, (sat / wsum) * 1.2 + 0.26)) * loud;
  const l = hue > 40 && hue < 190 ? 0.52 : 0.6;
  return { accent: hslToRgb(hue, s, l), paper: hslToRgb(hue, 0.12, 0.88), hue };
}

// Average colour of a fragment (inside its polygon), from a small offscreen render.
function fragmentColour(img, f) {
  const n = 24, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true });
  const [bx, by, bw, bh] = f.bbox, s = n / Math.max(bw, bh, 1e-3);
  g.save(); g.scale(s, s); g.translate(-bx, -by);
  g.beginPath();
  for (const r of f.poly) { for (let i = 0; i < r.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, r[i], r[i + 1]); g.closePath(); }
  g.clip(); g.drawImage(img, 0, 0, 1, 1); g.restore();
  try {
    const d = g.getImageData(0, 0, n, n).data;
    let r = 0, gg = 0, b = 0, k = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; k++; }
    return k ? [r / k, gg / k, b / k] : null;
  } catch { return null; } // tainted canvas: skip
}

// ---------------------------------------------------------------- geometry

function insidePoly(rings, x, y) {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

// Places one recipe item on the grid: the fragment's bbox, scaled, snapped to whole cells.
// Returns { gx, gy, gw, gh } in cells, plus the mapping from canvas to tile coordinates.
function place(it, f, cell, origin) {
  const [bx, by, bw, bh] = f.bbox;
  const w = bw * it.scale, h = bh * it.scale;
  const gw = Math.max(1, Math.min(8, Math.round(w / cell))), gh = Math.max(1, Math.min(8, Math.round(h / cell)));
  const clampG = (v, span) => Math.max(0, Math.min(COLS - span, v));
  const gx = clampG(Math.round((it.x - origin) / cell - gw / 2), gw);
  const gy = clampG(Math.round((it.y - origin) / cell - gh / 2), gh);
  return { gx, gy, gw, gh, bx, by, bw, bh };
}

// Where each recipe item lands on the grid, in recipe pixels: rect [x, y, w, h], plus the tile
// drawing (ox, oy, s) that fills it and crop [u, v, w, h], the part of the tile (0–1) the rect shows.
// Used by drawComposite and by the animations (atlasStage.js), so both agree.
export function gridPlacements(recipe, fragments) {
  const size = recipe.size || 1080;
  const margin = size * 0.07, cell = (size - 2 * margin) / COLS;
  const X = (gx) => margin + gx * cell;
  const items = [...recipe.items].sort((a, b) => a.z - b.z);
  const out = [];
  items.forEach((it, k) => {
    const f = fragments.get(it.fragment_id);
    if (!f) return;
    const p = place(it, f, cell, margin);
    const rw = p.gw * cell, rh = p.gh * cell;
    const s = Math.max(rw / p.bw, rh / p.bh);
    const ox = X(p.gx) + rw / 2 - (p.bx + p.bw / 2) * s, oy = X(p.gy) + rh / 2 - (p.by + p.bh / 2) * s;
    out.push({ k, item: it, f, image: f.image, p, rect: [X(p.gx), X(p.gy), rw, rh], ox, oy, s,
      crop: [(X(p.gx) - ox) / s, (X(p.gy) - oy) / s, rw / s, rh / s], front: k >= items.length - 3 });
  });
  return { size, margin, cell, X, items, placements: out };
}

// ---------------------------------------------------------------- drawing

// recipe: {size, items:[{fragment_id, x, y, scale, rotation, z}]}
// fragments: Map<fragment id, {image, bbox, poly}>; srcFor(imageId) → tile URL.
// Draws onto `canvas` (resized to the recipe size × pixelRatio). Returns the number of fragments drawn.
export async function drawComposite(canvas, recipe, fragments, srcFor, { pixelRatio = 1 } = {}) {
  const size = recipe.size || 1080;
  canvas.width = Math.round(size * pixelRatio);
  canvas.height = Math.round(size * pixelRatio);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  const items = [...recipe.items].sort((a, b) => a.z - b.z);       // back to front
  const rnd = seededRandom(items.map((i) => i.fragment_id).join('|'));
  const images = await Promise.all(items.map((it) => {
    const f = fragments.get(it.fragment_id);
    return f ? loadImage(srcFor(f.image)) : null;
  }));

  // Colours from the fragments themselves (front ones count more).
  const samples = [];
  items.forEach((it, k) => {
    const f = fragments.get(it.fragment_id);
    const rgb = f && images[k] ? fragmentColour(images[k], f) : null;
    if (rgb) samples.push({ rgb, weight: 1 + k / items.length });
  });
  const { accent, paper } = moodColours(samples);
  canvas.mood = { accent, paper };

  const { margin, cell, X, placements } = gridPlacements(recipe, fragments);
  const sub = cell / SUB;
  const imgOf = new Map(items.map((it, k) => [it, images[k]]));

  // 1. Photos: each fragment, its outline rebuilt from half-cell squares, drawn in place.
  g.fillStyle = '#fff';
  g.fillRect(0, 0, size, size);
  const placed = [];
  let drawn = 0;
  for (const { item, f, p, ox, oy, s, front } of placements) {   // front: the strongest, whole rectangles
    const img = imgOf.get(item);
    if (!img) continue;
    g.save();
    g.beginPath();
    let any = false;
    for (let j = 0; j < p.gh * SUB; j++) {
      for (let i = 0; i < p.gw * SUB; i++) {
        const cx = X(p.gx) + (i + 0.5) * sub, cy = X(p.gy) + (j + 0.5) * sub;
        if (front || insidePoly(f.poly, (cx - ox) / s, (cy - oy) / s)) { g.rect(X(p.gx) + i * sub, X(p.gy) + j * sub, sub + 0.5, sub + 0.5); any = true; }
      }
    }
    if (!any) { g.restore(); continue; }
    g.clip();
    g.drawImage(img, ox, oy, s, s);
    g.restore();
    placed.push(p);
    drawn++;
  }

  // 2. Duotone: luminance → ink…paper, with a little contrast and grain.
  try {
    const W = canvas.width, H = canvas.height;
    const im = g.getImageData(0, 0, W, H), d = im.data;
    const grain = seededRandom(`grain${items.length}`);
    for (let i = 0; i < d.length; i += 4) {
      let l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
      l = Math.min(1, Math.max(0, (l - 0.5) * 1.25 + 0.55 + (grain() - 0.5) * 0.07));
      for (let c = 0; c < 3; c++) d[i + c] = INK[c] + (paper[c] - INK[c]) * l;
    }
    g.putImageData(im, 0, 0);
    g.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  } catch { /* tainted: keep colour photos */ }

  if (!placed.length) return 0;
  // Cells covered by photos, to put the blocks where the collage is.
  const covered = [];
  for (const p of placed) for (let j = 0; j < p.gh; j++) for (let i = 0; i < p.gw; i++) covered.push([p.gx + i, p.gy + j]);
  const pick = () => covered[Math.floor(rnd() * covered.length)];
  const near = () => { const [a, b] = pick(); return [Math.max(0, Math.min(COLS - 1, a + Math.round((rnd() - 0.5) * 3))), Math.max(0, Math.min(COLS - 1, b + Math.round((rnd() - 0.5) * 3)))]; };

  // 3. Displaced squares: a cell of the collage copied one cell over (the cut-and-shift).
  const snap = document.createElement('canvas');
  snap.width = canvas.width; snap.height = canvas.height;
  snap.getContext('2d').drawImage(canvas, 0, 0);
  for (let n = 0; n < 5; n++) {
    const [a, b] = pick(), w = 1 + Math.floor(rnd() * 2), dx = rnd() < 0.5 ? -1 : 1;
    const sx = X(a) * pixelRatio, sy = X(b) * pixelRatio, sw = w * cell * pixelRatio, sh = cell * pixelRatio;
    g.drawImage(snap, sx, sy, sw, sh, X(a + dx * (rnd() < 0.5 ? 1 : 0)), X(b + (rnd() < 0.5 ? 1 : 0)), w * cell, cell);
  }

  // 4. Blocks: accent (some multiplied over the photo, some flat), paper, ink.
  const block = (fill, mode = 'source-over', alpha = 1) => {
    const [a, b] = near(), w = 1 + Math.floor(rnd() * 3), h = 1 + Math.floor(rnd() * 2.5);
    g.save(); g.globalCompositeOperation = mode; g.globalAlpha = alpha; g.fillStyle = fill;
    g.fillRect(X(a), X(b), Math.min(w, COLS - a) * cell, Math.min(h, COLS - b) * cell); g.restore();
    return [a, b];
  };
  for (let n = 0; n < 6; n++) block(css(accent), 'multiply', 0.95);
  for (let n = 0; n < 2; n++) block(css(accent));
  for (let n = 0; n < 3; n++) block(css(paper));
  for (let n = 0; n < 2; n++) block(css(INK));

  // 5. Marks: hairlines on grid lines, ticks, circles, numbers.
  g.save();
  g.strokeStyle = css(INK, 0.55); g.lineWidth = 1;
  for (let n = 0; n < 6; n++) {
    const [a, b] = pick(), len = (2 + Math.floor(rnd() * 5)) * cell;
    g.beginPath();
    if (rnd() < 0.5) { g.moveTo(X(a), X(b)); g.lineTo(Math.min(size - margin / 2, X(a) + len), X(b)); }
    else { g.moveTo(X(a), X(b)); g.lineTo(X(a), Math.min(size - margin / 2, X(b) + len)); }
    g.stroke();
  }
  g.strokeStyle = css(INK, 0.7);
  for (let n = 0; n < 6; n++) {
    const [a, b] = near(), x = X(a), y = X(b), t = cell * 0.12;
    g.beginPath(); g.moveTo(x - t, y); g.lineTo(x + t, y); g.moveTo(x, y - t); g.lineTo(x, y + t); g.stroke();
  }
  const circle = (fill, r, stroke) => {
    const [a, b] = near();
    g.beginPath(); g.arc(X(a) + cell / 2, X(b) + cell / 2, r, 0, Math.PI * 2);
    if (stroke) { g.strokeStyle = fill; g.lineWidth = 1.5; g.stroke(); } else { g.fillStyle = fill; g.fill(); }
  };
  circle(css(accent), cell * 0.9);
  circle(css(INK), cell * 0.16);
  circle(css(INK), cell * 0.1);
  circle(css(INK, 0.8), cell * 0.32, true);

  // Numbers from the recipe itself: fragment count, source images, grid coordinates.
  const nImg = new Set(items.map((it) => fragments.get(it.fragment_id)?.image).filter(Boolean)).size;
  const font = (px, w = 400) => `${w} ${px}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  g.fillStyle = css(INK, 0.85);
  g.font = font(Math.round(size * 0.011));
  const labels = [
    `${String(drawn).padStart(2, '0')} / ${String(nImg).padStart(2, '0')}`,
    ...placed.slice(-3).map((p) => `${p.gx}.${p.gy} — ${p.gw}×${p.gh}`),
    `${Math.round(moodColours(samples).hue)}°`,
  ];
  for (const t of labels) { const [a, b] = near(); g.fillText(t, X(a) + 4, X(b) + 12); }
  g.save();
  const [va, vb] = pick();
  g.translate(X(va) + cell - 6, X(vb) + 4); g.rotate(Math.PI / 2);
  g.fillText(`FRAGMENTS ${drawn} · IMAGES ${nImg}`, 0, 0);
  g.restore();
  g.font = font(Math.round(cell * 0.95), 700);
  const [na, nb] = near();
  g.fillStyle = css(INK);
  g.fillText(String(nImg), X(na) + cell * 0.12, X(nb) + cell * 0.88);
  g.font = font(Math.round(size * 0.01));
  g.fillStyle = css(INK, 0.6);
  g.fillText(`${String(items.length).padStart(3, '0')}`, margin, margin * 0.6);
  g.fillText(`${Math.round(moodColours(samples).hue)}° · ${COLS}×${COLS}`, size - margin - 90, margin * 0.6);
  g.restore();
  return drawn;
}
