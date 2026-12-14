// Written readings of the data: what one visitor kept and let fade, and what the room did.
// Plain templates filled with numbers (no generated text). The themes come from the CLIP map's
// clusters (public/cloud/layout.json), named by CLIP itself.
import { loadAtlas } from './atlasStage.js';

const NAMES = { art_historic: 'historic art', art_modern: 'modern art', news: 'news', ads: 'ads' };
const SUBS = ['art_historic', 'art_modern', 'news', 'ads'];
const UNIT = { art_historic: ['historic artwork', 'historic artworks'], art_modern: ['modern artwork', 'modern artworks'], news: ['front page', 'front pages'], ads: ['ad', 'ads'] };
const units = (n, s) => `${n} ${UNIT[s]?.[n === 1 ? 0 : 1] || s}`;
// A readable name: ad titles are often file names, so fall back to the brand or outlet.
export function niceName(img) {
  if (!img) return '';
  const who = (img.creator || img.brand || img.outlet || '').replace(/_/g, ' ').trim();
  const title = img.title && !/[_]|\.(jpe?g|png|webp)$/i.test(img.title) ? img.title : null;
  if (title) return [title, who].filter(Boolean).join(', ');
  return who ? `${img.subcategory === 'ads' ? 'an ad for ' : ''}${who}` : (img.subcategory === 'ads' ? 'an ad' : 'an untitled image');
}
const pct = (x) => `${Math.round(x * 100)}%`;
const secs = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const theme = (label) => `“${label.split(' · ').join(', ')}”`;

function list(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Per item: {id, sub, zone, dwell, kept, faded, rescues}. Returns per-group tallies.
function tally(items, key) {
  const g = new Map();
  for (const it of items) {
    const k = key(it);
    if (k == null) continue;
    const t = g.get(k) || { shown: 0, kept: 0, faded: 0, dwell: 0 };
    t.shown++; t.kept += it.kept ? 1 : 0; t.faded += it.faded ? 1 : 0; t.dwell += it.dwell;
    g.set(k, t);
  }
  return g;
}

async function clusterLookup() {
  const A = await loadAtlas();
  if (!A) return null;
  const label = new Map(A.layout.clusters.map((c) => [c.id, c.label]));
  return { of: (id) => A.byId.get(id)?.c, label };
}

// Themes: the clusters that hold the most kept dwell vs the most faded images, relative to how often
// each cluster was shown (so a big cluster doesn't win just by being big).
function themes(items, C) {
  if (!C) return null;
  const g = tally(items, (it) => C.of(it.id));
  const rows = [...g].filter(([, t]) => t.shown >= 3).map(([c, t]) => ({ c, ...t, rate: t.kept / t.shown }));
  const kept = rows.filter((r) => r.kept).sort((a, b) => b.dwell - a.dwell).slice(0, 2);
  const faded = rows.filter((r) => r.faded && !kept.includes(r)).sort((a, b) => a.rate - b.rate || b.faded - a.faded)[0];
  return { kept: kept.map((r) => C.label.get(r.c)), faded: faded ? C.label.get(faded.c) : null };
}

function categoryLines(items, you = 'you') {
  const by = tally(items, (it) => it.sub);
  const rows = SUBS.filter((s) => by.get(s)?.shown).map((s) => ({ s, ...by.get(s), rate: by.get(s).kept / by.get(s).shown }));
  const keptParts = rows.filter((r) => r.kept).sort((a, b) => b.kept - a.kept).map((r) => units(r.kept, r.s));
  const fadedParts = rows.filter((r) => r.faded).sort((a, b) => b.faded - a.faded).map((r) => units(r.faded, r.s));
  const solid = rows.filter((r) => r.shown >= 3);   // too few sightings say nothing
  const best = [...solid].sort((a, b) => b.rate - a.rate)[0], worst = [...solid].sort((a, b) => a.rate - b.rate)[0];
  return { rows, keptParts, fadedParts, best, worst, you };
}

// Kinds within each category (public/cloud/kinds.json, from scripts/embeddings/kinds.py): the ad's
// product, the modern artwork's style, the historic object's medium, the front page's lead subject.
let kindsP = null;
const loadKinds = () => (kindsP ||= fetch('/cloud/kinds.json').then((r) => (r.ok ? r.json() : null)).then((j) => j?.kinds || null).catch(() => null));

// Within each category, the kind kept at the highest rate (at least `min` appearances). → [{s, kind, rate, all}]
function withinCategory(items, K, min) {
  if (!K) return [];
  const out = [];
  for (const s of SUBS) {
    const its = items.filter((i) => i.sub === s && K[i.id]);
    if (its.length < min) continue;
    const g = tally(its, (i) => K[i.id]);
    const rows = [...g].filter(([, t]) => t.shown >= min).map(([kind, t]) => ({ kind, rate: t.kept / t.shown, kept: t.kept }));
    if (rows.length < 2) continue;
    rows.sort((a, b) => b.rate - a.rate || b.kept - a.kept);
    const all = its.filter((i) => i.kept).length / its.length;
    if (rows[0].rate > all) out.push({ s, kind: rows[0].kind, rate: rows[0].rate, all, low: rows[rows.length - 1] });
  }
  return out;
}

// ---------------------------------------------------------------- one visitor

// exposures: [{image_id, subcategory, total_dwell_ms, outcome, n_rescues}]; imagesById for titles and zones;
// collective: {subcategory: keep rate for everyone} (optional).
export async function personalSummary(el, { exposures, imagesById, collective = null, dwellThresholdMs = 300, durationMs = 0 }) {
  try {
    const items = (exposures || []).map((e) => ({
      id: e.image_id, sub: e.subcategory || imagesById[e.image_id]?.subcategory, zone: imagesById[e.image_id]?.zone || 'visual',
      dwell: Number(e.total_dwell_ms) || 0, kept: (Number(e.total_dwell_ms) || 0) >= dwellThresholdMs,
      faded: (Number(e.total_dwell_ms) || 0) < dwellThresholdMs && e.outcome === 'faded', rescues: Number(e.n_rescues) || 0,
    }));
    if (!items.length) return;
    const nKept = items.filter((i) => i.kept).length, nFaded = items.filter((i) => i.faded).length;
    const C = categoryLines(items);
    const p = [];
    const mins = durationMs ? ` in ${Math.max(1, Math.round(durationMs / 60000))} minute${Math.round(durationMs / 60000) > 1 ? 's' : ''}` : '';
    const left = items.length - nKept - nFaded;
    p.push(`You saw ${count(items.length, 'image')}${mins}. You kept ${nKept} of them (looked for at least ${dwellThresholdMs / 1000} s) and let ${nFaded} fade${left > 0 ? `; ${left} ${left === 1 ? 'was' : 'were'} still on the board when you finished` : ''}.`);
    if (C.keptParts.length) p.push(`What you kept: ${list(C.keptParts)}. What faded: ${list(C.fadedParts) || 'nothing'}.`);
    else p.push(`You kept nothing: everything faded (${list(C.fadedParts)}).`);
    if (C.best && C.worst && C.best.s !== C.worst.s && C.best.rate > 0) {
      p.push(`You were most drawn to ${NAMES[C.best.s]} (you kept ${pct(C.best.rate)} of what you saw) and least to ${NAMES[C.worst.s]} (${pct(C.worst.rate)}).`);
    }
    if (collective) {
      const d = C.rows.filter((r) => collective[r.s] !== undefined).map((r) => ({ ...r, delta: r.rate - collective[r.s] }));
      const up = [...d].sort((a, b) => b.delta - a.delta)[0], down = [...d].sort((a, b) => a.delta - b.delta)[0];
      const bits = [];
      if (up && up.delta >= 0.05) bits.push(`more ${NAMES[up.s]} than most people (${pct(up.rate)} against ${pct(collective[up.s])})`);
      if (down && down.delta <= -0.05 && down !== up) bits.push(`less ${NAMES[down.s]} (${pct(down.rate)} against ${pct(collective[down.s])})`);
      if (bits.length) p.push(`Compared with everyone, you kept ${list(bits)}.`);
    }
    const z = tally(items, (it) => it.zone);
    if (z.get('text')?.shown && z.get('visual')?.shown) {
      p.push(`Reading or looking: you kept ${pct(z.get('text').kept / z.get('text').shown)} of the text images (front pages, wordy ads) and ${pct(z.get('visual').kept / z.get('visual').shown)} of the pictures.`);
    }
    const longest = [...items].sort((a, b) => b.dwell - a.dwell)[0];
    if (longest?.dwell >= dwellThresholdMs) {
      const name = niceName(imagesById[longest.id]);
      p.push(`Your longest look was ${name ? `<i>${esc(name)}</i>` : 'one image'}: ${secs(longest.dwell)}.`);
    }
    const K = await loadKinds();
    if (K) {
      const bits = [];
      for (const s of SUBS) {
        const kept = items.filter((i) => i.sub === s && i.kept && K[i.id]);
        if (kept.length < 2) continue;
        const g = tally(kept, (i) => K[i.id]);
        const [kind, t] = [...g].sort((a, b) => b[1].shown - a[1].shown)[0];
        if (t.shown >= 2) bits.push(`in ${NAMES[s]}, ${kind} (${t.shown} of the ${kept.length} you kept)`);
      }
      if (bits.length) p.push(`Within each kind of image, what held you: ${list(bits)}.`);
    }
    const resc = items.filter((i) => i.rescues > 0 && i.kept).length;
    if (resc) p.push(`You brought ${count(resc, 'image')} back just as ${resc === 1 ? 'it was' : 'they were'} fading.`);
    const T = themes(items, await clusterLookup());
    if (T?.kept.length) p.push(`In CLIP's terms, what you kept gathers around ${list(T.kept.map(theme))}${T.faded ? `; what you let fade most was ${theme(T.faded)}` : ''}.`);
    el.innerHTML = `<h2>What you kept, what you let fade</h2>${p.map((x) => `<p>${x}</p>`).join('')}`;
    el.hidden = false;
  } catch (e) { console.warn('summary failed', e); }
}

// ---------------------------------------------------------------- the room

// rows: v_most_exposures ({session_key, image_id, subcategory, total_dwell_ms, attended}); images: manifest list.
// Compact: five short paragraphs.
export async function roomSummary(el, rows, images) {
  try {
    if (!rows?.length) { el.innerHTML = ''; return; }
    const byId = new Map(images.map((i) => [i.id, i]));
    const items = rows.map((r) => ({
      id: r.image_id, sub: r.subcategory || byId.get(r.image_id)?.subcategory, zone: byId.get(r.image_id)?.zone || 'visual',
      dwell: Number(r.total_dwell_ms) || 0, kept: !!r.attended, faded: !r.attended,
    }));
    const nSess = new Set(rows.map((r) => r.session_key)).size;
    const nKept = items.filter((i) => i.kept).length;
    const C = categoryLines(items);
    const p = [];
    let first = `${count(nSess, 'visitor')}, ${items.length} appearances: ${pct(nKept / items.length)} held someone's attention.`;
    if (C.best && C.worst && C.best.s !== C.worst.s) first += ` The room keeps ${NAMES[C.best.s]} most (${pct(C.best.rate)}) and ${NAMES[C.worst.s]} least (${pct(C.worst.rate)}).`;
    const z = tally(items, (it) => it.zone);
    if (z.get('text')?.shown && z.get('visual')?.shown) first += ` Text images ${pct(z.get('text').kept / z.get('text').shown)}, pictures ${pct(z.get('visual').kept / z.get('visual').shown)}.`;
    p.push(first);
    const W = withinCategory(items, await loadKinds(), 15);
    if (W.length) p.push(`<b>Within each category</b>, what catches attention most: ${list(W.map((w) => `${NAMES[w.s]}, ${w.kind} (${pct(w.rate)} kept, against ${pct(w.all)} for all ${NAMES[w.s]})`))}.`);
    const per = tally(items, (it) => it.id);
    const top = [...per].sort((a, b) => b[1].dwell - a[1].dwell)[0];
    const forgotten = [...per].filter(([, t]) => !t.kept).sort((a, b) => b[1].shown - a[1].shown)[0];
    const nm = (id) => niceName(byId.get(id)) || id;
    if (top) p.push(`Looked at longest: <i>${esc(nm(top[0]))}</i> (${secs(top[1].dwell)}).${forgotten ? ` Most forgotten: <i>${esc(nm(forgotten[0]))}</i>, shown ${forgotten[1].shown} times, never kept.` : ''}`);
    const T = themes(items, await clusterLookup());
    if (T?.kept.length) p.push(`In CLIP's terms, attention gathers around ${list(T.kept.map(theme))}${T.faded ? `; ${theme(T.faded)} fades` : ''}.`);
    el.innerHTML = `<h3>What the room kept, what it let fade</h3>${p.map((x) => `<p>${x}</p>`).join('')}<p class="small muted">Updated ${new Date().toLocaleTimeString()}.</p>`;
  } catch (e) { console.warn('room summary failed', e); }
}
