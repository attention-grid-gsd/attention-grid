// /all — collective view: what everyone kept vs. what nobody looked at.
// Add ?test=1 to include test sessions.
import './style.css';
import { supabase } from './supabase.js';
import { isTestRun, loadSettings } from './config.js';
import { loadManifest, tileUrl, byId } from './images.js';
import { SUB_ORDER, SUB_LABELS } from './results.js';
import { isDemo, markDemoPage, mergeStats, internal } from './demo.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x) => `${Math.round(x * 100)}%`;

function bars(rows, fmt) {
  const max = Math.max(1e-9, ...rows.map((r) => r.value));
  return `<div class="bars">${rows.map((r) => `<div class="bar-row" title="${esc(r.label)}: ${fmt(r.value)}">
    <span class="bar-label">${esc(r.label)}</span>
    <span class="bar-track"><span class="bar-fill" style="width:${(r.value / max) * 100}%"></span></span>
    <span class="bar-value">${fmt(r.value)}</span></div>`).join('')}</div>`;
}

function thumbs(list, imagesById, caption) {
  if (!list.length) return '<p class="muted">Not enough data yet.</p>';
  return `<div class="thumbs">${list.map((x) => {
    const img = imagesById[x.image_id];
    return `<figure>${img ? `<img src="${esc(tileUrl(img))}" alt="${esc(img.title || '')}">` : ''}<figcaption>${esc(caption(x))}</figcaption></figure>`;
  }).join('')}</div>`;
}

async function main() {
  const demoP = markDemoPage(); // header checkbox: include / exclude simulated visitors
  if (!supabase && !isDemo()) { $('#all').innerHTML = '<p>The collective view needs the database (Supabase) to be connected.</p>'; return; }
  const includeTest = isTestRun();
  const [res, images, demo] = await Promise.all([
    supabase ? supabase.rpc('collective_stats', { p_include_test: true }) : { data: null },   // the pilot sessions are the data so far
    loadManifest(),
    demoP,
  ]);
  if (res.error) throw res.error;
  const data = mergeStats(res.data, demo);
  const imagesById = byId(images);

  // The room, live: the map and the composite, re-shuffling as sessions come in. Optional.
  loadSettings(supabase).then((settings) => import('./roomLive.js').then((L) =>
    L.roomLive($('#live-map'), $('#live-cut'), { supabase, images, includeTest, lambda: settings.mostLambda, textEl: $('#room-text'), galleryEl: $('#room-gallery'), pairButton: $('#pair-fs') })))
    .catch((e) => console.warn('room live', e));
  // The room's most (found + composite). Optional; loads after the stats below.
  loadSettings(supabase).then((settings) => import('./mostView.js').then((M) =>
    M.renderRoomMost($('#room-most'), { supabase, images, includeTest, lambda: settings.mostLambda })))
    .catch((e) => console.warn('room most', e));
  // RankNet on everyone's sessions: found images the room might be drawn to next. Optional.
  import('./mostView.js').then(async (M) => {
    const ex = await M.fetchAll(supabase, 'v_most_exposures', { includeTest, order: [['started_at', true], ['session_key', true], ['image_id', true]] });
    const D = await import('./drawnView.js');
    await D.renderDrawnTo($('#room-drawn'), { items: ex.map((r) => ({ id: r.image_id, kept: !!r.attended })), images, who: 'the room', seed: 'room', n: 6 });
  }).catch((e) => console.warn('room drawn to', e));
  const rows = (data.by_subcategory || []).sort((a, b) => SUB_ORDER.indexOf(a.subcategory) - SUB_ORDER.indexOf(b.subcategory));
  const totalDwell = rows.reduce((a, r) => a + Number(r.dwell_ms), 0) || 1;
  const totalShown = rows.reduce((a, r) => a + Number(r.shown), 0) || 1;

  $('#all').innerHTML = `
    <h2>What we kept, what we let disappear</h2>
    <p class="muted">${data.sessions} session${data.sessions === 1 ? '' : 's'}${demo && internal ? ` (${demo.n_visitors} simulated)` : ''}${includeTest ? ' (including test runs)' : ''} · ${totalShown} images shown.</p>

    <h3>Survival by category</h3>
    <p class="muted">Share of appearances that got at least a moment of attention.</p>
    ${bars(rows.map((r) => ({ label: SUB_LABELS[r.subcategory] || r.subcategory, value: r.shown ? r.attended / r.shown : 0 })), pct)}

    <h3>Attention index</h3>
    <p class="muted">Share of attention ÷ share of appearances. Above 1.0 = looked at more than its fair share.</p>
    ${bars(rows.map((r) => ({ label: SUB_LABELS[r.subcategory] || r.subcategory, value: (r.dwell_ms / totalDwell) / (r.shown / totalShown) })), (v) => v.toFixed(2))}

    <h3>What we focus on within each category</h3>
    <p class="muted">Share of appearances kept, by kind of image: the medium of historic art, the style of modern art, the lead subject of a front page (as CLIP reads it), the product in an ad. Kinds shown at least 15 times; the top five of each. With few sessions, differences of a few points are noise.</p>
    <div id="within" class="within"><p class="muted small">Loading…</p></div>

    <h3>The collective collection</h3>
    <p class="muted">Images that held the most attention overall.</p>
    ${thumbs(data.top_images || [], imagesById, (x) => `${(x.dwell_ms / 1000).toFixed(1)} s`)}

    <h3>The forgotten</h3>
    <p class="muted">Shown, but nobody looked.</p>
    ${thumbs(data.forgotten || [], imagesById, (x) => `shown ${x.shown}×`)}`;
  renderWithin($('#within'), { includeTest });
}

// Within each category: keep rate by kind (public/cloud/kinds.json), from every appearance in the room.
async function renderWithin(el, { includeTest }) {
  try {
    const [{ fetchAll }, kinds] = await Promise.all([
      import('./mostView.js'),
      fetch('/cloud/kinds.json').then((r) => (r.ok ? r.json() : null)).then((j) => j?.kinds).catch(() => null),
    ]);
    if (!kinds) { el.innerHTML = ''; return; }
    const rows = await fetchAll(supabase, 'v_most_exposures', { includeTest });
    const MIN = 15;
    const html = SUB_ORDER.map((sub) => {
      const g = new Map();
      let n = 0, k = 0;
      for (const r of rows) {
        if (r.subcategory !== sub || !kinds[r.image_id]) continue;
        const t = g.get(kinds[r.image_id]) || { n: 0, k: 0 };
        t.n++; t.k += r.attended ? 1 : 0; n++; k += r.attended ? 1 : 0;
        g.set(kinds[r.image_id], t);
      }
      const list = [...g].filter(([, t]) => t.n >= MIN).map(([kind, t]) => ({ label: `${kind} (${t.n})`, value: t.k / t.n }))
        .sort((a, b) => b.value - a.value).slice(0, 5);
      if (!list.length) return '';
      return `<h4>${esc(SUB_LABELS[sub] || sub)} <span class="muted small">· all ${esc((SUB_LABELS[sub] || sub).toLowerCase())}: ${pct(k / n)} kept</span></h4>${bars(list, pct).replace('class="bars"', 'class="bars cluster"')}`;
    }).join('');
    el.innerHTML = html || '<p class="muted">Not enough data yet.</p>';
  } catch (e) { console.warn('within', e); el.innerHTML = ''; }
}

main().catch((e) => { console.error(e); $('#all').innerHTML = `<p>Something went wrong: ${esc(e.message)}</p>`; });
