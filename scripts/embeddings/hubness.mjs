// Hub score of every found image: its mean cosine to its 10 nearest grid images (CSLS, Conneau et al.
// 2018). Images close to everything ("hubs") would otherwise be the most for very different people;
// src/most.js subtracts this score when ranking. Writes "hub" into public/embeddings/ids.json.
//   node scripts/embeddings/hubness.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeRows } from '../../src/embeddings.js';
import { dot } from '../../src/most.js';
const P = new URL('../../public/embeddings/', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('ids.json', P), 'utf8'));
const rows = decodeRows(new Int8Array(readFileSync(new URL('vectors.bin', P))), meta.count, meta.dim, meta.scale);
const grid = meta.items.map((it, i) => (it.pool === 'grid' ? rows[i] : null)).filter(Boolean);
meta.items.forEach((it, i) => {
  if (it.pool !== 'found') { delete it.hub; return; }
  const s = grid.map((g) => dot(rows[i], g)).sort((a, b) => b - a);
  it.hub = Math.round((s.slice(0, 10).reduce((a, b) => a + b, 0) / 10) * 1e4) / 1e4;
});
writeFileSync(new URL('ids.json', P), JSON.stringify(meta));
console.log('hub scores for', meta.items.filter((i) => i.hub != null).length, 'found images');
