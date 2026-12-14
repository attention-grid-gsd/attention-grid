// /all: the room, live. Two stages, each with a full-screen button, plus one full screen with both side
// by side (for projecting). Neither ever stands still, and neither goes back to the original map
// unless the page is reloaded (or, for the map, "revert to original map" is pressed):
//   the map         the t-SNE mosaic → the room's map, then on through the room's maps as the sessions
//                   came in (after 1 session, 2, …, now), and round again from the first of those
//   the composite   the t-SNE mosaic → cut straight into the room's composite, then from composite to
//                   composite through the same steps
// Every `intervalS` seconds they check for new sessions; when there are some, both move on from where
// they are. The gallery below shows the room's map and composite after every session.
import {
  loadAtlas, Stage, stageFrame, mapPose, shufflePose, withMost, prepareCollage, preCollagePose,
  collagePose, finishedPose, swapCollagePose, drawStill, stillFigure, preloadHires,
} from './atlasStage.js';
import { loadImage } from './composite.js';
import { fetchAll, loadMostContext, allImagesById, imageUrl } from './mostView.js';
import { splitRoom, computeRoomMost } from './most.js';

const MAP_STEPS = 8;   // at most this many variations in the map's loop
const CUT_STEPS = 6;   // … and in the composite's

// Sessions in start order → key → index.
function sessionOrder(rows) {
  const seen = new Map();
  for (const r of rows) if (!seen.has(r.session_key)) seen.set(r.session_key, r.started_at);
  const list = [...seen].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return { list, index: new Map(list.map(([k], i) => [k, i])) };
}

// Up to `m` of the steps 1…n, evenly spread, always ending with n.
function pick(n, m) {
  if (n <= m) return Array.from({ length: n }, (_, i) => i + 1);
  const out = new Set();
  for (let i = 0; i < m; i++) out.add(Math.max(1, Math.round(((i + 1) / m) * n)));
  return [...out];
}

const plural = (n) => `${n} session${n === 1 ? '' : 's'}`;

export async function roomLive(mapEl, cutEl, {
  supabase, images, includeTest, lambda, intervalS = 20, textEl = null, galleryEl = null, pairButton = null,
}) {
  const [A, ctx, all] = await Promise.all([loadAtlas(), loadMostContext(), allImagesById(images)]);
  if (!A || !ctx) { mapEl.hidden = true; cutEl.hidden = true; return; }
  const srcFor = (id) => imageUrl(all[id] || { file: '' });
  const fm = stageFrame(mapEl, { label: "the room's map" });
  const fc = stageFrame(cutEl, { label: "the room's composite" });
  const mapStage = new Stage(fm.canvas, A, { title: 'The room · live', srcFor });
  const cutStage = new Stage(fc.canvas, A, { title: 'The room · live', srcFor });
  const map = mapPose(A);

  // "revert to original map": holds the mosaic until pressed again (then the live map carries on).
  let reverted = false, mapSeq = null;
  const revert = document.createElement('button');
  revert.type = 'button'; revert.className = 'link'; revert.textContent = 'revert to original map';
  mapEl.querySelector('.stage-tools').append(' · ', revert);
  revert.onclick = () => {
    reverted = !reverted;
    revert.textContent = reverted ? 'back to the live map' : 'revert to original map';
    if (reverted) mapStage.play([{ pose: mapStage.snapshot(), hold: 0 }, { pose: { ...map, caption: 'the original map: 1,000 images, placed by what CLIP sees in them' }, dur: 2.5, hold: Infinity }]);
    else if (mapSeq) playMap(mapSeq, true);
  };

  // Both stages side by side in one full screen.
  if (pairButton) {
    const pair = mapEl.closest('.stage-pair');
    pairButton.onclick = () => (pair.requestFullscreen?.() || pair.webkitRequestFullscreen?.());
    const exit = document.createElement('button');
    exit.type = 'button'; exit.className = 'stage-exit pair-exit'; exit.textContent = 'Exit full screen';
    exit.onclick = () => document.exitFullscreen?.();
    pair.append(exit);
  }

  // Until there is data: the mosaic → a reshuffle around a random image, and on to others.
  {
    const ids = A.items.map((i) => i.id);
    const sh = (k) => shufflePose(A, { vec: ctx.imageVectors.get(ids[(k * 7919) % ids.length]), vectors: ctx.imageVectors, caption: 'waiting for visitors' });
    const a = sh(1), b = sh(2);
    const seq = [{ pose: map, hold: 2 }, { pose: a, dur: 3.5, hold: 3 }, { pose: b, dur: 3.5, hold: 3 }, { pose: a, dur: 3.5, hold: 0 }];
    mapStage.play(seq, { loop: true, loopFrom: 1 }); cutStage.play(seq, { loop: true, loopFrom: 1 });
  }

  // Per step n (the first n sessions): the room's most and its map pose. Cached; recomputed only if the
  // n-th session changes.
  const steps = new Map();   // n → {key, result, pose, kept, date, colP}
  function step(rows, order, n) {
    const key = order.list[n - 1][0];
    const have = steps.get(n);
    if (have?.key === key) return have;
    const sub = rows.filter((r) => order.index.get(r.session_key) < n);
    const result = computeRoomMost(sub, ctx, { lambda, seed: `room-${n}` });
    const split = splitRoom(sub, { zoneOf: ctx.zoneOf });
    const kept = new Map(split.kept.map((k) => [k.id, k.w]));
    const letGo = new Set(split.letGo.filter((id) => !kept.has(id)));
    const pose = result && shufflePose(A, { vec: ctx.imageVectors.get(result.most_image_id), vectors: ctx.imageVectors, kept, letGo, caption: `the room's map after ${plural(n)}` });
    const s = { key, n, result, pose, kept, date: order.list[n - 1][1], col: null };
    s.colP = () => (s.col ||= result ? prepareCollage(result.most_composite, srcFor) : Promise.resolve(null));
    steps.set(n, s);
    return s;
  }

  function playMap(seq, fromNow) {
    mapSeq = seq;
    if (reverted) return;
    const head = [{ pose: mapStage.snapshot(), hold: 0 }];
    if (!fromNow) head.push({ pose: map, dur: 1.2, hold: 1.2 });   // the first time: from the original map
    mapStage.play([...head, ...seq, { ...seq[0], dur: 3, hold: 0 }], { loop: true, loopFrom: head.length });
  }

  let lastSig = null, busy = false, first = true;
  const update = async () => {
    if (busy) return;
    busy = true;
    try {
      const rows = await fetchAll(supabase, 'v_most_exposures', { includeTest, order: [['started_at', true], ['session_key', true], ['image_id', true]] });
      const order = sessionOrder(rows);
      const n = order.list.length;
      const sig = `${rows.length}:${n}`;
      if (sig === lastSig || !n) return;
      lastSig = sig;
      if (textEl) import('./summaryText.js').then((T) => T.roomSummary(textEl, rows, images)).catch(() => {});

      // The map: through the room's maps over time, the latest with the room's most.
      const mapSteps = pick(n, MAP_STEPS).map((k) => step(rows, order, k)).filter((s) => s.pose);
      if (!mapSteps.length) return;
      const now = mapSteps[mapSteps.length - 1];
      const mostImg = await loadImage(srcFor(now.result.most_image_id));
      const nowPose = withMost({ ...now.pose, caption: `the room now · ${plural(n)}` }, mostImg, `the room's most · ${plural(n)}`);
      await preloadHires([...now.kept].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id]) => id), srcFor);
      playMap([
        ...mapSteps.slice(0, -1).map((s) => ({ pose: s.pose, dur: 3, hold: 1.5 })),
        { pose: { ...now.pose, caption: `the room now · ${plural(n)}` }, dur: 3, hold: 2 },
        { pose: nowPose, dur: 0.8, hold: 5 },
      ], !first);

      // The composite: straight from the map into the first composite, then composite to composite.
      const cuts = [];
      for (const k of pick(n, CUT_STEPS)) {
        const s = step(rows, order, k);
        const col = await s.colP();
        if (col) cuts.push({ s, col });
      }
      if (cuts.length) {
        // The first time from the original map; later from wherever the stage is (a composite).
        const seq = [{ pose: cutStage.snapshot(), hold: 0 }];
        if (first) seq.push({ pose: map, dur: 1.2, hold: 1.2 });
        let prev = first ? null : seq[0].pose, loopFrom = 0;
        const add = (c, i, label) => {
          const pre = prev ? swapCollagePose(prev, c.col, i + 1) : preCollagePose(map, c.col);
          const co = collagePose(pre, c.col, label);
          const fin = finishedPose(co, c.col, label);
          seq.push({ pose: pre, dur: prev ? 0.8 : 0.6, hold: 0 }, { pose: co, dur: 3, hold: 0.4 }, { pose: fin, dur: 1, hold: c.s.n === n ? 7 : 3.5 });
          prev = fin;
        };
        cuts.forEach((c, i) => {
          add(c, i, c.s.n === n ? `the room's composite now · ${plural(n)}` : `the room's composite after ${plural(c.s.n)}`);
          if (i === 0) loopFrom = seq.length - 1;
        });
        // … and round again: from the last composite into the first (never back to the map).
        if (cuts.length > 1) add(cuts[0], cuts.length, `the room's composite after ${plural(cuts[0].s.n)}`);
        cutStage.play(seq, { loop: true, loopFrom: cuts.length > 1 ? loopFrom : seq.length - 1 });
      }
      first = false;
      renderGallery(rows, order).catch((e) => console.warn('room gallery:', e));
    } catch (e) {
      console.warn('room live:', e);
    } finally { busy = false; }
  };

  // The gallery: the room's map and composite after every session, oldest first, in one scrolling strip.
  const cards = new Map();   // n → {key, el}
  let galleryBusy = false;
  async function renderGallery(rows, order) {
    if (!galleryEl || galleryBusy) return;
    galleryBusy = true;
    try {
      const n = order.list.length;
      let strip = galleryEl.querySelector('.timeline');
      if (!strip) { strip = document.createElement('div'); strip.className = 'timeline'; galleryEl.append(strip); }
      for (let k = 1; k <= n; k++) {
        const s = step(rows, order, k);
        if (cards.get(k)?.key === s.key || !s.pose) continue;
        const date = s.date ? new Date(s.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
        const el = document.createElement('article');
        el.className = 'moment';
        el.innerHTML = `<p class="moment-n">${plural(k)}${date ? ` · ${date}` : ''}</p>`;
        el.append(stillFigure(drawStill(A, s.pose, { size: 360, srcFor }), 'map', `room-map-${k}.png`));
        const col = await s.colP();
        if (col) el.append(stillFigure(col.canvas, 'composite', `room-composite-${k}.png`));
        const old = cards.get(k)?.el;
        if (old) old.replaceWith(el);
        else strip.append(el);
        cards.set(k, { key: s.key, el });
        if (k % 4 === 0) await new Promise((r) => setTimeout(r));   // let the stages breathe
      }
      for (const [k, c] of cards) if (k > n) { c.el.remove(); cards.delete(k); }
      if (!strip.dataset.scrolled) { strip.scrollLeft = strip.scrollWidth; strip.dataset.scrolled = '1'; }
    } finally { galleryBusy = false; }
  }

  await update();
  setInterval(update, intervalS * 1000);
}
