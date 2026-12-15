// Turns raw session data into personal results, and renders them.
// Used on the end screen (from memory) and on /r/<id> (from Supabase).

export const SUB_LABELS = {
  art_historic: 'Historic art',
  art_modern: 'Modern art',
  news: 'News',
  ads: 'Ads',
  other: 'Other',
};
export const SUB_ORDER = ['art_historic', 'art_modern', 'news', 'ads', 'other'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function computeResults({ exposures, events, cols, durationMs, dwellThresholdMs = 300 }) {
  const bySub = {};
  for (const e of exposures) {
    const b = (bySub[e.subcategory] ||= { shown: 0, attended: 0, dwell_ms: 0, rescues: 0 });
    b.shown++; b.dwell_ms += e.total_dwell_ms || 0; b.rescues += e.n_rescues || 0;
    if (e.attended) b.attended++;
  }
  const shown = exposures.length;
  const dwell = exposures.reduce((a, e) => a + (e.total_dwell_ms || 0), 0);
  for (const b of Object.values(bySub)) {
    b.survival = b.shown ? b.attended / b.shown : 0;
    b.attentionShare = dwell ? b.dwell_ms / dwell : 0;
    b.exposureShare = shown ? b.shown / shown : 0;
    b.attentionIndex = b.exposureShare ? b.attentionShare / b.exposureShare : 0;
  }

  // Your collection: images you held the longest
  const byImage = {};
  for (const e of exposures) {
    const x = (byImage[e.image_id] ||= { image_id: e.image_id, subcategory: e.subcategory, dwell_ms: 0 });
    x.dwell_ms += e.total_dwell_ms || 0;
  }
  const collection = Object.values(byImage).filter((x) => x.dwell_ms >= dwellThresholdMs)
    .sort((a, b) => b.dwell_ms - a.dwell_ms).slice(0, 9);

  // Scanpath: how attention moved across the (fixed) grid positions
  const evs = [...events].sort((a, b) => a.t_start - b.t_start);
  let switches = 0, adjacent = 0, jumpSum = 0;
  for (let i = 1; i < evs.length; i++) {
    const a = evs[i - 1].slot, b = evs[i].slot;
    if (a === b) continue;
    switches++;
    const dr = Math.floor(a / cols) - Math.floor(b / cols);
    const dc = (a % cols) - (b % cols);
    jumpSum += Math.hypot(dr, dc);
    if (Math.max(Math.abs(dr), Math.abs(dc)) === 1) adjacent++;
  }
  const minutes = Math.max(durationMs || 0, 1) / 60000;

  return {
    shown, dwell_ms: dwell, bySub, collection,
    attended: exposures.filter((e) => e.attended).length,
    lost: exposures.filter((e) => e.outcome === 'faded').length,
    rescues: exposures.reduce((a, e) => a + (e.n_rescues || 0), 0),
    switches, switchesPerMin: switches / minutes,
    adjacentShare: switches ? adjacent / switches : 0,
    meanJump: switches ? jumpSum / switches : 0,
    durationMs,
  };
}

// Collective stats (from the collective_stats RPC) → survival per subcategory.
export function collectiveSurvival(stats) {
  const out = {};
  for (const r of stats?.by_subcategory || []) out[r.subcategory] = r.shown ? r.attended / r.shown : 0;
  return out;
}

const pct = (x) => `${Math.round(x * 100)}%`;
const secs = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;

// Horizontal bars, one series in ink; optional "everyone" tick for comparison.
function bars(rows, { valueLabel, compare }) {
  const max = Math.max(1, ...rows.map((r) => r.value), ...(compare ? Object.values(compare) : [0]));
  return `<div class="bars">${rows.map((r) => {
    const w = (r.value / max) * 100;
    const c = compare?.[r.key];
    const tick = c !== undefined ? `<span class="tick" style="left:${(c / max) * 100}%" title="Everyone: ${valueLabel(c)}"></span>` : '';
    return `<div class="bar-row" title="${esc(r.label)}: ${valueLabel(r.value)}${c !== undefined ? ` · everyone ${valueLabel(c)}` : ''}">
      <span class="bar-label">${esc(r.label)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${w}%"></span>${tick}</span>
      <span class="bar-value">${valueLabel(r.value)}</span></div>`;
  }).join('')}</div>${compare ? '<p class="legend"><span class="key-bar"></span> you &nbsp; <span class="key-tick"></span> everyone</p>' : ''}`;
}

export function renderResults(el, r, { imagesById, tileUrl, collective, name }) {
  const subs = SUB_ORDER.filter((s) => r.bySub[s]);
  const coll = r.collection.map((c) => {
    const img = imagesById[c.image_id];
    const src = img ? tileUrl(img) : '';
    const cap = img ? [img.title, img.creator || img.brand || img.outlet].filter(Boolean).join(' — ') : c.image_id;
    return `<figure><img src="${esc(src)}" alt="${esc(cap)}" crossorigin="anonymous"><figcaption>${esc(cap)}<br><span>${secs(c.dwell_ms)}</span></figcaption></figure>`;
  }).join('');

  el.innerHTML = `
    <h2>${name ? `${esc(name)}'s collection` : 'Your collection'}</h2>
    <p class="muted">The images you held onto the longest.</p>
    <div class="collection">${coll || '<p class="muted">Nothing held long enough to keep.</p>'}</div>

    <div class="numbers">
      <div><b>${r.shown}</b><span>images appeared</span></div>
      <div><b>${r.lost}</b><span>faded away</span></div>
      <div><b>${r.attended}</b><span>got your attention</span></div>
      <div><b>${r.rescues}</b><span>brought back from fading</span></div>
    </div>

    <h3>What survived your attention</h3>
    <p class="muted">Share of images in each category you looked at for at least a moment.</p>
    ${bars(subs.map((s) => ({ key: s, label: SUB_LABELS[s] || s, value: r.bySub[s].survival })), { valueLabel: pct, compare: collective })}

    <h3>Where your attention went</h3>
    <p class="muted">Share of your total looking time.</p>
    ${bars(subs.map((s) => ({ key: s, label: SUB_LABELS[s] || s, value: r.bySub[s].attentionShare })), { valueLabel: pct })}

    <h3>How your eyes moved</h3>
    <div class="numbers">
      <div><b>${r.switchesPerMin.toFixed(1)}</b><span>switches per minute</span></div>
      <div><b>${pct(r.adjacentShare)}</b><span>moves to a neighbouring image</span></div>
      <div><b>${r.meanJump.toFixed(1)}</b><span>average jump (tiles)</span></div>
    </div>`;
}

// Draws a shareable PNG poster of the results (collection + key numbers).
// `most` (optional, from mostView.renderMost): adds the found most and the composite below.
export async function posterPng(r, { imagesById, tileUrl, name, title, most }) {
  const hasMost = !!(most && (most.mostSrc || most.canvas?.isConnected));
  const W = 1080, H = hasMost ? 1990 : 1350, pad = 60, gap = 12;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#000';
  g.font = '600 44px system-ui, sans-serif';
  g.fillText(name ? `${name}'s collection` : 'My collection', pad, pad + 40);
  g.font = '400 26px system-ui, sans-serif';
  g.fillText(title || 'Attention Is What We Design', pad, pad + 84);
  const size = (W - 2 * pad - 2 * gap) / 3;
  const top = pad + 120;
  const load = (src) => new Promise((res) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  for (let k = 0; k < 9; k++) {
    const x = pad + (k % 3) * (size + gap), y = top + Math.floor(k / 3) * (size + gap);
    const item = r.collection[k];
    const img = item && imagesById[item.image_id] ? await load(tileUrl(imagesById[item.image_id])) : null;
    if (img) g.drawImage(img, x, y, size, size); else { g.strokeStyle = '#ddd'; g.strokeRect(x, y, size, size); }
  }
  const y0 = top + 3 * size + 2 * gap + 70;
  g.font = '400 30px system-ui, sans-serif';
  g.fillText(`${r.shown} images appeared · ${r.lost} faded · ${r.attended} held your attention`, pad, y0);
  const best = SUB_ORDER.filter((s) => r.bySub[s]).sort((a, b) => r.bySub[b].attentionShare - r.bySub[a].attentionShare)[0];
  if (best) g.fillText(`Most of your attention went to: ${SUB_LABELS[best]} (${pct(r.bySub[best].attentionShare)})`, pad, y0 + 46);

  if (hasMost) {
    const half = (W - 2 * pad - gap) / 2, y1 = y0 + 130;
    g.font = '600 32px system-ui, sans-serif';
    g.fillText('My most', pad, y1);
    g.fillText('My composite', pad + half + gap, y1);
    const mostImg = most.mostSrc ? await load(most.mostSrc) : null;
    if (mostImg) g.drawImage(mostImg, pad, y1 + 24, half, half); else { g.strokeStyle = '#ddd'; g.strokeRect(pad, y1 + 24, half, half); }
    if (most.canvas?.isConnected) {
      try { g.drawImage(most.canvas, pad + half + gap, y1 + 24, half, half); } catch { /* not drawn */ }
      g.strokeStyle = '#eee'; g.strokeRect(pad + half + gap, y1 + 24, half, half);
    }
    g.font = '400 20px system-ui, sans-serif';
    g.fillStyle = '#555';
    const cap = String(most.mostCaption || '');
    g.fillText(cap.length > 44 ? cap.slice(0, 43) + '…' : cap, pad, y1 + 24 + half + 32);
    g.fillText('assembled from fragments of the images I kept', pad + half + gap, y1 + 24 + half + 32);
    g.fillStyle = '#000';
  }
  return new Promise((res) => c.toBlob(res, 'image/png'));
}
