// A small RankNet in the browser (the linear version of analysis/ranknet.py, which did best there):
// one weight per CLIP dimension, trained so that P(a beats b) = sigmoid(w·x_a − w·x_b) on pairs from
// the data: a kept image beats a faded one shown in the same zone (text with text, pictures with
// pictures). It then scores images nobody was shown (the found pool): "what you might have been drawn to".
// Pure functions: no DOM, so `node --test` can run them.
import { seededRandom, dot } from './most.js';

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

// items: [{id, kept}] (one per appearance or per image); vectors: Map<id, Float32Array>.
// → [[a, b], …] ids, a beats b, at most `maxPairs` (seeded sample).
export function makePairs(items, vectors, { zoneOf = null, maxPairs = 4000, seed = 'rank' } = {}) {
  const zone = (id) => (zoneOf ? zoneOf(id) || 'visual' : 'all');
  const kept = new Map(), faded = new Map();
  for (const it of items) {
    if (!vectors.has(it.id)) continue;
    const m = it.kept ? kept : faded, z = zone(it.id);
    (m.get(z) || m.set(z, []).get(z)).push(it.id);
  }
  const all = [];
  for (const [z, ks] of kept) for (const a of ks) for (const b of faded.get(z) || []) if (a !== b) all.push([a, b]);
  if (all.length <= maxPairs) return all;
  const rnd = seededRandom(seed);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  return all.slice(0, maxPairs);
}

// Full-batch gradient descent with L2. → Float32Array w (or null with too few pairs).
export function trainRankNet(pairs, vectors, { epochs = 80, lr = 2, l2 = 1e-3 } = {}) {
  if (pairs.length < 10) return null;
  const ids = [...new Set(pairs.flat())];
  const X = new Map(ids.map((id) => [id, vectors.get(id)]));
  const dim = X.get(ids[0]).length;
  const w = new Float32Array(dim);
  for (let e = 0; e < epochs; e++) {
    const s = new Map(ids.map((id) => [id, dot(w, X.get(id))]));
    const coef = new Map(ids.map((id) => [id, 0]));
    for (const [a, b] of pairs) {
      const g = sigmoid(s.get(a) - s.get(b)) - 1;   // d loss / d (s_a − s_b)
      coef.set(a, coef.get(a) + g); coef.set(b, coef.get(b) - g);
    }
    const grad = new Float32Array(dim);
    for (const id of ids) { const c = coef.get(id) / pairs.length; if (c) { const x = X.get(id); for (let i = 0; i < dim; i++) grad[i] += c * x[i]; } }
    for (let i = 0; i < dim; i++) w[i] -= lr * (grad[i] + l2 * w[i]);
  }
  return w;
}

// Share of pairs the model orders correctly (0.5 = chance).
export function pairAccuracy(w, pairs, vectors) {
  if (!w || !pairs.length) return null;
  let ok = 0;
  for (const [a, b] of pairs) if (dot(w, vectors.get(a)) > dot(w, vectors.get(b))) ok++;
  return ok / pairs.length;
}

// Train on 80 % of the pairs, test on the other 20 % (split by image, so test images are new to the
// model), then train on everything and rank `candidates`. → {top: [{id, score}], heldOut, nPairs} or null.
export function drawnTo(items, vectors, candidates, { zoneOf = null, n = 6, seed = 'rank', maxPairs = 4000 } = {}) {
  const pairs = makePairs(items, vectors, { zoneOf, maxPairs, seed });
  if (pairs.length < 20) return null;
  const rnd = seededRandom(seed + ':split');
  const testIds = new Set([...new Set(pairs.flat())].filter(() => rnd() < 0.2));
  const train = pairs.filter(([a, b]) => !testIds.has(a) && !testIds.has(b));
  const test = pairs.filter(([a, b]) => testIds.has(a) && testIds.has(b));
  const heldOut = test.length >= 10 ? pairAccuracy(trainRankNet(train, vectors), test, vectors) : null;
  const w = trainRankNet(pairs, vectors);
  if (!w) return null;
  const top = candidates.filter((id) => vectors.has(id)).map((id) => ({ id, score: dot(w, vectors.get(id)) }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, n);
  return { top, heldOut, nPairs: pairs.length, nTest: test.length };
}
