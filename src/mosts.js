// /mosts — gallery of every personal most (composite + found most) and the room's history.
// Reads only v_mosts and v_most_exposures (no names, no session ids). ?test=1 includes test sessions.
import './style.css';
import { supabase } from './supabase.js';
import { isTestRun, loadSettings } from './config.js';
import { loadManifest } from './images.js';
import { SUB_LABELS, SUB_ORDER } from './results.js';
import { allImagesById, compositeCanvas, renderMost, imageUrl, shortCaption, esc, fetchAll, loadMostContext } from './mostView.js';
import { computeRoomMost, roomHistory } from './most.js';
import { isDemo, markDemoPage, internal } from './demo.js';

const $ = (s) => document.querySelector(s);
const includeTest = isTestRun();
const fmtDate = (d) => new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

// ---- metadata helpers for the filters
export function yearOf(img) {
  const m = String(img?.date ?? '').match(/(\d{3,4})/);
  return m ? Number(m[1]) : null;
}
export function eraOf(img) {
  const y = yearOf(img);
  if (y === null) return null;
  if (y < 1600) return 'before 1600';
  if (y < 1800) return '1600–1799';
  if (y <= 1886) return '1800–1886';
  if (y < 1946) return '1887–1945';
  if (y < 2000) return '1946–1999';
  return '2000 on';
}
const ERA_ORDER = ['before 1600', '1600–1799', '1800–1886', '1887–1945', '1946–1999', '2000 on'];
const regionOf = (img) => img?.place || null;

function involvedIds(m) {
  return [...new Set([m.most_image_id, ...(m.most_made_of || []).map((x) => x.id), ...(m.most_composite?.images || [])].filter(Boolean))];
}

let byId = {};
let mosts = [];

function buildFilters() {
  const cats = new Set(), eras = new Set(), regions = new Map();
  for (const m of mosts) for (const id of m._ids) {
    const i = byId[id];
    if (!i) continue;
    cats.add(i.subcategory);
    const e = eraOf(i); if (e) eras.add(e);
    const r = regionOf(i); if (r) regions.set(r, (regions.get(r) || 0) + 1);
  }
  const add = (sel, values, label = (v) => v) => { for (const v of values) sel.add(new Option(label(v), v)); };
  add($('#f-cat'), SUB_ORDER.filter((s) => cats.has(s)), (s) => SUB_LABELS[s] || s);
  add($('#f-era'), ERA_ORDER.filter((e) => eras.has(e)));
  add($('#f-region'), [...regions].sort((a, b) => b[1] - a[1]).map(([r]) => r));
  $('#filters').addEventListener('input', drawGallery);
  $('#filters').addEventListener('submit', (e) => e.preventDefault());
}

function matches(m) {
  const cat = $('#f-cat').value, era = $('#f-era').value, region = $('#f-region').value;
  const from = $('#f-from').value, to = $('#f-to').value, q = $('#f-q').value.trim().toLowerCase();
  const day = m.started_at.slice(0, 10);
  if (from && day < from) return false;
  if (to && day > to) return false;
  const imgs = m._ids.map((id) => byId[id]).filter(Boolean);
  if (cat && !imgs.some((i) => i.subcategory === cat)) return false;
  if (era && !imgs.some((i) => eraOf(i) === era)) return false;
  if (region && !imgs.some((i) => regionOf(i) === region)) return false;
  if (q && !imgs.some((i) => [i.title, i.creator, i.outlet, i.brand].some((t) => String(t || '').toLowerCase().includes(q)))) return false;
  return true;
}

// Composites are drawn only when a card scrolls into view.
const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); en.target._draw?.(); }
}, { rootMargin: '400px' }) : null;

function card(m) {
  const fig = document.createElement('figure');
  fig.className = 'card';
  fig.tabIndex = 0;
  const most = byId[m.most_image_id];
  const nImg = m.most_composite?.images?.length || 0;
  fig.innerHTML = `<div class="card-pair"><div class="card-comp"></div>${most ? `<img loading="lazy" src="${esc(imageUrl(most))}" alt="${esc(shortCaption(most))}">` : '<div></div>'}</div>
    <figcaption>${esc(fmtDate(m.started_at))}${nImg ? ` · from ${nImg} image${nImg === 1 ? '' : 's'}` : ''}${m.is_test ? ' · test' : ''}${m.simulated && internal ? ' · simulated' : ''}</figcaption>`;
  const slot = fig.querySelector('.card-comp');
  slot._draw = () => {
    if (!m.most_composite) return;
    const c = compositeCanvas(m.most_composite, byId, { pixelRatio: 0.32 });
    slot.append(c);
    c.ready.catch(() => c.remove());
  };
  if (io) io.observe(slot); else slot._draw();
  const open = () => openDetail(m);
  fig.addEventListener('click', open);
  fig.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  return fig;
}

function drawGallery() {
  const list = mosts.filter(matches);
  $('#f-count').textContent = `${list.length} of ${mosts.length}`;
  const g = $('#gallery');
  g.innerHTML = '';
  if (!list.length) { g.innerHTML = `<p class="muted">${mosts.length ? 'Nothing matches these filters.' : 'No mosts yet.'}</p>`; return; }
  for (const m of list) g.append(card(m));
}

function openDetail(m) {
  const d = $('#detail');
  renderMost($('#detail-body'), m, byId, {
    showRunnerups: true,
    labels: { most: 'Found most', composite: 'Composite', mostNote: fmtDate(m.started_at) + (m.simulated && internal ? ' · simulated visitor' : ''), compositeNote: 'Assembled only from real fragments of the images this visitor kept.' },
  });
  if (d.showModal) d.showModal(); else d.setAttribute('open', '');
}

async function drawHistory(images, settings) {
  const el = $('#history');
  try {
    const [rows, ctx] = await Promise.all([
      fetchAll(supabase, 'v_most_exposures', { includeTest, order: [['started_at', true], ['session_key', true], ['image_id', true]] }),
      loadMostContext(),
    ]);
    if (!ctx) { el.innerHTML = '<p class="muted">Embeddings not available.</p>'; return; }
    const steps = roomHistory(rows, ctx, { step: 10, lambda: settings.mostLambda, compute: computeRoomMost });
    if (!steps.length) { el.innerHTML = '<p class="muted">The first entry appears after 10 sessions.</p>'; return; }
    el.innerHTML = '';
    for (const s of steps.reverse()) {
      if (!s.result) continue;
      const fig = document.createElement('figure');
      fig.className = 'card';
      fig.tabIndex = 0;
      const most = byId[s.result.most_image_id];
      fig.innerHTML = `<div class="card-pair"><div class="card-comp"></div>${most ? `<img loading="lazy" src="${esc(imageUrl(most))}" alt="${esc(shortCaption(most))}">` : '<div></div>'}</div>
        <figcaption>after ${s.n} sessions · ${esc(fmtDate(s.date))}</figcaption>`;
      const slot = fig.querySelector('.card-comp');
      slot._draw = () => { if (s.result.most_composite) { const c = compositeCanvas(s.result.most_composite, byId, { pixelRatio: 0.32 }); slot.append(c); c.ready.catch(() => c.remove()); } };
      if (io) io.observe(slot); else slot._draw();
      fig.addEventListener('click', () => openDetail({ ...s.result, started_at: s.date }));
      el.append(fig);
    }
  } catch (e) {
    console.warn(e);
    el.innerHTML = '<p class="muted">The history isn\'t available yet (database migration not run?).</p>';
  }
}

async function main() {
  $('#detail-close').onclick = () => $('#detail').close?.();
  $('#detail').addEventListener('click', (e) => { if (e.target.id === 'detail') e.target.close?.(); });
  markDemoPage();
  if (!supabase && !isDemo()) {
    $('#gallery').innerHTML = '<p>The gallery needs the database (Supabase) to be connected.</p>';
    $('#history').innerHTML = '';
    return;
  }
  const [images, settings] = await Promise.all([loadManifest(), loadSettings(supabase)]);
  document.querySelectorAll('[data-title]').forEach((el) => { el.textContent = settings.title; });
  byId = await allImagesById(images);
  try {
    mosts = await fetchAll(supabase, 'v_mosts', { includeTest, order: [['started_at', false]] });
  } catch (e) {
    console.warn(e);
    $('#gallery').innerHTML = '<p class="muted">The gallery isn\'t available yet (database migration not run?).</p>';
    mosts = null;
  }
  if (mosts) {
    mosts.forEach((m) => { m._ids = involvedIds(m); });
    buildFilters();
    drawGallery();
  }
  drawHistory(images, settings);
}

main().catch((e) => { console.error(e); $('#gallery').innerHTML = `<p>Something went wrong: ${esc(e.message)}</p>`; });
