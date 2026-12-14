// Run with: npm test   (node's built-in test runner, no dependencies)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitSession, splitRoom, targetVector, foundCandidates, rankImages, madeOf, mmrSelect,
  layoutComposite, computeMost, seededRandom, normalize, roomHistory, computeRoomMost,
} from './most.js';

// Tiny 3-D world: x = "art", y = "news", z = "ads"
const V = (...a) => normalize(Float32Array.from(a));
const vectors = new Map([
  ['art1', V(1, 0.1, 0)], ['art2', V(0.9, 0.2, 0.1)], ['news1', V(0, 1, 0.1)], ['news2', V(0.1, 0.9, 0)],
  ['ad1', V(0, 0.1, 1)], ['found_art', V(1, 0, 0)], ['found_news', V(0, 1, 0)], ['found_ad', V(0, 0, 1)],
]);
const pool = new Map([...vectors.keys()].map((id) => [id, id.startsWith('found') ? 'found' : 'grid']));

const exposures = [
  { image_id: 'art1', total_dwell_ms: 4000, outcome: 'faded' },
  { image_id: 'art2', total_dwell_ms: 1000, outcome: 'session_end' },
  { image_id: 'news1', total_dwell_ms: 0, outcome: 'faded' },
  { image_id: 'news2', total_dwell_ms: 100, outcome: 'faded' },
  { image_id: 'ad1', total_dwell_ms: 0, outcome: 'session_end' },   // not faded, so not "let go"
];

test('splitSession separates kept (dwell-weighted) from let go (faded below threshold)', () => {
  const s = splitSession(exposures, 300);
  assert.deepEqual(s.kept, [{ id: 'art1', w: 4000 }, { id: 'art2', w: 1000 }]);
  assert.deepEqual(s.letGo, ['news1', 'news2']);
  assert.equal(s.shown.size, 5);
});

test('target vector points toward what was kept and away from what was let go', () => {
  const { v, mode } = targetVector(splitSession(exposures, 300), vectors, 0.5);
  assert.equal(mode, 'contrast');
  assert.ok(v[0] > 0.8, 'mostly "art"');
  assert.ok(v[1] < 0, 'pushed away from "news"');
  assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-5, 'unit length');
});

test('nothing kept → v = −l ("you let everything go")', () => {
  const { v, mode } = targetVector({ kept: [], letGo: ['news1'] }, vectors, 0.5);
  assert.equal(mode, 'let-go');
  assert.ok(v[1] < -0.9);
});

test('found most comes from the found pool; made-of ranks kept images by dwell × cosine', () => {
  const split = splitSession(exposures, 300);
  const cands = foundCandidates(pool, split.shown);
  assert.deepEqual(cands.sort(), ['found_ad', 'found_art', 'found_news']);
  const { v } = targetVector(split, vectors, 0.5);
  const ranked = rankImages(v, cands, vectors, 5);
  assert.equal(ranked[0].id, 'found_art');
  const m = madeOf(split.kept, 'found_art', vectors, 3);
  assert.equal(m[0].id, 'art1');
});

test('without a found pool, candidates are grid images not shown this session (or all, if < 10)', () => {
  const gridOnly = new Map([...pool].filter(([, p]) => p === 'grid'));
  assert.equal(foundCandidates(gridOnly, new Set(['art1'])).length, 5);   // fewer than 10 unseen → all
});

test('MMR avoids picking near-duplicates', () => {
  const f = new Map([['a#0', V(1, 0, 0)], ['a#1', V(0.999, 0.01, 0)], ['b#0', V(0.7, 0.7, 0)]]);
  const v = V(1, 0.35, 0);
  const ids = mmrSelect(['a#0', 'a#1', 'b#0'], f, v, 2, 0.3).map((p) => p.id);
  assert.ok(ids.includes('b#0'), 'the different fragment is chosen');
  assert.ok(!(ids.includes('a#0') && ids.includes('a#1')), 'not both near-duplicates');
  // with no redundancy penalty, pure relevance picks the two duplicates
  const plain = mmrSelect(['a#0', 'a#1', 'b#0'], f, v, 2, 0).map((p) => p.id).sort();
  assert.deepEqual(plain, ['a#0', 'a#1']);
});

test('layout is deterministic per seed; best fragment is biggest, central and on top', () => {
  const frags = new Map([['a#0', { bbox: [0, 0, 0.5, 0.5] }], ['b#0', { bbox: [0, 0, 0.5, 0.5] }], ['c#0', { bbox: [0, 0, 0.5, 0.5] }]]);
  const picked = [{ id: 'b#0', score: 0.2 }, { id: 'a#0', score: 0.3 }, { id: 'c#0', score: 0.1 }];
  const L1 = layoutComposite(picked, frags, 'session-1');
  const L2 = layoutComposite(picked, frags, 'session-1');
  const L3 = layoutComposite(picked, frags, 'session-2');
  assert.deepEqual(L1, L2);
  assert.notDeepEqual(L1, L3);
  const top = L1.find((i) => i.fragment_id === 'a#0');
  assert.equal(top.z, 3);
  assert.ok(L1.every((i) => i.scale <= top.scale));
  const d = (i) => Math.hypot(i.x - 540, i.y - 540);
  assert.ok(L1.every((i) => d(top) <= d(i) + 1e-9));
});

test('computeMost returns a full, saveable result with a composite recipe', () => {
  const fragVectors = new Map([...vectors].filter(([id]) => !id.startsWith('found')).map(([id, v]) => [`${id}#0`, v]));
  const fragments = new Map([...fragVectors.keys()].map((id) => [id, { id, image: id.split('#')[0], bbox: [0.1, 0.1, 0.5, 0.4] }]));
  const byImage = new Map([...fragments.values()].map((f) => [f.image, [f]]));
  const r = computeMost(splitSession(exposures, 300), { imageVectors: vectors, pool, fragVectors, fragments, byImage, fragmentsVersion: 'seg-v1' }, { seed: 'abc' });
  assert.equal(r.most_image_id, 'found_art');
  assert.equal(r.most_version, 'clip-b32-seg-v1');
  assert.ok(r.most_composite.items.length >= 1);
  for (const it of r.most_composite.items) for (const k of ['fragment_id', 'x', 'y', 'scale', 'rotation', 'z']) assert.ok(k in it);
});

test('room: dwell summed across sessions; history every N sessions', () => {
  const rows = [];
  for (let s = 0; s < 25; s++) {
    rows.push({ session_key: `s${s}`, started_at: `2026-12-${String(10 + (s % 10)).padStart(2, '0')}T00:00:${String(s).padStart(2, '0')}Z`, image_id: 'art1', total_dwell_ms: 900, attended: true });
    rows.push({ session_key: `s${s}`, started_at: rows.at(-1).started_at, image_id: 'news1', total_dwell_ms: 0, attended: false });
  }
  const split = splitRoom(rows);
  assert.deepEqual(split.kept, [{ id: 'art1', w: 22500 }]);
  const ctx = { imageVectors: vectors, pool };
  const h = roomHistory(rows, ctx, { step: 10, compute: computeRoomMost });
  assert.deepEqual(h.map((x) => x.n), [10, 20]);
  assert.equal(h[0].result.most_image_id, 'found_art');
});

test('seeded random is stable', () => {
  const a = seededRandom('x'), b = seededRandom('x');
  assert.equal(a(), b());
});
