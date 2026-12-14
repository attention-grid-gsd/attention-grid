// How varied are the mosts? The real sessions (analysis/data/exposures.csv, git-ignored) through the
// site's own src/most.js: the plain rule (cosine to v, "furthest from what you let go" when nothing was
// kept) against the current one (centred cosine, hub penalty, seeded pick when nothing was kept).
// Writes analysis/out/most_variety.json.   node analysis/most_variety.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeRows } from '../src/embeddings.js';
import { splitSession, computeMost, targetVector, rankImages } from '../src/most.js';
const P = (p) => new URL('../' + p, import.meta.url);
const meta = JSON.parse(readFileSync(P('public/embeddings/ids.json'), 'utf8'));
const rows = decodeRows(new Int8Array(readFileSync(P('public/embeddings/vectors.bin'))), meta.count, meta.dim, meta.scale);
const imageVectors = new Map(), pool = new Map(), hub = new Map();
meta.items.forEach((it, i) => { imageVectors.set(it.id, rows[i]); pool.set(it.id, it.pool); if (it.hub != null) hub.set(it.id, it.hub); });
const zone = new Map([...JSON.parse(readFileSync(P('public/tiles/manifest.json'), 'utf8')), ...JSON.parse(readFileSync(P('public/found/manifest.json'), 'utf8'))].map((t) => [t.id, t.zone || 'visual']));
const found = [...pool].filter(([, p]) => p === 'found').map(([id]) => id);
const L = readFileSync(P('analysis/data/exposures.csv'), 'utf8').trim().split(/\r?\n/); const H = L[0].split(',');
const by = new Map();
for (const l of L.slice(1)) { const e = Object.fromEntries(l.split(',').map((v, i) => [H[i], v])); e.total_dwell_ms = +e.total_dwell_ms; (by.get(e.session_id) || by.set(e.session_id, []).get(e.session_id)).push(e); }
const ctx = { imageVectors, pool, hub, zoneOf: (id) => zone.get(id) };
const count = (xs) => { const c = {}; for (const x of xs) c[x] = (c[x] || 0) + 1; return c; };
const plain = [], now = [];
let nothingKept = 0;
for (const [sid, ex] of by) {
  const sp = splitSession(ex, 300);
  if (!sp.kept.length) nothingKept++;
  const { v } = targetVector(sp, imageVectors, 0.5);
  if (!v) continue;
  plain.push(rankImages(v, found, imageVectors, 1)[0].id);
  now.push(computeMost(splitSession(ex, 300, { zoneOf: ctx.zoneOf }), ctx, { seed: sid }).most_image_id);
}
const summ = (xs) => ({ sessions: xs.length, distinct: new Set(xs).size, most_repeated: Math.max(...Object.values(count(xs))) });
const out = { sessions_with_nothing_kept: nothingKept, plain: summ(plain), now: summ(now) };
writeFileSync(P('analysis/out/most_variety.json'), JSON.stringify(out, null, 1));
console.log(out);
