// "The Most": pure functions, no DOM, no network, so they run in the browser and in `node --test`.
//
// Vocabulary
//   kept     exposures that held attention (total_dwell_ms >= dwell threshold), weighted by dwell
//   let go   exposures that faded without reaching the threshold
//   v        target vector = normalize(k − λ·l): what this person kept, minus what they let go
//
// Vectors are unit-length Float32Arrays (CLIP ViT-B-32), looked up in a Map<id, vector>.

export const MOST_VERSION = 'clip-b32-seg-v2';
export const DEFAULT_LAMBDA = 0.5;
export const MMR_REDUNDANCY = 0.3;
export const HUB_PENALTY = 1;
export const CANVAS = 1080;

// ---------------------------------------------------------------- vector helpers

export function dot(a, b) { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d; }

export function normalize(v) {
  let n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n);
  if (!n) return null;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

export function cos(a, b) { return dot(a, b) / (Math.sqrt(dot(a, a) * dot(b, b)) || 1); }

function weightedSum(items, vectors) {
  let acc = null, total = 0;
  for (const { id, w } of items) {
    const e = vectors.get(id);
    if (!e || !(w > 0)) continue;
    acc ||= new Float32Array(e.length);
    for (let i = 0; i < e.length; i++) acc[i] += w * e[i];
    total += w;
  }
  return total ? acc : null;
}

// ---------------------------------------------------------------- 1. kept / let go

// One session's exposures → kept images (dwell summed per image) and let-go images (one entry per exposure).
// zoneOf (optional): id → 'text' | 'visual'. With it, kept weights are divided by the median kept dwell of
// the image's zone (reading a front page takes longer than looking at a picture), so text does not win
// on reading time alone. Each zone's median needs at least `minPerZone` kept images, else no scaling.
export function splitSession(exposures, dwellThresholdMs = 300, { zoneOf = null } = {}) {
  const keptBy = new Map(), letGo = [], shown = new Set();
  for (const e of exposures || []) {
    shown.add(e.image_id);
    const d = e.total_dwell_ms || 0;
    if (d >= dwellThresholdMs) keptBy.set(e.image_id, (keptBy.get(e.image_id) || 0) + d);
    else if (e.outcome === 'faded') letGo.push(e.image_id);
  }
  const kept = zoneScaled([...keptBy].map(([id, w]) => ({ id, w })), zoneOf)
    .sort((a, b) => b.w - a.w || (a.id < b.id ? -1 : 1));
  return { kept, letGo, shown };
}

const median = (xs) => { const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

// Kept weights divided by their zone's median (rescaled so the overall level stays in ms).
export function zoneScaled(kept, zoneOf, minPerZone = 5) {
  if (!zoneOf || !kept.length) return kept;
  const by = new Map();
  for (const k of kept) { const z = zoneOf(k.id) || 'visual'; (by.get(z) || by.set(z, []).get(z)).push(k.w); }
  if (by.size < 2 || [...by.values()].some((w) => w.length < minPerZone)) return kept;
  const med = new Map([...by].map(([z, w]) => [z, median(w)]));
  const all = median(kept.map((k) => k.w));
  return kept.map((k) => ({ id: k.id, w: (k.w / med.get(zoneOf(k.id) || 'visual')) * all }));
}

// The room: rows of v_most_exposures ({session_key, image_id, total_dwell_ms, attended}).
// Kept weight per image = total dwell across sessions (attended rows); let go = every unattended row.
// zoneOf (optional): as in splitSession, but each look is scaled before summing per image.
export function splitRoom(rows, { zoneOf = null } = {}) {
  const keptBy = new Map(), letGo = [], shown = new Set();
  let looks = [];
  for (const r of rows || []) {
    shown.add(r.image_id);
    if (r.attended) looks.push({ id: r.image_id, w: Number(r.total_dwell_ms) || 0 });
    else letGo.push(r.image_id);
  }
  looks = zoneScaled(looks.filter((l) => l.w > 0), zoneOf);
  for (const l of looks) keptBy.set(l.id, (keptBy.get(l.id) || 0) + l.w);
  const kept = [...keptBy].map(([id, w]) => ({ id, w })).filter((k) => k.w > 0)
    .sort((a, b) => b.w - a.w || (a.id < b.id ? -1 : 1));
  return { kept, letGo, shown };
}

// ---------------------------------------------------------------- 2. target vector

// → { v, mode } where mode is 'contrast' (kept and let go), 'kept' (nothing let go),
//   'let-go' (nothing kept: v = −l, "you let everything go") or 'empty' (v = null).
export function targetVector({ kept, letGo }, vectors, lambda = DEFAULT_LAMBDA) {
  const k = weightedSum(kept, vectors);
  const lSum = weightedSum(letGo.map((id) => ({ id, w: 1 })), vectors);
  const kn = k && normalize(k), ln = lSum && normalize(lSum);
  if (kn && ln) {
    const d = new Float32Array(kn.length);
    for (let i = 0; i < d.length; i++) d[i] = kn[i] - lambda * ln[i];
    return { v: normalize(d) || kn, mode: 'contrast' };
  }
  if (kn) return { v: kn, mode: 'kept' };
  if (ln) return { v: normalize(ln.map((x) => -x)), mode: 'let-go' };
  return { v: null, mode: 'empty' };
}

// ---------------------------------------------------------------- 3. found most

// Candidates: the found pool if there is one, else grid images not shown in this session
// (all grid images if fewer than 10 remain).
export function foundCandidates(pool, shown) {
  const found = [], grid = [];
  for (const [id, p] of pool) (p === 'found' ? found : grid).push(id);
  if (found.length) return found;
  const unseen = grid.filter((id) => !shown.has(id));
  return unseen.length >= 10 ? unseen : grid;
}

// The mean of the candidates' vectors. CLIP spaces have "hubs": images close to almost every query,
// which would come up as the most for very different people. Measuring from the mean (centred
// cosine) removes that shared direction, so the ranking follows what differs between people.
export function meanVector(ids, vectors) {
  let acc = null, n = 0;
  for (const id of ids) {
    const e = vectors.get(id);
    if (!e) continue;
    acc ||= new Float32Array(e.length);
    for (let i = 0; i < e.length; i++) acc[i] += e[i];
    n++;
  }
  if (!n) return null;
  for (let i = 0; i < acc.length; i++) acc[i] /= n;
  return acc;
}
const centred = (e, mu) => { if (!mu) return e; const c = new Float32Array(e.length); for (let i = 0; i < e.length; i++) c[i] = e[i] - mu[i]; return normalize(c) || e; };

// Highest (centred) cosine to v → [{id, score}] (first = the most, the next `n − 1` = runner-ups).
// mu: the centre (meanVector of the candidates), or null for plain cosine.
export function rankImages(v, candidates, vectors, n = 5, mu = null) {
  const out = [];
  const vc = centred(v, mu);
  for (const id of candidates) {
    const e = vectors.get(id);
    if (e) out.push({ id, score: dot(centred(e, mu), vc) });
  }
  out.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  return out.slice(0, n);
}

// The 3 kept images with the highest dwell × cosine(kept image, most).
export function madeOf(kept, mostId, vectors, n = 3) {
  const m = vectors.get(mostId);
  if (!m) return kept.slice(0, n).map((k) => ({ id: k.id, dwell_ms: k.w, score: 0 }));
  return kept.map((k) => {
    const e = vectors.get(k.id);
    const c = e ? dot(e, m) : 0;
    return { id: k.id, dwell_ms: k.w, sim: round(c, 4), score: k.w * c };
  }).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, n)
    .map(({ id, dwell_ms, sim }) => ({ id, dwell_ms, sim }));
}

// ---------------------------------------------------------------- 4. composite

// Fragments of the kept images; if fewer than `min`, add the highest-scoring fragments from all grid images.
export function fragmentCandidates(keptImageIds, byImage, fragVectors, v, min = 12) {
  const seen = new Set(), out = [];
  for (const iid of keptImageIds) for (const f of byImage.get(iid) || []) {
    if (fragVectors.has(f.id) && !seen.has(f.id)) { seen.add(f.id); out.push(f.id); }
  }
  if (out.length < min) {
    const extra = [];
    for (const [id, e] of fragVectors) if (!seen.has(id)) extra.push({ id, s: dot(e, v) });
    extra.sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1));
    for (const x of extra.slice(0, 2 * min - out.length)) out.push(x.id);
  }
  return out;
}

export function compositeSize(nKeptImages) { return Math.max(12, Math.min(24, 3 * nKeptImages)); }

// Maximal marginal relevance: relevance to v minus `redundancy` × similarity to the closest fragment already picked.
// isText (optional): fragment id → true if it is cut from a text image; at most `maxText` of those are
// picked (so a composite is not all newsprint).
export function mmrSelect(candidates, fragVectors, v, n, redundancy = MMR_REDUNDANCY, { isText = null, maxText = Infinity } = {}) {
  const rel = new Map(candidates.map((id) => [id, dot(fragVectors.get(id), v)]));
  const left = [...candidates], picked = [];
  const maxSim = new Map(candidates.map((id) => [id, -Infinity]));
  let nText = 0;
  while (picked.length < n && left.length) {
    let best = -1, bestScore = -Infinity;
    const textFull = isText && nText >= maxText;
    for (let i = 0; i < left.length; i++) {
      const id = left[i];
      if (textFull && isText(id)) continue;
      const red = picked.length ? maxSim.get(id) : 0;
      const s = rel.get(id) - redundancy * red;
      if (s > bestScore || (s === bestScore && id < left[best])) { bestScore = s; best = i; }
    }
    if (best < 0) break;
    const id = left.splice(best, 1)[0];
    if (isText?.(id)) nText++;
    picked.push({ id, score: rel.get(id) });
    const e = fragVectors.get(id);
    for (const o of left) maxSim.set(o, Math.max(maxSim.get(o), dot(fragVectors.get(o), e)));
  }
  return picked;
}

// Deterministic PRNG seeded by a string (the session id), so a session always gets the same composite.
export function seededRandom(seedText) {
  let h = 1779033703 ^ String(seedText).length;
  for (let i = 0; i < String(seedText).length; i++) {
    h = Math.imul(h ^ String(seedText).charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Layout: best fragments largest and nearest the centre (drawn on top); lower ones smaller, toward the edges,
// behind. Positions follow a golden-angle spiral with a light seeded jitter. Overlap is intended.
//   picked: [{id, score}] sorted or not; frags: Map<id, {bbox:[x,y,w,h]}> (normalized tile coordinates)
// Recipe item: {fragment_id, x, y, scale, rotation, z}
//   x, y      centre of the fragment's bounding box on the canvas (px)
//   scale     canvas px per tile width (the whole tile would be drawn `scale` px wide)
//   rotation  degrees; z: higher = drawn later (on top)
export function layoutComposite(picked, frags, seedText, size = CANVAS) {
  const rnd = seededRandom(seedText);
  const items = [...picked].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  const n = items.length;
  if (!n) return [];
  const hi = items[0].score, lo = items[n - 1].score;
  const golden = Math.PI * (3 - Math.sqrt(5));
  const theta0 = rnd() * Math.PI * 2;
  return items.map((it, r) => {
    const f = frags.get(it.id);
    const [, , bw, bh] = f.bbox;
    const s = hi > lo ? (it.score - lo) / (hi - lo) : 1;          // 0..1, proportional to the score
    const target = size * (0.16 + 0.36 * s);                       // longest side on the canvas
    const scale = target / Math.max(bw, bh, 1e-3);
    const radius = size * 0.42 * Math.sqrt(r / Math.max(n - 1, 1));
    const ang = theta0 + r * golden + (rnd() - 0.5) * 0.5;
    const jitter = () => (rnd() - 0.5) * size * 0.05;
    return {
      fragment_id: it.id,
      x: round(size / 2 + radius * Math.cos(ang) + jitter(), 1),
      y: round(size / 2 + radius * Math.sin(ang) + jitter(), 1),
      scale: round(scale, 2),
      rotation: round((rnd() - 0.5) * 24, 1),
      z: n - r,
    };
  });
}

// ---------------------------------------------------------------- 5. everything at once

// ctx: { imageVectors: Map, pool: Map<id,'grid'|'found'>, fragVectors: Map, fragments: Map<id,item>,
//        byImage: Map<imageId, items>, fragmentsVersion }
// split: from splitSession or splitRoom. opts: { lambda, seed, foundIds (override candidates), roomFragmentImages }
export function computeMost(split, ctx, opts = {}) {
  const lambda = clamp01(opts.lambda ?? DEFAULT_LAMBDA);
  const { v, mode } = targetVector(split, ctx.imageVectors, lambda);
  if (!v) return null;

  // opts.avoid: ids to leave out (this visitor's earlier mosts), unless that leaves too few.
  let candidates = opts.candidates || foundCandidates(ctx.pool, split.shown);
  if (opts.avoid?.length) { const av = new Set(opts.avoid); const c = candidates.filter((id) => !av.has(id)); if (c.length >= 20) candidates = c; }
  const mu = opts.centre === false ? null : meanVector(candidates, ctx.imageVectors);
  let ranked = rankImages(v, candidates, ctx.imageVectors, ctx.hub ? 40 : mode === 'let-go' ? 12 : 5, mu);
  // Hub penalty (CSLS): images close to everything lose their head start. ctx.hub: id → mean cosine
  // to the 10 nearest grid images (scripts/embeddings/hubness.mjs); the top 40 are re-ranked.
  if (ctx.hub) {
    ranked = ranked.map((r) => ({ id: r.id, score: r.score - HUB_PENALTY * (ctx.hub.get(r.id) ?? 0) }))
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, mode === 'let-go' ? 12 : 5);
  }
  if (!ranked.length) return null;
  // Nothing kept: "the furthest from what you let go" is nearly the same image for everyone, so pick
  // one of the 12 furthest, seeded by the session (still reproducible).
  if (mode === 'let-go' && ranked.length > 1) {
    const i = Math.floor(seededRandom(opts.seed || 'let-go')() * ranked.length);
    ranked = [ranked[i], ...ranked.filter((_, j) => j !== i)].slice(0, 5);
  }
  const most = ranked[0];
  const result = {
    mode, lambda,
    most_image_id: most.id,
    most_score: round(most.score, 4),
    most_runnerups: ranked.slice(1).map((r) => ({ id: r.id, score: round(r.score, 4) })),
    most_made_of: madeOf(split.kept, most.id, ctx.imageVectors, 3),
    most_composite: null,
    most_version: MOST_VERSION,
  };

  if (ctx.fragVectors && ctx.fragments) {
    const sourceImages = opts.fragmentImages || split.kept.map((k) => k.id);
    const cands = fragmentCandidates(sourceImages, ctx.byImage, ctx.fragVectors, v, 12);
    const n = Math.min(cands.length, compositeSize(sourceImages.length));
    const isText = ctx.zoneOf ? (fid) => ctx.zoneOf(ctx.fragments.get(fid)?.image) === 'text' : null;
    const maxText = Math.ceil(n / 3);
    if (isText) {
      // Mostly text kept: top up with the closest picture fragments so the cap can be met.
      const need = n - maxText - cands.filter((id) => !isText(id)).length;
      if (need > 0) {
        const have = new Set(cands), extra = [];
        for (const [id, e] of ctx.fragVectors) if (!have.has(id) && !isText(id)) extra.push({ id, s: dot(e, v) });
        extra.sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1));
        for (const x of extra.slice(0, need)) cands.push(x.id);
      }
    }
    const picked = mmrSelect(cands, ctx.fragVectors, v, n, MMR_REDUNDANCY, { isText, maxText });
    const items = layoutComposite(picked, ctx.fragments, opts.seed || 'room', CANVAS);
    const images = [...new Set(items.map((i) => ctx.fragments.get(i.fragment_id).image))];
    const fromSource = new Set(sourceImages);
    result.most_composite = {
      v: 1, size: CANVAS, background: '#ffffff', fragments_version: ctx.fragmentsVersion || null,
      n_fragments: items.length,
      n_from_kept: items.filter((i) => fromSource.has(ctx.fragments.get(i.fragment_id).image)).length,
      images, items,
    };
  }
  return result;
}

// Collective history: the room's most after every `step` sessions (default: after every session) (sessions in start order).
// rows: v_most_exposures rows ({session_key, started_at, image_id, total_dwell_ms, attended}). Returns [{n, date, result}].
export function roomHistory(rows, ctx, { step = 1, lambda, compute = computeRoomMost } = {}) {
  const order = [];
  const firstSeen = new Map();
  const key = (r) => r.session_key ?? r.session_id;
  for (const r of rows) if (!firstSeen.has(key(r))) { firstSeen.set(key(r), r.started_at); order.push(key(r)); }
  order.sort((a, b) => (firstSeen.get(a) < firstSeen.get(b) ? -1 : firstSeen.get(a) > firstSeen.get(b) ? 1 : 0));
  const out = [];
  for (let n = step; n <= order.length; n += step) {
    const keep = new Set(order.slice(0, n));
    const sub = rows.filter((r) => keep.has(key(r)));
    out.push({ n, date: firstSeen.get(order[n - 1]), result: compute(sub, ctx, { lambda, seed: `room-${n}` }) });
  }
  return out;
}

// The room's most: kept = total dwell per image across sessions; fragments from the 40 most-attended images.
// Found candidates: the found pool if present, otherwise the 200 least-attended grid images.
export function computeRoomMost(rows, ctx, { lambda, seed = 'room' } = {}) {
  const split = splitRoom(rows, { zoneOf: ctx.zoneOf });
  const top = split.kept.slice(0, 40).map((k) => k.id);
  let candidates;
  const found = [...ctx.pool].filter(([, p]) => p === 'found').map(([id]) => id);
  if (found.length) candidates = found;
  else {
    const dwell = new Map(split.kept.map((k) => [k.id, k.w]));
    candidates = [...ctx.pool.keys()].sort((a, b) => (dwell.get(a) || 0) - (dwell.get(b) || 0) || (a < b ? -1 : 1)).slice(0, 200);
  }
  return computeMost(split, ctx, { lambda, seed, candidates, fragmentImages: top });
}

function clamp01(x) { return Math.max(0, Math.min(1, Number(x))); }
function round(x, d) { const p = 10 ** d; return Math.round(x * p) / p; }
