// Loads the CLIP vectors written by scripts/embeddings/embed.py and scripts/segments/segment.py.
// Files: <dir>/ids.json (or fragments.json) + <dir>/vectors.bin (rows × dim int8, x ≈ value / scale).
// Every loader resolves to null instead of throwing, so a missing file never breaks a session.

const cache = new Map();

async function fetchJson(url) {
  const r = await fetch(url, { cache: 'force-cache' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

async function fetchInt8(url) {
  const r = await fetch(url, { cache: 'force-cache' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return new Int8Array(await r.arrayBuffer());
}

// int8 rows → Float32Array per row, re-normalized to unit length.
export function decodeRows(q, count, dim, scale) {
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const v = new Float32Array(dim);
    let n = 0;
    for (let j = 0; j < dim; j++) { const x = q[i * dim + j] / scale; v[j] = x; n += x * x; }
    n = Math.sqrt(n) || 1;
    for (let j = 0; j < dim; j++) v[j] /= n;
    out[i] = v;
  }
  return out;
}

export function cosine(a, b) {
  // Vectors are unit length, so the dot product is the cosine. Normalize anyway for safety.
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return d / (Math.sqrt(na * nb) || 1);
}

function once(key, fn) {
  if (!cache.has(key)) cache.set(key, fn().catch((e) => { console.warn('embeddings:', e.message); cache.delete(key); return null; }));
  return cache.get(key);
}

// Image embeddings → { vectors: Map<id, Float32Array>, pool: Map<id, 'grid'|'found'>, model }
export function loadImageEmbeddings(base = '/embeddings/') {
  return once('img:' + base, async () => {
    const [meta, q] = await Promise.all([fetchJson(base + 'ids.json'), fetchInt8(base + 'vectors.bin')]);
    if (q.length !== meta.count * meta.dim) throw new Error('vectors.bin size does not match ids.json');
    const rows = decodeRows(q, meta.count, meta.dim, meta.scale);
    const vectors = new Map(), pool = new Map(), hub = new Map();
    meta.items.forEach((it, i) => { vectors.set(it.id, rows[i]); pool.set(it.id, it.pool); if (it.hub != null) hub.set(it.id, it.hub); });
    return { vectors, pool, hub: hub.size ? hub : null, model: meta.model };
  });
}

// Fragment polygons only (enough to draw a saved composite) → { version, items: Map<id, item>, byImage }
// version: a fragment-set version such as "seg-v1"; older sets live in /segments/archive/<version>/.
export function loadFragments(version = null) {
  return once('frag:' + (version || 'current'), async () => {
    let meta = await fetchJson('/segments/fragments.json');
    let dir = '/segments/';
    if (version && meta.version !== version) {
      dir = `/segments/archive/${version}/`;
      meta = await fetchJson(dir + 'fragments.json');
    }
    const items = new Map(), byImage = new Map();
    meta.items.forEach((it, i) => {
      it.row = i;
      items.set(it.id, it);
      if (!byImage.has(it.image)) byImage.set(it.image, []);
      byImage.get(it.image).push(it);
    });
    return { version: meta.version, dir, meta, items, byImage };
  });
}

// Fragment polygons + CLIP vectors (needed only to compute a new composite).
export function loadFragmentVectors() {
  return once('fragvec', async () => {
    const frags = await loadFragments();
    if (!frags) return null;
    const q = await fetchInt8(frags.dir + 'vectors.bin');
    const { meta } = frags;
    if (q.length !== meta.count * meta.dim) throw new Error('segments/vectors.bin size does not match fragments.json');
    const rows = decodeRows(q, meta.count, meta.dim, meta.scale);
    const vectors = new Map();
    meta.items.forEach((it, i) => vectors.set(it.id, rows[i]));
    return { ...frags, vectors };
  });
}

// Optional found pool manifest (public/found/manifest.json) → array or [].
export function loadFoundManifest() {
  return once('found', async () => {
    const r = await fetch('/found/manifest.json', { cache: 'no-cache' });
    if (!r.ok) return [];
    const list = await r.json();
    return list.filter((i) => i && i.id && i.file);
  });
}
