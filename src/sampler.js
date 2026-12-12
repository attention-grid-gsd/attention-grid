// Picks the next image for an empty tile.
//
// Interface (keep this when adding a RankNet sampler later):
//   const sampler = createRandomSampler(images, settings);
//   sampler.pickNext({ onBoard: Set<imageId>, history: [...exposures so far] }) → image object
//
// Random sampler: first draws a subcategory according to settings.categoryWeights,
// then a random image from it that hasn't been shown this session and isn't on the board.
// If a subcategory runs out, its "shown" list resets (repeats allowed).
export function createRandomSampler(images, settings) {
  const bySub = {};
  for (const img of images) (bySub[img.subcategory] ||= []).push(img);
  const shown = new Set();

  const weights = Object.entries(settings.categoryWeights || {})
    .filter(([sub, w]) => w > 0 && bySub[sub]?.length);
  // Fallback: equal weights over whatever subcategories exist.
  const pool = weights.length ? weights : Object.keys(bySub).map((s) => [s, 1]);
  const total = pool.reduce((a, [, w]) => a + w, 0);

  function drawSub() {
    let r = Math.random() * total;
    for (const [sub, w] of pool) { if ((r -= w) <= 0) return sub; }
    return pool[pool.length - 1][0];
  }

  return {
    name: 'random',
    pickNext({ onBoard }) {
      const sub = drawSub();
      const list = bySub[sub];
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
