// /cloud — every grid image on a CLIP map (public/cloud/layout.json + atlas.webp, from scripts/embeddings/cloud.py).
// Optional overlay: the room's attention (v_most_exposures), sizing each image by its total dwell and scoring
// each cluster by its attention index. ?test=1 includes test sessions.
import './style.css';
import { collect, selected } from './composer.js';
import { supabase } from './supabase.js';
import { isTestRun } from './config.js';
import { loadManifest, tileUrl, byId } from './images.js';
import { SUB_LABELS, SUB_ORDER } from './results.js';
import { esc, credit, fetchAll } from './mostView.js';
import { isDemo, markDemoPage, internal } from './demo.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#cloud');
const g = canvas.getContext('2d');
const tip = $('#cloud-tip');
const includeTest = isTestRun();

let layout, atlas, images = {}, items = [];
let view = { x: 0, y: 0, k: 1 };          // world (0–1) → screen: sx = (x * W) * k + view.x
let W = 0, H = 0, dpr = 1;
let hidden = new Set();                   // subcategories switched off
let showLabels = !matchMedia('(max-width: 700px)').matches, byAttention = false;
$('#show-labels').checked = showLabels;
let attention = null;                     // Map<id, {dwell, shown, attended}>
let maxDwell = 1, hover = null;

const base = () => Math.max(10, Math.min(W, H) / 26);   // thumbnail size at zoom 1 (px)

function resize() {
  dpr = devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  W = r.width; H = r.height;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  draw();
}

function resetView() {
  const pad = base();
  const s = Math.min(W, H) - 2 * pad;
  view = { k: 1, x: (W - s) / 2, y: (H - s) / 2, s };
  draw();
}

function toScreen(it) { return [view.x + it.x * view.s * view.k, view.y + it.y * view.s * view.k]; }

function sizeOf(it) {
  let s = base() * Math.sqrt(view.k);
  if (byAttention && attention) {
    const a = attention.get(it.id);
    s *= a?.dwell ? 0.55 + 1.9 * Math.sqrt(a.dwell / maxDwell) : 0.4;
  }
  return s;
}

function draw() {
  if (!layout || !atlas) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  const { thumb, per_row: per } = layout.atlas;
  // small first so attention-heavy images end on top
  const order = byAttention && attention ? [...items].sort((a, b) => (attention.get(a.id)?.dwell || 0) - (attention.get(b.id)?.dwell || 0)) : items;
  for (const it of order) {
    const [sx, sy] = toScreen(it);
    const s = sizeOf(it);
    if (sx < -s || sy < -s || sx > W + s || sy > H + s) continue;
    const off = hidden.has(it.sub);
    g.globalAlpha = off ? 0.08 : (byAttention && attention && !attention.get(it.id)?.dwell ? 0.35 : 1);
    g.drawImage(atlas, (it.a % per) * thumb, Math.floor(it.a / per) * thumb, thumb, thumb, sx - s / 2, sy - s / 2, s, s);
  }
  g.globalAlpha = 1;
  for (const it of items) {
    if (!selected(it.id) || hidden.has(it.sub)) continue;
    const [x,y] = toScreen(it), w = sizeOf(it);
    g.strokeStyle = '#214bff'; g.lineWidth = 2;
    g.strokeRect(x-w/2-2,y-w/2-2,w+4,w+4);
  }
  if (hover) {
    const [sx, sy] = toScreen(hover); const s = sizeOf(hover);
    g.strokeStyle = '#111'; g.lineWidth = 2; g.strokeRect(sx - s / 2 - 1, sy - s / 2 - 1, s + 2, s + 2);
  }
  if (showLabels) {
    g.font = '600 11px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const c of layout.clusters) {
      const [sx, sy] = toScreen({ x: c.cx, y: c.cy });
      const label = c.label.toUpperCase();
      const w = g.measureText(label).width + 10;
      g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(sx - w / 2, sy - 9, w, 18);
      g.fillStyle = '#111'; g.fillText(label, sx, sy);
    }
  }
}

function pick(px, py) {
  let best = null, bestD = Infinity;
  for (const it of items) {
    if (hidden.has(it.sub)) continue;
    const [sx, sy] = toScreen(it); const s = sizeOf(it) / 2;
    if (Math.abs(px - sx) <= s && Math.abs(py - sy) <= s) {
      const d = Math.hypot(px - sx, py - sy) - s;   // prefer the biggest / nearest
      if (d < bestD) { bestD = d; best = it; }
    }
  }
  return best;
}

function showTip(it, px, py) {
  hover = it;
  if (!it) { tip.hidden = true; draw(); return; }
  const img = images[it.id];
  const a = attention?.get(it.id);
  const c = layout.clusters[it.c];
  tip.innerHTML = `<img src="${esc(tileUrl(img))}" alt="">
    <p><b>${esc(SUB_LABELS[it.sub] || it.sub)}</b> · cluster: ${esc(c.label)}</p>
    <p>${esc(credit(img))}</p>
    ${a ? `<p class="muted">shown ${a.shown}× · looked at ${(a.dwell / 1000).toFixed(1)} s in total</p>` : ''}`;
  tip.hidden = false;
  const r = canvas.getBoundingClientRect();
  const left = Math.min(px + 16, r.width - 250), top = Math.min(py + 16, r.height - 320);
  tip.style.left = `${Math.max(4, left)}px`; tip.style.top = `${Math.max(4, top)}px`;
  draw();
}

// ---- pan & zoom (mouse, touch, pen)
const pointers = new Map();
let pinch = null, moved = false;
let start;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  start = [e.offsetX, e.offsetY];
  pointers.set(e.pointerId, start);
  moved = pointers.size > 1;
});
canvas.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) { if (e.pointerType === 'mouse') showTip(pick(e.offsetX, e.offsetY), e.offsetX, e.offsetY); return; }
  pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
  if (pointers.size === 2) {
    const [p1, p2] = [...pointers.values()];
    const d = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]), cx = (p1[0] + p2[0]) / 2, cy = (p1[1] + p2[1]) / 2;
    if (pinch) zoomAt(cx, cy, d / pinch);
    pinch = d; moved = true; return;
  }
  const dx = e.offsetX - prev[0], dy = e.offsetY - prev[1];
  if (Math.hypot(e.offsetX-start[0], e.offsetY-start[1]) > 4) moved = true;
  view.x += dx; view.y += dy; tip.hidden = true; draw();
});
const up = (e) => {
  pointers.delete(e.pointerId); pinch = null;
  if (!moved && e.button === 0 && e.type === 'pointerup') {
    const it = pick(e.offsetX, e.offsetY);
    if (it) collect(images[it.id], draw);
    showTip(it, e.offsetX, e.offsetY);
  }
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
canvas.addEventListener('pointerleave', () => { if (!pointers.size) showTip(null); });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });

function zoomAt(px, py, f) {
  const k = Math.max(0.5, Math.min(14, view.k * f));
  f = k / view.k;
  view.x = px - (px - view.x) * f; view.y = py - (py - view.y) * f; view.k = k;
  draw();
}

// ---- attention overlay
async function loadAttention() {
  if (!supabase && !isDemo()) return 'The attention overlay needs the database.';
  try {
    const rows = await fetchAll(supabase, 'v_most_exposures', { includeTest, select: 'image_id,total_dwell_ms,attended,session_key,started_at', order: [['started_at', true], ['session_key', true], ['image_id', true]] });
    if (!rows.length) return 'No sessions yet.';
    attention = new Map();
    for (const r of rows) {
      const a = attention.get(r.image_id) || { dwell: 0, shown: 0, attended: 0 };
      a.dwell += Number(r.total_dwell_ms) || 0; a.shown++; if (r.attended) a.attended++;
      attention.set(r.image_id, a);
    }
    maxDwell = Math.max(1, ...[...attention.values()].map((a) => a.dwell));
    const n = new Set(rows.map((r) => r.session_key)).size;
    const nSim = new Set(rows.filter((r) => r.simulated).map((r) => r.session_key)).size;
    return `${n} session${n === 1 ? '' : 's'}${nSim && internal ? ` (${nSim} simulated)` : ''}${includeTest ? ' (incl. tests)' : ''}`;
  } catch (e) {
    console.warn(e);
    return 'The attention overlay isn\'t available yet (database migration not run?).';
  }
}

function clusterBars() {
  const el = $('#cluster-bars');
  if (!attention) { el.innerHTML = '<p class="muted small">Appears once sessions are recorded.</p>'; return; }
  const per = layout.clusters.map((c) => ({ c, dwell: 0, shown: 0 }));
  for (const it of items) {
    const a = attention.get(it.id);
    if (a) { per[it.c].dwell += a.dwell; per[it.c].shown += a.shown; }
  }
  const D = per.reduce((s, p) => s + p.dwell, 0) || 1, N = per.reduce((s, p) => s + p.shown, 0) || 1;
  const rows = per.filter((p) => p.shown).map((p) => ({ ...p, idx: (p.dwell / D) / (p.shown / N) })).sort((a, b) => b.idx - a.idx);
  const max = Math.max(1, ...rows.map((r) => r.idx));
  const mix = (c) => SUB_ORDER.filter((s) => c.mix[s]).map((s) => `${SUB_LABELS[s]} ${Math.round(c.mix[s] * 100)}%`).join(' · ');
  el.innerHTML = `<div class="bars cluster">${rows.map((r) => `<div class="bar-row" title="${esc(mix(r.c))}">
      <span class="bar-label">${esc(r.c.label)}<br><span class="muted">${esc(mix(r.c))}</span></span>
      <span class="bar-track"><span class="bar-fill" style="width:${(r.idx / max) * 100}%"></span><span class="tick" style="left:${(1 / max) * 100}%"></span></span>
      <span class="bar-value">${r.idx.toFixed(2)}</span></div>`).join('')}</div>
    <p class="legend"><span class="key-tick"></span> 1.0 = fair share</p>`;
}

async function main() {
  const [lay, manifest] = await Promise.all([fetch('/cloud/layout.json').then((r) => r.json()), loadManifest()]);
  layout = lay;
  images = byId(manifest);
  items = layout.items.filter((it) => images[it.id]).map((it) => ({ ...it, sub: images[it.id].subcategory }));
  atlas = new Image();
  atlas.src = '/cloud/' + layout.atlas.file;
  await atlas.decode();

  const cats = $('#cats');
  for (const s of SUB_ORDER.filter((x) => items.some((it) => it.sub === x))) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = SUB_LABELS[s]; b.setAttribute('aria-pressed', 'true');
    b.onclick = () => {
      if (hidden.has(s)) hidden.delete(s); else hidden.add(s);
      b.setAttribute('aria-pressed', String(!hidden.has(s)));
      draw();
    };
    cats.append(b);
  }
  $('#show-labels').onchange = (e) => { showLabels = e.target.checked; draw(); };
  $('#by-attention').onchange = (e) => { byAttention = e.target.checked; draw(); };
  $('#reset-view').onclick = resetView;
  new ResizeObserver(() => { resize(); if (!view.s) resetView(); }).observe(canvas);
  resize(); resetView();

  markDemoPage();
  const note = await loadAttention();
  $('#cloud-note').textContent = note;
  if (!attention) $('#by-attention').disabled = true;
  clusterBars();
}

main().catch((e) => { console.error(e); $('#cloud-note').textContent = `Could not load the cloud: ${e.message}`; });
