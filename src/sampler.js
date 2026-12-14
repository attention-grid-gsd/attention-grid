// Picks the next image for an empty tile.
//
// Interface (keep this when adding a RankNet sampler later):
//   const sampler = createRandomSampler(images, settings);
//   sampler.pickNext({ onBoard: Set<imageId>, history: [...exposures so far], slot }) → image object
//
// Random sampler: first draws a subcategory according to settings.categoryWeights,
// then a random image from it that hasn't been shown this session and isn't on the board.
// If a subcategory runs out, its "shown" list resets (repeats allowed).
//
// Zones (settings.zoneLayout = 'text-left' | 'text-right' | 'off'): the grid is split into a block of
// `settings.textCols` columns that only shows text-heavy images (news front pages, text-heavy ads;
// image.zone === 'text', set by scripts/embeddings/text_zone.py) and the rest, which only shows
// visual images. We read text longer than pictures, so keeping them apart makes dwell comparable
// within each zone and lets gaze accuracy be checked per zone.
export const zoneOfImage = (img) => img.zone || (img.subcategory === 'news' ? 'text' : 'visual');

export function zoneOfSlot(slot, settings) {
  const layout = settings.zoneLayout || 'off';
  if (layout === 'off') return null;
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

  return {
    name: 'random',
    pickNext({ onBoard, slot }) {
      let zone = slot === undefined ? null : zoneOfSlot(slot, settings);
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
