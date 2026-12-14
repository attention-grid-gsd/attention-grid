// SIMULATED visitors for presenting the collective pages (/all, /mosts, /cloud with ?demo=1).
// Not real people and never written to the database. Each personal most is computed by the
// site's own code (src/most.js), exactly as the end screen does it.
// Output: public/demo/visitors.json
//
//   node analysis/demo_visitors.mjs [--n 36]
//
// The model of a visitor, kept deliberately simple, and varied on purpose (so the room is not one
// average person):
// - Each visitor is one of six types (below): a taste for each category (0–1), how much they look at
//   all, how long they look, and 1–3 "interests" (random grid images, from different CLIP clusters).
//   Images close to an interest (CLIP cosine) are more likely to be looked at, so attention gathers
//   in clusters, as it would with real people.
// - A session shows 40–160 images; about a third are text images (front pages, wordy ads), as in the real sessions.
// - Dwell follows the real sessions: text images and pictures are looked at for about as long
//   (pilot medians 0.74 s and 0.83 s once kept), log-normal, scaled by the visitor's pace.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeRows } from '../src/embeddings.js';
import { splitSession, computeMost, seededRandom, dot } from '../src/most.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const P = (...a) => join(ROOT, 'public', ...a);
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const int8 = (p) => { const b = readFileSync(p); return new Int8Array(b.buffer, b.byteOffset, b.length); };
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const N = Number(arg('--n', 36));
const THRESHOLD = 300;

const ids = json(P('embeddings', 'ids.json'));
const rows = decodeRows(int8(P('embeddings', 'vectors.bin')), ids.count, ids.dim, ids.scale);
const imageVectors = new Map(), pool = new Map();
const hub = new Map(ids.items.filter((it) => it.hub != null).map((it) => [it.id, it.hub]));
ids.items.forEach((it, i) => { imageVectors.set(it.id, rows[i]); pool.set(it.id, it.pool); });

let ctx = { imageVectors, pool, hub: hub.size ? hub : null };
try {
  const fr = json(P('segments', 'fragments.json'));
  const frows = decodeRows(int8(P('segments', 'vectors.bin')), fr.count, fr.dim, fr.scale);
  const fragVectors = new Map(), fragments = new Map(), byImage = new Map();
  fr.items.forEach((it, i) => {
    fragVectors.set(it.id, frows[i]); fragments.set(it.id, it);
    if (!byImage.has(it.image)) byImage.set(it.image, []);
    byImage.get(it.image).push(it);
  });
  ctx = { ...ctx, fragVectors, fragments, byImage, fragmentsVersion: fr.version };
} catch { console.warn('no fragments yet: mosts will have no composite'); }

const tiles = json(P('tiles', 'manifest.json')).filter((t) => imageVectors.has(t.id));
const text = tiles.filter((t) => t.zone === 'text'), visual = tiles.filter((t) => t.zone !== 'text');
const SUBS = ['art_historic', 'art_modern', 'ads', 'news'];
const foundZone = new Map(json(P('found', 'manifest.json')).map((t) => [t.id, t.zone || 'visual']));
ctx.zoneOf = (id) => imgZone.get(id) || foundZone.get(id);

// Sessions spread over the week of 7–13 December 2026, in the afternoon.
function startTime(rnd, k) {
  const day = 7 + Math.floor((k / N) * 7);
  const d = new Date(Date.UTC(2026, 11, day, 18 + Math.floor(rnd() * 5), Math.floor(rnd() * 60), Math.floor(rnd() * 60)));
  return d.toISOString();
}

const lognormal = (rnd, median, sigma) => {
  const u = Math.max(1e-9, rnd()), v = rnd();
  return median * Math.exp(sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v));
};

// Visitor types: taste per category, chance to look at all (eagerness), pace (dwell multiplier).
const TYPES = [
  { name: 'art lover', taste: { art_historic: 0.8, art_modern: 0.9, ads: 0.15, news: 0.1 }, eager: 1.0, pace: 1.4 },
  { name: 'news reader', taste: { art_historic: 0.2, art_modern: 0.2, ads: 0.2, news: 0.8 }, eager: 0.9, pace: 1.2 },
  { name: 'ad noticer', taste: { art_historic: 0.15, art_modern: 0.4, ads: 0.85, news: 0.15 }, eager: 0.9, pace: 0.9 },
  { name: 'skimmer', taste: { art_historic: 0.35, art_modern: 0.4, ads: 0.35, news: 0.25 }, eager: 0.5, pace: 0.6 },
  { name: 'slow looker', taste: { art_historic: 0.6, art_modern: 0.5, ads: 0.3, news: 0.3 }, eager: 0.8, pace: 2.2 },
  { name: 'wanderer', taste: { art_historic: 0.45, art_modern: 0.45, ads: 0.45, news: 0.35 }, eager: 0.9, pace: 1.0 },
];
const layout = json(P('cloud', 'layout.json'));
const clusterOf = new Map(layout.items.map((it) => [it.id, it.c]));

const exposuresOut = [], mostsOut = [], summary = [];
const imgZone = new Map(tiles.map((t) => [t.id, t.zone || 'visual']));
for (let k = 0; k < N; k++) {
  const key = `sim-${String(k + 1).padStart(2, '0')}`;
  const rnd = seededRandom(key);
  const type = TYPES[k % TYPES.length];
  const taste = Object.fromEntries(SUBS.map((s) => [s, Math.min(1, Math.max(0, type.taste[s] + (rnd() - 0.5) * 0.3))]));
  // 1–3 interests, each from a different CLIP cluster
  const nInt = type.name === 'wanderer' ? 3 : 1 + Math.floor(rnd() * 2);
  const interests = [], usedC = new Set();
  while (interests.length < nInt) {
    const t = tiles[Math.floor(rnd() * tiles.length)];
    if (usedC.has(clusterOf.get(t.id))) continue;
    usedC.add(clusterOf.get(t.id)); interests.push(imageVectors.get(t.id));
  }
  const n = 40 + Math.floor(rnd() * 120);
  const started_at = startTime(rnd, k);
  const used = new Set(), exposures = [];
  for (let i = 0; i < n; i++) {
    const list = rnd() < 0.34 ? text : visual;   // 34 % text, as in the real sessions
    let img;
    do { img = list[Math.floor(rnd() * list.length)]; } while (used.has(img.id));
    used.add(img.id);
    const near = Math.max(...interests.map((v) => dot(v, imageVectors.get(img.id))));
    const p = Math.min(0.9, type.eager * (0.04 + 0.32 * taste[img.subcategory] + 1.6 * Math.max(0, near - 0.6)));
    const looked = rnd() < p;
    const dwell = looked
      ? Math.round(Math.min(20000, Math.max(THRESHOLD, lognormal(rnd, (img.zone === 'text' ? 780 : 850) * type.pace, 0.75))))
      : Math.round(rnd() * 200);
    exposures.push({ image_id: img.id, subcategory: img.subcategory, total_dwell_ms: dwell, outcome: looked ? 'session_end' : 'faded' });
    exposuresOut.push({ session_key: key, started_at, is_test: false, simulated: true, image_id: img.id, subcategory: img.subcategory, total_dwell_ms: dwell, attended: dwell >= THRESHOLD });
  }
  const r = computeMost(splitSession(exposures, THRESHOLD, { zoneOf: ctx.zoneOf }), ctx, { lambda: 0.5, seed: key });
  if (r?.most_image_id) {
    mostsOut.push({
      most_image_id: r.most_image_id, most_runnerups: r.most_runnerups, most_made_of: r.most_made_of,
      most_composite: r.most_composite, started_at, is_test: false, simulated: true,
    });
  }
  summary.push(`${key} ${type.name.padEnd(11)} ${n} shown · kept ${exposures.filter((e) => e.total_dwell_ms >= THRESHOLD).length} · most ${r?.most_image_id} · ${r?.most_composite?.n_fragments ?? 0} fragments`);
}

const out = {
  note: 'SIMULATED visitors (not real people), for presenting. Made by analysis/demo_visitors.mjs; never stored in the database.',
  n_visitors: N,
  v_most_exposures: exposuresOut,
  v_mosts: mostsOut.sort((a, b) => (a.started_at < b.started_at ? 1 : -1)),
};
mkdirSync(P('demo'), { recursive: true });
writeFileSync(P('demo', 'visitors.json'), JSON.stringify(out));
console.log(summary.join('\n'));
console.log(`wrote public/demo/visitors.json · ${N} visitors · ${exposuresOut.length} appearances · ${mostsOut.length} mosts`);
