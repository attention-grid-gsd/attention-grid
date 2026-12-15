// Statements for /room, after Jenny Holzer's Truisms: short blunt sentences filled from live data.
// Fixed templates with numbers only (no generated text). Each template has a condition and is
// offered only when the data meets it. Pure functions: tested in roomStatements.test.js.

import { shortLabel, dateLabel } from './imageLabel.js';

export const YOU_MIN_MS = 30000;      // a visitor needs 30 s of session before YOU statements
export const ROOM_MIN_SESSIONS = 3;   // the room needs 3 sessions before THE ROOM statements
export const MIN_DIFF = 0.2;          // comparisons only when the difference is at least 20 %
export const LOSS_STEPS = [10, 25, 50, 100];

const CAT = {
  ads: { name: 'ADS', plural: true },
  news: { name: 'NEWSPAPERS', plural: true },
  art_historic: { name: 'HISTORIC ART', plural: false },
  art_modern: { name: 'MODERN ART', plural: false },
};
export const catName = (k) => CAT[k]?.name || String(k || '').replace(/_/g, ' ').toUpperCase();
const verb = (k, plural, singular) => (CAT[k]?.plural === false ? singular : plural);

export const int = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
export function secs(ms) {
  const s = Math.round((Number(ms) || 0) / 100) / 10;
  return (s >= 10 ? Math.round(s) : s).toLocaleString('en-US', { maximumFractionDigits: 1 });
}
const plural = (n, one, many) => `${int(n)} ${Math.round(n) === 1 ? one : many}`;
const up = (s) => String(s).toUpperCase();

// you: { active, elapsedMs, lost, lostUnseen, dwellBy, shownBy, sinceLookBy, longest: {img, ms}, index }
// room: { sessions, keptTotal, lostTotal, neverLooked, index, worstCluster: {label, idx}, avgMs }
export function youStatements(you, room) {
  const out = [];
  if (!you?.active || (you.elapsedMs || 0) < YOU_MIN_MS) return out;
  const add = (id, text) => out.push({ id, who: 'YOU', text: up(text) });

  if (you.lost >= 1) add('you-lost', `You have let ${plural(you.lost, 'image', 'images')} disappear.`);

  const cats = Object.keys(you.dwellBy || {}).filter((k) => (you.dwellBy[k] || 0) > 0 && (you.shownBy?.[k] || 0) > 0);
  if (cats.length >= 2) {
    cats.sort((a, b) => you.dwellBy[b] - you.dwellBy[a]);
    const a = cats[0], b = cats[cats.length - 1], r = you.dwellBy[a] / you.dwellBy[b];
    if (r >= 1 + MIN_DIFF) add('you-ratio', `You looked at ${catName(a)} ${r >= 10 ? int(r) : (Math.round(r * 10) / 10).toFixed(1)}× longer than at ${catName(b)}.`);
  }

  const since = Object.entries(you.sinceLookBy || {}).filter(([k, ms]) => ms >= 20000 && (you.shownBy?.[k] || 0) > 0)
    .sort((x, y) => y[1] - x[1]);
  if (since.length) add('you-since', `You haven't looked at ${catName(since[0][0])} in ${int(since[0][1] / 1000)} seconds.`);

  if (you.lostUnseen >= 1) add('you-unseen', `${plural(you.lostUnseen, 'image', 'images')} left without a single glance.`);

  if (you.longest?.img && you.longest.ms >= 1000) {
    const d = dateLabel(you.longest.img);
    add('you-longest', `You kept ${shortLabel(you.longest.img)}${d ? ', ' + d : ''}, alive for ${secs(you.longest.ms)} seconds.`);
  }

  if (room && room.sessions >= ROOM_MIN_SESSIONS) {
    const ks = Object.keys(you.index || {}).filter((k) => you.index[k] != null && room.index?.[k] != null);
    if (ks.length >= 2) {
      const mad = ks.reduce((s, k) => s + Math.abs(you.index[k] - room.index[k]), 0) / ks.length;
      if (mad < 0.15) add('you-like', "Your attention looks like the room's.");
      else if (mad > 0.4) add('you-unlike', "Your attention looks nothing like the room's.");
    }
  }
  return out;
}

export function roomStatements(room) {
  const out = [];
  if (!room || room.sessions < ROOM_MIN_SESSIONS) return out;
  const add = (id, text) => out.push({ id, who: 'THE ROOM', text: up(text) });

  if (room.lostTotal >= 1) add('room-lost', `Together, we have forgotten ${plural(room.lostTotal, 'image', 'images')}.`);
  if (room.neverLooked >= 1) add('room-never', `${plural(room.neverLooked, 'image has', 'images have')} never been looked at.`);

  const idx = Object.entries(room.index || {}).filter(([, v]) => v != null);
  const hi = idx.filter(([, v]) => v > 1 + MIN_DIFF).sort((a, b) => b[1] - a[1])[0];
  if (hi) add('room-more', `${catName(hi[0])} ${verb(hi[0], 'hold', 'holds')} ${int((hi[1] - 1) * 100)}% more attention than ${verb(hi[0], 'their', 'its')} share.`);
  const lo = idx.filter(([, v]) => v < 1 - MIN_DIFF).sort((a, b) => a[1] - b[1])[0];
  if (lo) add('room-less', `${catName(lo[0])} ${verb(lo[0], 'get', 'gets')} ${int((1 - lo[1]) * 100)}% less attention than ${verb(lo[0], 'their', 'its')} share.`);

  if (room.worstCluster?.label) add('room-ignored', `The most ignored: ${room.worstCluster.label}.`);
  if (room.avgMs > 0) add('room-average', `The average image gets ${secs(room.avgMs)} seconds.`);
  return out;
}

export const lossEvent = (n) => ({ id: 'ev-loss-' + n, who: 'YOU', text: `${int(n)} GONE.` });
export function endEvents(you, room) {
  const out = [{ id: 'ev-end-you', who: 'YOU', text: up(`You kept ${int(you.kept)}. You lost ${int(you.lost)}.`) }];
  if (room && room.sessions >= 1) out.push({ id: 'ev-end-room', who: 'THE ROOM', text: up(`The room kept ${int(room.keptTotal)}. The room lost ${int(room.lostTotal)}.`) });
  return out;
}

// The next statement of the rotation: alternate YOU / THE ROOM when both have one, skip templates
// shown in the last 60 s, otherwise the least recently shown first.
export function pickStatement({ you = [], room = [], lastWho = null, lastShown = new Map(), now = 0, repeatMs = 60000 }) {
  const fresh = (list) => list.filter((s) => now - (lastShown.get(s.id) ?? -Infinity) >= repeatMs)
    .sort((a, b) => (lastShown.get(a.id) ?? -Infinity) - (lastShown.get(b.id) ?? -Infinity));
  const Y = fresh(you), R = fresh(room);
  const order = lastWho === 'YOU' ? [R, Y] : [Y, R];
  for (const list of order) if (list.length) return list[0];
  return null;
}

// ---------------------------------------------------------------- within a category (public/cloud/kinds.json)
// News by topic, ads by product, historic art by medium, modern art by style.

const KIND_PLURAL = {
  print: 'prints', 'drawing and watercolor': 'drawings and watercolours', textile: 'textiles', photograph: 'photographs',
  painting: 'paintings', ceramics: 'ceramics', glass: 'glass', metalwork: 'metalwork', sculpture: 'sculpture', furniture: 'furniture',
};
export function kindPhrase(sub, kind) {
  if (sub === 'news') return kind === 'a portrait' ? 'news with a portrait' : `news about ${kind}`;
  if (sub === 'ads') return `ads for ${kind}`;
  if (sub === 'art_historic') return `historic ${KIND_PLURAL[kind] || kind}`;
  return kind;   // modern art: the style itself ("cubism")
}
const OTHER = { news: 'other news', ads: 'other ads', art_historic: 'other historic art', art_modern: 'other modern art' };
const ratioText = (r) => (r >= 10 ? int(r) : (Math.round(r * 10) / 10).toFixed(1));

// kinds: { [sub]: { [kind]: {shown, dwell, zero} } } (zero = appearances with no look at all).
// For each category: the kind looked at longest per appearance against the rest of the category (≥ 1.2×),
// and the kind most often left without a glance (≥ 20 % more often than the rest).
export function withinStatements(kinds, { who = 'THE ROOM', minN = 10 } = {}) {
  const out = [];
  const you = who === 'YOU';
  for (const [sub, byKind] of Object.entries(kinds || {})) {
    const list = Object.entries(byKind).filter(([, t]) => t.shown >= minN);
    const tot = Object.values(byKind).reduce((a, t) => ({ shown: a.shown + t.shown, dwell: a.dwell + t.dwell, zero: a.zero + t.zero }), { shown: 0, dwell: 0, zero: 0 });
    let best = null, worst = null;
    for (const [kind, t] of list) {
      const rest = { shown: tot.shown - t.shown, dwell: tot.dwell - t.dwell, zero: tot.zero - t.zero };
      if (rest.shown < minN) continue;
      const per = t.dwell / t.shown, perRest = rest.dwell / rest.shown;
      if (per > 0 && perRest > 0) {
        const r = per / perRest;
        if (r >= 1 + MIN_DIFF && (!best || r > best.r)) best = { kind, r };
      }
      const z = t.zero / t.shown, zRest = rest.zero / rest.shown;
      if (z >= 0.5 && z >= (1 + MIN_DIFF) * zRest && (!worst || z > worst.z)) worst = { kind, z, n: t.zero };
    }
    if (best) out.push({ id: `${you ? 'you' : 'room'}-look-${sub}`, who, text: up(`${you ? 'You looked' : 'We look'} at ${kindPhrase(sub, best.kind)} ${ratioText(best.r)}× longer than at ${OTHER[sub] || 'the rest'}.`) });
    if (worst) {
      out.push({ id: `${you ? 'you' : 'room'}-ignore-${sub}`, who, text: up(you
        ? `You never looked at ${int(worst.n)} of the ${kindPhrase(sub, worst.kind)}.`
        : `We ignore ${kindPhrase(sub, worst.kind)}: ${int(worst.z * 100)}% left without a glance.`) });
    }
  }
  return out;
}
