// Picks the next image for an empty tile.
//
// Interface (createAttentiveSampler, below, keeps it too):
//   const sampler = createRandomSampler(images, settings);
//   sampler.pickNext({ onBoard: Set<imageId>, history: [...exposures so far], slot }) → image object
//
// Random sampler: first draws a subcategory according to settings.categoryWeights,
// then a random image from it that hasn't been shown this session and isn't on the board.
// If a subcategory runs out, its "shown" list resets (repeats allowed).
//
// Zones keep text-heavy images (news front pages, text-heavy ads; image.zone === 'text', set by
// scripts/embeddings/text_zone.py) apart from visual ones. We read text longer than we look at pictures,
// so keeping them apart makes dwell comparable within each kind.
//   settings.zoneLayout = 'batches' (default): the whole grid takes turns. The first `batchSize` images
//     (default: one full board, rows × cols) are visual, the next batch text, then visual again, and so on.
//     Images someone keeps stay on the board across the switch.
//   'text-left' | 'text-right': the grid is split; `textCols` columns only show text, the rest visual.
//   'off': no zones.
export const zoneOfImage = (img) => img.zone || (img.subcategory === 'news' ? 'text' : 'visual');

// Zone of the n-th image placed in a session (0 = first), for zoneLayout 'batches'.
export function zoneOfBatch(n, settings) {
  const size = settings.batchSize > 0 ? settings.batchSize : settings.rows * settings.cols;
  return Math.floor(n / size) % 2 === 0 ? 'visual' : 'text';
}

export function zoneOfSlot(slot, settings) {
  const layout = settings.zoneLayout || 'off';
  if (layout === 'off' || layout === 'batches') return null;
  const cols = settings.cols, textCols = Math.max(0, Math.min(cols, settings.textCols ?? 2));
  const col = slot % cols;
  const isText = layout === 'text-right' ? col >= cols - textCols : col < textCols;
  return isText ? 'text' : 'visual';
}

function weightedDraw(entries) {
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [k, w] of entries) { if ((r -= w) <= 0) return k; }
  return entries[entries.length - 1][0];
}

export function createRandomSampler(images, settings) {
  const shown = new Set();
  // bySub[zone][sub] → images; zone 'all' ignores zones
  const groups = { all: {}, text: {}, visual: {} };
  for (const img of images) {
    (groups.all[img.subcategory] ||= []).push(img);
    (groups[zoneOfImage(img)][img.subcategory] ||= []).push(img);
  }
  const W = settings.categoryWeights || {};
  const poolFor = (bySub) => {
    const weighted = Object.entries(W).filter(([sub, w]) => w > 0 && bySub[sub]?.length);
    // Fallback: equal weights over whatever subcategories exist.
    return weighted.length ? weighted : Object.keys(bySub).map((s) => [s, 1]);
  };
  const pools = { all: poolFor(groups.all), text: poolFor(groups.text), visual: poolFor(groups.visual) };

  let placed = 0; // images placed so far this session (for 'batches')

  return {
    name: 'random',
    pickNext({ onBoard, slot, zoneOverride }) {
      // zoneOverride: the attentive sampler counts batches itself and passes the zone in
      let zone = zoneOverride !== undefined ? zoneOverride
        : settings.zoneLayout === 'batches' ? zoneOfBatch(placed, settings)
          : slot === undefined ? null : zoneOfSlot(slot, settings);
      placed++;
      if (zone && !pools[zone].length) zone = null;   // no images for this zone: use everything
      const key = zone || 'all';
      const sub = weightedDraw(pools[key]);
      const list = groups[key][sub];
      let candidates = list.filter((i) => !shown.has(i.id) && !onBoard.has(i.id));
      if (!candidates.length) {
        for (const i of list) shown.delete(i.id);
        candidates = list.filter((i) => !onBoard.has(i.id));
      }
      if (!candidates.length) candidates = list;
      const img = candidates[Math.floor(Math.random() * candidates.length)];
      shown.add(img.id);
      return img;
    },
  };
}

// Attentive sampler: like a feed, it learns from the visitor as they look. Most new images
// (settings.attentiveShare, default 0.7) are the images most like what this visitor has kept so far:
// the CLIP direction v = kept (weighted by dwell) − λ · let go, the same direction that picks their
// most (most.js). One is drawn from the 12 nearest unseen images in the zone, nearer ones more often.
// The rest stay random, so every category still turns up. Until something is kept, or without the
// vectors, it is the random sampler.
//   vectors: Map<imageId, Float32Array> (unit length), from embeddings.js
export const ATTENTIVE_TOP = 12;

export function attentiveTarget(exposures, vectors, lambda = 0.5) {
  const dim = vectors.values().next().value?.length || 0;
  if (!dim) return null;
  const k = new Float32Array(dim), l = new Float32Array(dim);
  let wk = 0, nl = 0;
  for (const e of exposures) {
    const v = vectors.get(e.image_id);
    if (!v) continue;
    if (e.attended) { const w = Math.max(1, e.total_dwell_ms); for (let i = 0; i < dim; i++) k[i] += w * v[i]; wk += w; }
    else if (e.outcome === 'faded') { for (let i = 0; i < dim; i++) l[i] += v[i]; nl++; }
  }
  if (!wk) return null;
  const t = new Float32Array(dim);
  let n = 0;
  for (let i = 0; i < dim; i++) { t[i] = k[i] / wk - (nl ? lambda * l[i] / nl : 0); n += t[i] * t[i]; }
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < dim; i++) t[i] /= n;
  return t;
}

export function createAttentiveSampler(images, settings, vectors, { random = Math.random } = {}) {
  const base = createRandomSampler(images, settings);
  if (!vectors?.size) return base;
  const share = Math.min(1, Math.max(0, settings.attentiveShare ?? 0.7));
  const lambda = settings.mostLambda ?? 0.5;
  const shown = new Set();
  let placed = 0;
  return {
    name: 'attentive',
    pickNext(ctx) {
      const { onBoard, history = [], board = [], slot } = ctx;
      // the zone this image belongs to, kept in step with the random sampler's count
      const zone = settings.zoneLayout === 'batches' ? zoneOfBatch(placed, settings)
        : slot === undefined ? null : zoneOfSlot(slot, settings);
      placed++;
      const target = random() < share ? attentiveTarget(history.concat(board), vectors, lambda) : null;
      let pick = null;
      if (target) {
        const scored = [];
        for (const img of images) {
          if (shown.has(img.id) || onBoard.has(img.id)) continue;
          if (zone && zoneOfImage(img) !== zone) continue;
          const v = vectors.get(img.id);
          if (!v) continue;
          let d = 0;
          for (let i = 0; i < v.length; i++) d += v[i] * target[i];
          scored.push([d, img]);
        }
        scored.sort((a, b) => b[0] - a[0]);
        const top = scored.slice(0, ATTENTIVE_TOP);
        if (top.length) {
          // nearer ones more often: weight 1/(rank+1)
          const ws = top.map((_, r) => 1 / (r + 1)), sum = ws.reduce((a, b) => a + b, 0);
          let r = random() * sum, i = 0;
          while ((r -= ws[i]) > 0 && i < top.length - 1) i++;
          pick = top[i][1];
        }
      }
      if (!pick) {
        // random, but the shared count above already moved on: ask the random sampler for this zone
        pick = base.pickNext({ ...ctx, onBoard: new Set([...onBoard, ...shown]), zoneOverride: zone });
      }
      shown.add(pick.id);
      return pick;
    },
  };
}
