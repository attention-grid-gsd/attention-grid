// /all: the room, live. Two stages, each with a full-screen button for projecting, and never still:
//   the map         loops: CLIP map → reshuffled by what the room kept → the room's most → back to the map
//   the composite   loops: reshuffled map → cut into the room's composite → held → back
// Every `intervalS` seconds they check for new sessions; when there are some, both move on from where
// they are to the new arrangement. Under each stage, a history: the room's map and composite as still
// images after every 10 sessions.
import { loadAtlas, Stage, stageFrame, mapPose, shufflePose, withMost, prepareCollage, preCollagePose, collagePose, finishedPose, drawStill, stillFigure, preloadHires } from './atlasStage.js';
import { loadImage } from './composite.js';
import { fetchAll, loadMostContext, allImagesById, imageUrl } from './mostView.js';
import { splitRoom, computeRoomMost, roomHistory } from './most.js';

const STEP = 10;

function roomPoses(A, ctx, rows) {
  const split = splitRoom(rows);
  const kept = new Map(split.kept.map((k) => [k.id, k.w]));
  const letGo = new Set(split.letGo.filter((id) => !kept.has(id)));
  return { split, kept, letGo };
}

export async function roomLive(mapEl, cutEl, { supabase, images, includeTest, lambda, intervalS = 20, textEl = null, mapHistEl = null, cutHistEl = null }) {
  const [A, ctx, all] = await Promise.all([loadAtlas(), loadMostContext(), allImagesById(images)]);
  if (!A || !ctx) { mapEl.hidden = true; cutEl.hidden = true; return; }
  const srcFor = (id) => imageUrl(all[id] || { file: '' });
  const fm = stageFrame(mapEl, { label: "the room's map" });
  const fc = stageFrame(cutEl, { label: "the room's composite" });
  const mapStage = new Stage(fm.canvas, A, { title: 'The room · live', srcFor });
  const cutStage = new Stage(fc.canvas, A, { title: 'The room · live', srcFor });
  const map = mapPose(A);

  // Until there is data: the map breathes between itself and a reshuffle around a random image.
  const idle = () => {
    const ids = A.items.map((i) => i.id);
    const pick = ids[Math.floor(Math.random() * ids.length)];
    const sh = shufflePose(A, { vec: ctx.imageVectors.get(pick), vectors: ctx.imageVectors, caption: 'waiting for visitors' });
    const seq = [{ pose: map, hold: 2 }, { pose: sh, dur: 3.5, hold: 3 }, { pose: map, dur: 3, hold: 0 }];
    mapStage.play(seq, { loop: true }); cutStage.play(seq, { loop: true });
  };
  idle();

  let lastSig = null, busy = false, first = true;
  const update = async () => {
    if (busy) return;
    busy = true;
    try {
      const rows = await fetchAll(supabase, 'v_most_exposures', { includeTest, order: [['started_at', true], ['session_key', true], ['image_id', true]] });
      const n = new Set(rows.map((r) => r.session_key)).size;
      const sig = `${rows.length}:${n}`;
      if (sig === lastSig) return;
      lastSig = sig;
      if (textEl) import('./summaryText.js').then((T) => T.roomSummary(textEl, rows, images));
      const most = rows.length ? computeRoomMost(rows, ctx, { lambda }) : null;
      if (!most) return;
      const { kept, letGo } = roomPoses(A, ctx, rows);
      const label = `${n} session${n === 1 ? '' : 's'}`;
      const sh = shufflePose(A, { vec: ctx.imageVectors.get(most.most_image_id), vectors: ctx.imageVectors, kept, letGo, caption: `reshuffled: what ${label} looked at longest in the centre` });
      const mostImg = await loadImage(srcFor(most.most_image_id));
      const shm = withMost(sh, mostImg, `the room's most · ${label}`);
      const mapBack = { ...map, caption: '1,000 images, placed by what CLIP sees in them' };
      // the map: from where it is → reshuffle → most → back to the map → (loop) reshuffle …
      mapStage.play([
        { pose: first ? map : mapStage.snapshot(), hold: first ? 1.2 : 0 },
        { pose: sh, dur: 3.5, hold: 3 },
        { pose: shm, dur: 0.8, hold: 5 },
        { pose: mapBack, dur: 3, hold: 2.5 },
        { pose: sh, dur: 3.5, hold: 0 },
      ], { loop: true, loopFrom: 1 });
      const col = await prepareCollage(most.most_composite, srcFor);
      if (col) {
        const pre = preCollagePose(sh, col);
        const co = collagePose(pre, col, 'enlarged, cropped and arranged');
        const fin = finishedPose(co, col, `the room's composite · ${label}`);
        // the composite: reshuffle → cut → held → back to the reshuffle → (loop)
        cutStage.play([
          { pose: first ? map : cutStage.snapshot(), hold: first ? 1.2 : 0 },
          { pose: sh, dur: 3, hold: 1.5 },
          { pose: pre, dur: 0.4, hold: 0 },
          { pose: co, dur: 3, hold: 0.4 },
          { pose: fin, dur: 1, hold: 8 },
          { pose: sh, dur: 2.5, hold: 0 },
        ], { loop: true, loopFrom: 1 });
      }
      first = false;
      renderHistory(rows, n).catch((e) => console.warn('room history:', e));
    } catch (e) {
      console.warn('room live:', e);
    } finally { busy = false; }
  };

  // Stills after every 10 sessions (and now). Kept between updates: only new steps are drawn.
  const drawn = new Map();   // n → {mapFig, cutFig}
  async function renderHistory(rows, nNow) {
    if (!mapHistEl && !cutHistEl) return;
    const steps = roomHistory(rows, ctx, { step: STEP, lambda });
    if (!steps.length || steps[steps.length - 1].n !== nNow) {
      const r = computeRoomMost(rows, ctx, { lambda });
      if (r) steps.push({ n: nNow, date: rows[rows.length - 1]?.started_at, result: r, now: true });
    }
    const order = new Map(); { const seen = new Map(); for (const r of rows) if (!seen.has(r.session_key)) seen.set(r.session_key, r.started_at); [...seen].sort((a, b) => (a[1] < b[1] ? -1 : 1)).forEach(([k], i) => order.set(k, i)); }
    for (const s of steps) {
      const key = `${s.n}${s.now ? 'now' : ''}`;
      if (drawn.has(key) || !s.result) continue;
      const sub = rows.filter((r) => order.get(r.session_key) < s.n);
      const { kept, letGo } = roomPoses(A, ctx, sub);
      await preloadHires([...kept].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([id]) => id), srcFor);
      const pose = shufflePose(A, { vec: ctx.imageVectors.get(s.result.most_image_id), vectors: ctx.imageVectors, kept, letGo });
      const date = s.date ? new Date(s.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
      const cap = `${s.now ? 'now · ' : ''}${s.n} sessions${date ? ` · ${date}` : ''}`;
      const mapFig = stillFigure(drawStill(A, pose, { size: 480, srcFor }), cap, `room-map-${s.n}.png`);
      let cutFig = null;
      const col = await prepareCollage(s.result.most_composite, srcFor);
      if (col) cutFig = stillFigure(col.canvas, cap, `room-composite-${s.n}.png`);
      drawn.set(key, { mapFig, cutFig, n: s.n, now: !!s.now });
    }
    // "now" entries that are no longer now go away
    for (const [k, v] of drawn) if (v.now && v.n !== nNow) drawn.delete(k);
    const list = [...drawn.values()].sort((a, b) => b.n - a.n);
    if (mapHistEl) { mapHistEl.innerHTML = ''; list.forEach((v) => mapHistEl.append(v.mapFig)); }
    if (cutHistEl) { cutHistEl.innerHTML = ''; list.forEach((v) => v.cutFig && cutHistEl.append(v.cutFig)); }
  }

  await update();
  setInterval(update, intervalS * 1000);
}
