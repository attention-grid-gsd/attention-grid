import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from './most.js';
import { makePairs, trainRankNet, pairAccuracy, drawnTo } from './ranknet.js';

const V = (...a) => normalize(Float32Array.from(a));
// "red" images are kept, "blue" ones fade: the model should learn red > blue and rank unseen reds first.
const vectors = new Map();
const items = [];
for (let i = 0; i < 20; i++) {
  vectors.set(`r${i}`, V(1, (i % 5) / 10, 0.1)); items.push({ id: `r${i}`, kept: true });
  vectors.set(`b${i}`, V(0.1, (i % 5) / 10, 1)); items.push({ id: `b${i}`, kept: false });
}
vectors.set('new_red', V(0.9, 0.2, 0)); vectors.set('new_blue', V(0, 0.2, 0.9));

test('RankNet learns which of two images is kept, and ranks unseen images', () => {
  const pairs = makePairs(items, vectors);
  assert.equal(pairs.length, 400);
  const w = trainRankNet(pairs, vectors);
  assert.equal(pairAccuracy(w, pairs, vectors), 1);
  const r = drawnTo(items, vectors, ['new_blue', 'new_red'], { n: 2 });
  assert.equal(r.top[0].id, 'new_red');
});

test('pairs stay within a zone', () => {
  const zoneOf = (id) => (id.startsWith('r') ? 'text' : 'visual');
  assert.equal(makePairs(items, vectors, { zoneOf }).length, 0);
});
