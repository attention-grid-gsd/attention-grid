import { test } from 'node:test';
import assert from 'node:assert/strict';
import { youStatements, roomStatements, pickStatement, lossEvent, endEvents, secs, int } from './roomStatements.js';
import { imageLabel, shortLabel, isIdLike, dateLabel } from './imageLabel.js';
import { md5 } from './md5.js';
import { createHash } from 'node:crypto';

const you = {
  active: true, elapsedMs: 45000, lost: 12, lostUnseen: 7,
  dwellBy: { art_historic: 6000, news: 2000, ads: 0 }, shownBy: { art_historic: 5, news: 5, ads: 4 },
  sinceLookBy: { ads: 32000, news: 5000 },
  longest: { img: { title: 'Judith Slaying Holofernes, plate six', date: '1564' }, ms: 4230 },
  index: { art_historic: 1.6, news: 0.6, ads: 0 },
};
const room = { sessions: 5, keptTotal: 80, lostTotal: 1234, neverLooked: 420, index: { art_historic: 1.5, news: 0.7, ads: 0.95, art_modern: 1 }, worstCluster: { label: 'NEWSPAPER PAGE · HEADLINE' }, avgMs: 412 };

test('formats', () => {
  assert.equal(int(1234), '1,234');
  assert.equal(secs(4230), '4.2');
  assert.equal(secs(12340), '12');
  assert.equal(secs(400), '0.4');
});

test('YOU statements follow their conditions', () => {
  const s = Object.fromEntries(youStatements(you, room).map((x) => [x.id, x.text]));
  assert.equal(s['you-lost'], 'YOU HAVE LET 12 IMAGES DISAPPEAR.');
  assert.equal(s['you-ratio'], 'YOU LOOKED AT HISTORIC ART 3.0× LONGER THAN AT NEWSPAPERS.');
  assert.equal(s['you-since'], "YOU HAVEN'T LOOKED AT ADS IN 32 SECONDS.");
  assert.equal(s['you-unseen'], '7 IMAGES LEFT WITHOUT A SINGLE GLANCE.');
  assert.equal(s['you-longest'], 'YOU KEPT JUDITH SLAYING HOLOFERNES, 1564, ALIVE FOR 4.2 SECONDS.');
  assert.ok(!s['you-like'] && !s['you-unlike']);   // mean difference 0.37: neither
  assert.deepEqual(youStatements({ ...you, elapsedMs: 20000 }, room), []);   // under 30 s
  assert.deepEqual(youStatements({ ...you, active: false }, room), []);
  const close = youStatements({ ...you, dwellBy: { a: 1100, b: 1000 }, shownBy: { a: 1, b: 1 } }, room).map((x) => x.id);
  assert.ok(!close.includes('you-ratio'));   // under 20 %
  const like = youStatements({ ...you, index: { art_historic: 1.5, news: 0.7 } }, room).map((x) => x.id);
  assert.ok(like.includes('you-like'));
});

test('THE ROOM statements follow their conditions', () => {
  const s = Object.fromEntries(roomStatements(room).map((x) => [x.id, x.text]));
  assert.equal(s['room-lost'], 'TOGETHER, WE HAVE FORGOTTEN 1,234 IMAGES.');
  assert.equal(s['room-never'], '420 IMAGES HAVE NEVER BEEN LOOKED AT.');
  assert.equal(s['room-more'], 'HISTORIC ART HOLDS 50% MORE ATTENTION THAN ITS SHARE.');
  assert.equal(s['room-less'], 'NEWSPAPERS GET 30% LESS ATTENTION THAN THEIR SHARE.');
  assert.equal(s['room-ignored'], 'THE MOST IGNORED: NEWSPAPER PAGE · HEADLINE.');
  assert.equal(s['room-average'], 'THE AVERAGE IMAGE GETS 0.4 SECONDS.');
  assert.deepEqual(roomStatements({ ...room, sessions: 2 }), []);
});

test('events', () => {
  assert.equal(lossEvent(25).text, '25 GONE.');
  assert.deepEqual(endEvents({ kept: 6, lost: 40 }, room).map((x) => x.text), ['YOU KEPT 6. YOU LOST 40.', 'THE ROOM KEPT 80. THE ROOM LOST 1,234.']);
});

test('rotation alternates and does not repeat within 60 s', () => {
  const Y = [{ id: 'y1', who: 'YOU' }], R = [{ id: 'r1', who: 'THE ROOM' }, { id: 'r2', who: 'THE ROOM' }];
  assert.equal(pickStatement({ you: Y, room: R, lastWho: 'YOU', now: 0 }).id, 'r1');
  assert.equal(pickStatement({ you: Y, room: R, lastWho: 'THE ROOM', now: 0 }).id, 'y1');
  const last = new Map([['y1', 0], ['r1', 0]]);
  assert.equal(pickStatement({ you: Y, room: R, lastWho: 'THE ROOM', lastShown: last, now: 10000 }).id, 'r2');
  assert.equal(pickStatement({ you: Y, room: [R[0]], lastShown: last, now: 10000 }), null);
});

test('image labels never show raw ids', () => {
  assert.ok(isIdLike('wikiart_17_1054'));
  assert.ok(!isIdLike('Saint George'));
  assert.equal(imageLabel({ title: 'wikiart_17_1054', style: 'Art_Nouveau' }), 'Untitled — Art Nouveau');
  assert.equal(imageLabel({ creator: 'henri-de-toulouse-lautrec', style: 'Art_Nouveau' }), 'Henri de Toulouse Lautrec — Art Nouveau');
  assert.equal(imageLabel({ creator: 'Supples_diapers_and_wipes', style: 'diapers_and_wipes' }), 'Supples Diapers and Wipes');
  assert.equal(imageLabel({ creator: 'www.aljazeera.com' }), 'aljazeera.com');
  assert.equal(shortLabel({ title: 'Judith Slaying Holofernes, plate six' }), 'Judith Slaying Holofernes');
  assert.equal(dateLabel({ date: '2026-12-12' }), 'DEC 12, 2026');
});

test('md5 matches node', () => {
  for (const s of ['', 'abc', '0b3c6b8e-2f7a-4a8e-9d1c-1f2e3d4c5b6a', 'é'.repeat(70)]) {
    assert.equal(md5(s), createHash('md5').update(s).digest('hex'));
  }
});

import { withinStatements, kindPhrase } from './roomStatements.js';
test('within-category statements', () => {
  const kinds = {
    news: { disaster: { shown: 20, dwell: 40000, zero: 4 }, sports: { shown: 20, dwell: 8000, zero: 15 }, politics: { shown: 20, dwell: 10000, zero: 8 } },
    ads: { food: { shown: 12, dwell: 3000, zero: 5 }, travel: { shown: 5, dwell: 0, zero: 5 } },
  };
  const s = Object.fromEntries(withinStatements(kinds).map((x) => [x.id, x.text]));
  assert.equal(s['room-look-news'], 'WE LOOK AT NEWS ABOUT DISASTER 4.4× LONGER THAN AT OTHER NEWS.');
  assert.equal(s['room-ignore-news'], 'WE IGNORE NEWS ABOUT SPORTS: 75% LEFT WITHOUT A GLANCE.');
  assert.ok(!s['room-look-ads']);   // travel has under 10 appearances, so food has no "rest" to compare with
  const y = Object.fromEntries(withinStatements(kinds, { who: 'YOU', minN: 3 }).map((x) => [x.id, x.text]));
  assert.equal(y['you-ignore-ads'], 'YOU NEVER LOOKED AT 5 OF THE ADS FOR TRAVEL.');
  assert.equal(kindPhrase('art_historic', 'print'), 'historic prints');
});
