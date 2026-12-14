// /all: the room, live. Two stages, each with a full-screen button for projecting:
//   the map   all 1,000 images on their CLIP map, reshuffled around the room's most
//   the cut   the same map cut into the room's composite
// Both check for new sessions every `intervalS` seconds and re-shuffle from where they are.
import { loadAtlas, Stage, stageFrame, mapPose, shufflePose, withMost, prepareCollage, preCollagePose, collagePose, finishedPose } from './atlasStage.js';
import { loadImage } from './composite.js';
import { fetchAll, loadMostContext, allImagesById, imageUrl } from './mostView.js';
import { splitRoom, computeRoomMost } from './most.js';

export async function roomLive(mapEl, cutEl, { supabase, images, includeTest, lambda, intervalS = 20 }) {
  const [A, ctx, all] = await Promise.all([loadAtlas(), loadMostContext(), allImagesById(images)]);
  if (!A || !ctx) { mapEl.hidden = true; cutEl.hidden = true; return; }
  const srcFor = (id) => imageUrl(all[id] || { file: '' });
  const fm = stageFrame(mapEl, { label: "the room's map" });
  const fc = stageFrame(cutEl, { label: "the room's composite" });
  const mapStage = new Stage(fm.canvas, A, { title: "The room · live", srcFor });
  const cutStage = new Stage(fc.canvas, A, { title: "The room · live", srcFor });
  const map = mapPose(A);
  mapStage.play([{ pose: map, hold: Infinity }]);
  cutStage.play([{ pose: map, hold: Infinity }]);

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
      const most = rows.length ? computeRoomMost(rows, ctx, { lambda }) : null;
      if (!most) return;
      const split = splitRoom(rows);
      const kept = new Map(split.kept.map((k) => [k.id, k.w]));
      const letGo = new Set(split.letGo.filter((id) => !kept.has(id)));
      const label = `${n} session${n === 1 ? '' : 's'}`;
      const sh = shufflePose(A, { vec: ctx.imageVectors.get(most.most_image_id), vectors: ctx.imageVectors, kept, letGo, caption: `reshuffled: what ${label} looked at longest in the centre` });
      const mostImg = await loadImage(srcFor(most.most_image_id));
      const shm = withMost(sh, mostImg, `the room's most · ${label}`);
      mapStage.play([
        { pose: first ? map : mapStage.snapshot(), hold: first ? 1.2 : 0 },
        { pose: sh, dur: 3.5, hold: 0.6 },
        { pose: shm, dur: 0.8, hold: Infinity },
      ]);
      const col = await prepareCollage(most.most_composite, srcFor);
      if (col) {
        const pre = preCollagePose(sh, col);
        const co = collagePose(pre, col, 'enlarged, cropped and arranged');
        cutStage.play([
          { pose: first ? map : cutStage.snapshot(), hold: first ? 1.2 : 0 },
          { pose: sh, dur: 3, hold: 0.4 },
          { pose: pre, dur: 0.4, hold: 0 },
          { pose: co, dur: 3, hold: 0.3 },
          { pose: finishedPose(co, col, `the room's composite · ${label}`), dur: 1, hold: Infinity },
        ]);
      }
      first = false;
    } catch (e) {
      console.warn('room live:', e);
    } finally { busy = false; }
  };
  await update();
  setInterval(update, intervalS * 1000);
}
