// /all: the room, live. Two stages, each with a full-screen button, plus one full screen with both side
// by side (for projecting). They play the sessions in order, in step: at any moment both show the room
// after the same session (1, 2, 3, … now), with the same caption, so the two can be compared and the
// progression read. Then round again from session 1 (never back to the original map unless the page is
// reloaded or "revert to original map" is pressed). Every `intervalS` seconds they check for new
// sessions; when one comes in, both fast-forward (a time lapse) from the session they are on to the new
// one, hold it, then the round continues. The gallery below shows the room
// after every 5 sessions, and now.
import {
  loadAtlas, Stage, stageFrame, mapPose, shufflePose, withMost, prepareCollage, preCollagePose,
  collagePose, finishedPose, swapCollagePose, drawStill, stillFigure, preloadHires,
} from './atlasStage.js';
import { loadImage } from './composite.js';
import { fetchAll, loadMostContext, allImagesById, imageUrl } from './mostView.js';
import { splitRoom, computeRoomMost } from './most.js';

const MOVE = 2.5;        // seconds per session: 2.5 s moving …
const HOLD = 1.5;        // … then 1.5 s held
const FF_MOVE = 0.4;     // fast forward to a new session: 0.4 s per session …
const FF_MAX = 25;       // … at most 25 steps (more are sampled evenly), so about 10 s at most
const GALLERY_EVERY = 5; // the gallery: the room after every 5th session, and now

// Sessions in start order → key → index.
function sessionOrder(rows) {
  const seen = new Map();
  for (const r of rows) if (!seen.has(r.session_key)) seen.set(r.session_key, r.started_at);
  const list = [...seen].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return { list, index: new Map(list.map(([k], i) => [k, i])) };
}

const plural = (n) => `${n} session${n === 1 ? '' : 's'}`;

export async function roomLive(mapEl, cutEl, {
  supabase, images, includeTest, lambda, intervalS = 20, textEl = null, galleryEl = null, pairButton = null,
  rowsSource = null,   // /room: its own rows (polled, plus the live visitor) instead of reading the view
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
  let reverted = false, mapSeqNow = null, cutSteps = [];
  const revert = document.createElement('button');
  revert.type = 'button'; revert.className = 'link'; revert.textContent = 'revert to original map';
  mapEl.querySelector('.stage-tools').append(' · ', revert);
  revert.onclick = () => {
    reverted = !reverted;
    revert.textContent = reverted ? 'back to the live map' : 'revert to original map';
    if (reverted) mapStage.play([{ pose: mapStage.snapshot(), hold: 0 }, { pose: { ...map, caption: 'the original map: 1,000 images, placed by what CLIP sees in them' }, dur: 2.5, hold: Infinity }]);
    else if (mapSeqNow) {
      // back in step with the composite: same clock, from the current frame
      const t0 = cutStage.t0;
      mapStage.play(mapSeqNow.seq, mapSeqNow.opts);
      mapStage.t0 = t0;
    }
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
    const pose = result && shufflePose(A, { vec: ctx.imageVectors.get(result.most_image_id), vectors: ctx.imageVectors, kept, letGo, caption: '' });
    const s = { key, n, result, pose, kept, date: order.list[n - 1][1], col: null };
    s.colP = () => (s.col ||= result ? prepareCollage(result.most_composite, srcFor, { pixelRatio: 0.6 }) : Promise.resolve(null));
    steps.set(n, s);
    return s;
  }

  let lastSig = null, busy = false, first = true, lastRows = [], lastOrder = null;
  const update = async () => {
    if (busy) return;
    busy = true;
    try {
      const rows = rowsSource ? await rowsSource() : await fetchAll(supabase, 'v_most_exposures', { includeTest, order: [['started_at', true], ['session_key', true], ['image_id', true]] });
      const order = sessionOrder(rows);
      const n = order.list.length;
      const sig = `${rows.length}:${n}`;
      if (sig === lastSig || !n) return;
      lastSig = sig;
      lastRows = rows; lastOrder = order;
      if (textEl) import('./summaryText.js').then((T) => T.roomSummary(textEl, rows, images)).catch(() => {});

      // Every session, in order, both stages in step. The first time: from the original map, then the
      // round from session 1. After a new session: a time lapse from the session on screen to the new
      // one, held, then the round from session 1.
      const all = [];
      for (let k = 1; k <= n; k++) {
        const st = step(rows, order, k);
        if (!st.pose) continue;
        all.push({ st, col: await st.colP() });
      }
      if (!all.length) return;
      const last = all[all.length - 1];
      const mostImg = await loadImage(srcFor(last.st.result.most_image_id));
      await preloadHires([...last.st.kept].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id]) => id), srcFor);
      const date = (d) => (d ? ` · ${new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '');
      const cap = (st) => (st.n === n ? `now · after session ${st.n} of ${n}${date(st.date)}` : `after session ${st.n} of ${n}${date(st.date)}`);

      // Which session is on screen now (before this update)?
      const curN = first ? 0 : (cutSteps[cutStage.indexNow()] ?? 0);
      let ff = first ? [] : all.filter((x) => x.st.n > curN && x !== last);
      if (ff.length > FF_MAX) ff = ff.filter((_, i) => i % Math.ceil(ff.length / FF_MAX) === 0);

      const mapSeq = [{ pose: mapStage.snapshot(), hold: 0 }];
      const cutSeq = [{ pose: cutStage.snapshot(), hold: 0 }];
      const steps = [null];   // session number per cutSeq entry
      if (first) { mapSeq.push({ pose: map, dur: 1.2, hold: 1.2 }); cutSeq.push({ pose: map, dur: 1.2, hold: 1.2 }); steps.push(0); }
      let prevCut = first ? null : cutSeq[0].pose;
      // One session: `mv` seconds of movement on both stages, then both hold for `hold`.
      const addStep = ({ st, col }, hold, mv = MOVE, ffw = false) => {
        const c = ffw ? `fast forward · session ${st.n} of ${n}${date(st.date)}` : cap(st);
        const pose = st === last.st ? withMost({ ...st.pose, caption: c }, mostImg, c) : { ...st.pose, caption: c };
        mapSeq.push({ pose, dur: mv * 0.8, hold: 0 }, { pose, dur: mv * 0.2, hold });
        if (col) {
          const pre = prevCut ? swapCollagePose(prevCut, col, st.n) : preCollagePose(map, col);
          const co = collagePose(pre, col, c);
          const fin = finishedPose(co, col, c);
          cutSeq.push({ pose: pre, dur: mv * 0.16, hold: 0 }, { pose: co, dur: mv * 0.64, hold: 0 }, { pose: fin, dur: mv * 0.2, hold });
          steps.push(st.n, st.n, st.n);
          prevCut = fin;
        } else {
          cutSeq.push({ pose: cutSeq[cutSeq.length - 1].pose, dur: mv, hold });   // no composite: stay
          steps.push(st.n);
        }
      };
      if (!first) {
        ff.forEach((x) => addStep(x, 0.05, FF_MOVE, true));   // the time lapse
        addStep(last, HOLD + 4);                             // the new session, held
      }
      let mapLoop = 0, cutLoop = 0;
      all.forEach((x, i) => {
        addStep(x, x === last ? HOLD + 3 : HOLD);   // the newest is held a little longer
        if (i === 0) { mapLoop = mapSeq.length - 1; cutLoop = cutSeq.length - 1; }
      });
      // … and round again into session 1 (never the original map); hold 0, so the wrap lands in step.
      if (all.length > 1) addStep(all[0], 0);
      const loopOpts = (i, seq) => ({ loop: true, loopFrom: all.length > 1 ? i : seq.length - 1 });
      cutSteps = steps;
      mapSeqNow = { seq: mapSeq, opts: loopOpts(mapLoop, mapSeq) };
      cutStage.play(cutSeq, loopOpts(cutLoop, cutSeq));
      if (!reverted) { mapStage.play(mapSeq, mapSeqNow.opts); mapStage.t0 = cutStage.t0; }   // one clock for both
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
      const ks = [];
      for (let k = GALLERY_EVERY; k <= n; k += GALLERY_EVERY) ks.push(k);
      if (ks[ks.length - 1] !== n) ks.push(n);   // and now
      for (const k of ks) {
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
        await new Promise((r) => setTimeout(r));   // let the stages breathe
      }
      for (const [k, c] of cards) if (!ks.includes(k)) { c.el.remove(); cards.delete(k); }
      if (!strip.dataset.scrolled) { strip.scrollLeft = strip.scrollWidth; strip.dataset.scrolled = '1'; }
    } finally { galleryBusy = false; }
  }

  await update();
  setInterval(update, intervalS * 1000);
  // Which session both stages are showing now, and the rows of the sessions up to it (for /room's bars).
  return {
    now() {
      if (!lastOrder || first) return null;
      const n = cutSteps[cutStage.indexNow()] ?? 0;
      if (!n) return null;
      const keys = new Set(lastOrder.list.slice(0, n).map(([k]) => k));
      return { n, total: lastOrder.list.length, key: `${lastRows.length}:${n}`, rows: () => lastRows.filter((r) => keys.has(r.session_key)) };
    },
  };
}
