// Runs the site's own "The Most" code (src/most.js) on SIMULATED visitors, for the report figures.
// No real visitor data is used here. Output: analysis/out/simulated_mosts.json
//
//   node analysis/simulate.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeRows } from '../src/embeddings.js';
import { splitSession, computeMost, seededRandom } from '../src/most.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const P = (...a) => join(ROOT, 'public', ...a);
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const int8 = (p) => { const b = readFileSync(p); return new Int8Array(b.buffer, b.byteOffset, b.length); };

const ids = json(P('embeddings', 'ids.json'));
const rows = decodeRows(int8(P('embeddings', 'vectors.bin')), ids.count, ids.dim, ids.scale);
const imageVectors = new Map(), pool = new Map();
ids.items.forEach((it, i) => { imageVectors.set(it.id, rows[i]); pool.set(it.id, it.pool); });

const fr = json(P('segments', 'fragments.json'));
const frows = decodeRows(int8(P('segments', 'vectors.bin')), fr.count, fr.dim, fr.scale);
const fragVectors = new Map(), fragments = new Map(), byImage = new Map();
fr.items.forEach((it, i) => {
  fragVectors.set(it.id, frows[i]); fragments.set(it.id, it);
  if (!byImage.has(it.image)) byImage.set(it.image, []);
  byImage.get(it.image).push(it);
});
const ctx = { imageVectors, pool, fragVectors, fragments, byImage, fragmentsVersion: fr.version };

const tiles = json(P('tiles', 'manifest.json'));
const bySub = {};
for (const t of tiles) (bySub[t.subcategory] ||= []).push(t);

// A simulated session: 70 images appear (balanced, like the grid). The visitor keeps images from
// `keepSubs` with probability `pKeep` (dwell 0.5–6 s); everything else fades unattended.
function simulate(name, keepSubs, { pKeep = 0.5, seed = name, n = 70 } = {}) {
  const rnd = seededRandom(seed);
  const subs = Object.keys(bySub);
  const exposures = [];
  const used = new Set();
  for (let i = 0; i < n; i++) {
    const list = bySub[subs[i % subs.length]];
    let img;
    do { img = list[Math.floor(rnd() * list.length)]; } while (used.has(img.id));
    used.add(img.id);
    const keep = keepSubs.includes(img.subcategory) && rnd() < pKeep;
    exposures.push({ image_id: img.id, subcategory: img.subcategory, total_dwell_ms: keep ? Math.round(500 + rnd() * 5500) : Math.round(rnd() * 200), outcome: keep ? 'session_end' : 'faded' });
  }
  return { name, keepSubs, exposures };
}

const personas = [
  simulate('kept historic art', ['art_historic']),
  simulate('kept modern art', ['art_modern']),
  simulate('kept ads', ['ads']),
  simulate('kept news', ['news']),
  simulate('kept art, let the feed go', ['art_historic', 'art_modern']),
  simulate('kept the feed, let art go', ['news', 'ads']),
  simulate('kept a little of everything', ['art_historic', 'art_modern', 'news', 'ads'], { pKeep: 0.2 }),
  simulate('let everything go', []),
];

const out = { note: 'SIMULATED visitors, not real sessions', fragments_version: fr.version, personas: [], lambda_sweep: [] };
for (const p of personas) {
  const split = splitSession(p.exposures, 300);
  const r = computeMost(split, ctx, { lambda: 0.5, seed: p.name });
  out.personas.push({ name: p.name, keep: p.keepSubs, kept: split.kept, n_let_go: split.letGo.length, result: r });
}
const sweepP = personas[4];
for (const lambda of [0, 0.25, 0.5, 0.75, 1]) {
  const r = computeMost(splitSession(sweepP.exposures, 300), ctx, { lambda, seed: sweepP.name });
  out.lambda_sweep.push({ lambda, persona: sweepP.name, most_image_id: r.most_image_id, most_score: r.most_score, runnerups: r.most_runnerups });
}
mkdirSync(join(ROOT, 'analysis', 'out'), { recursive: true });
writeFileSync(join(ROOT, 'analysis', 'out', 'simulated_mosts.json'), JSON.stringify(out, null, 1));
console.log(`wrote analysis/out/simulated_mosts.json · ${out.personas.length} personas · found pool: ${[...pool.values()].filter((p) => p === 'found').length}`);
for (const p of out.personas) console.log(`  ${p.name.padEnd(30)} kept ${String(p.kept.length).padStart(2)} · most ${p.result?.most_image_id} · ${p.result?.most_composite?.n_fragments} fragments of ${p.result?.most_composite?.images.length} images · ${p.result?.mode}`);
