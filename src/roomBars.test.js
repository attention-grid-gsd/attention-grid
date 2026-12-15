import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barStats } from './roomBars.js';

const sub = { a1: 'news', a2: 'news', b1: 'ads', b2: 'ads', x: 'other' };
const kind = { a1: 'sports', a2: 'disaster', b1: 'food', b2: 'food' };
const row = (s, id, d) => ({ session_key: s, image_id: id, total_dwell_ms: d, attended: d > 0 });

test('survival, index and kinds per category', () => {
  const rows = [row('s1', 'a1', 300), row('s1', 'a2', 0), row('s1', 'b1', 100), row('s1', 'b2', 0), row('s2', 'a1', 600), row('s2', 'x', 50)];
  const r = barStats(rows, { subOf: (id) => sub[id], kindOf: (id) => kind[id], minShown: 1 });
  assert.equal(r.shown, 5);            // the unknown category is left out
  assert.equal(r.sessions, 2);
  assert.equal(r.cats.news.survival, 2 / 3);
  assert.equal(r.cats.ads.survival, 1 / 2);
  // news: 900 of 1000 ms over 3 of 5 appearances
  assert.ok(Math.abs(r.cats.news.index - (0.9 / 0.6)) < 1e-9);
  assert.deepEqual(r.cats.news.kinds.map((k) => k.kind), ['sports', 'disaster']);
  assert.equal(r.cats.ads.kinds[0].n, 2);
  assert.equal(r.cats.art_modern.shown, 0);
  assert.equal(r.cats.art_modern.index, 0);
});

test('kinds seen too rarely are left out, at most `top` are kept', () => {
  const rows = [row('s', 'a1', 10), row('s', 'a1', 10), row('s', 'a2', 0)];
  const r = barStats(rows, { subOf: (id) => sub[id], kindOf: (id) => kind[id], minShown: 2, top: 1 });
  assert.deepEqual(r.cats.news.kinds.map((k) => k.kind), ['sports']);
  assert.deepEqual(barStats([], { subOf: () => 'news' }).cats.news.kinds, []);
});
