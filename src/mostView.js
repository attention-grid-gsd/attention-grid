import { keepSessions } from './config.js';
// "The Most" on the page: loads what it needs, computes, renders. Shared by the end screen, /r and /all.
// Everything here is optional: if a file is missing the section simply isn't shown.
import { loadImageEmbeddings, loadFragments, loadFragmentVectors, loadFoundManifest } from './embeddings.js';
import { splitSession, computeMost, DEFAULT_LAMBDA } from './most.js';
import { drawComposite } from './composite.js';
import { tileUrl } from './images.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Grid images live in /tiles/, found images in /found/.
export const imageUrl = (img) => (img?.pool === 'found' ? '/found/' + img.file : tileUrl(img));

// All known images (grid manifest + found pool) by id.
export async function allImagesById(gridImages) {
  const found = (await loadFoundManifest()) || [];
  const out = {};
  for (const i of gridImages) out[i.id] = i;
  for (const i of found) out[i.id] = { ...i, pool: 'found' };
  return out;
}

let zoneManifestP = null;

// Context for computing: vectors + fragments. Resolves to null if the image embeddings are missing;
// fragments are optional (no composite without them).
export async function loadMostContext({ withFragments = true } = {}) {
  const emb = await loadImageEmbeddings();
  if (!emb) return null;
  const ctx = { imageVectors: emb.vectors, pool: emb.pool, hub: emb.hub };
  // Zones (text / visual) of grid and found images, to weigh reading against looking. Optional.
  try {
    const [grid, found] = await Promise.all([
      zoneManifestP ||= fetch('/tiles/manifest.json').then((r) => (r.ok ? r.json() : [])).catch(() => []),
      loadFoundManifest().catch(() => []),
    ]);
    const zone = new Map([...(found || []), ...(grid || [])].map((i) => [i.id, i.zone || (i.subcategory === 'news' ? 'text' : 'visual')]));
    if (zone.size) ctx.zoneOf = (id) => zone.get(id);
  } catch { /* no zones: plain dwell */ }
  if (withFragments) {
    const fr = await loadFragmentVectors();
    if (fr) Object.assign(ctx, { fragVectors: fr.vectors, fragments: fr.items, byImage: fr.byImage, fragmentsVersion: fr.version });
  }
  return ctx;
}

// One session → result (or null). Never throws.
// remember: leave out this browser's earlier mosts and add this one (the end screen; not /r).
export async function computeSessionMost({ sessionId, exposures, settings, remember = true }) {
  try {
    const ctx = await loadMostContext();
    if (!ctx) return null;
    const split = splitSession(exposures, settings?.dwellThresholdMs ?? 300, { zoneOf: ctx.zoneOf });
    // This browser's earlier mosts are left out, so coming back gives a new image.
    let avoid = [];
    if (remember) try { avoid = JSON.parse(localStorage.getItem('ag-mosts') || '[]'); } catch { /* private mode */ }
    const r = computeMost(split, ctx, { lambda: settings?.mostLambda ?? DEFAULT_LAMBDA, seed: sessionId, avoid });
    if (remember && r?.most_image_id) try { localStorage.setItem('ag-mosts', JSON.stringify([r.most_image_id, ...avoid.filter((x) => x !== r.most_image_id)].slice(0, 30))); } catch { /* ignore */ }
    return r;
  } catch (e) {
    console.warn('most: could not compute', e);
    return null;
  }
}

export function credit(img) {
  if (!img) return '';
  return img.credit || [img.creator || img.brand || img.outlet, img.title, img.date, img.source].filter(Boolean).join(', ');
}
export function shortCaption(img) {
  if (!img) return '';
  return [img.title, img.creator || img.brand || img.outlet].filter(Boolean).join(' — ') || img.source || '';
}

// Composite → <canvas> (drawn async). Returns the canvas; resolves `canvas.ready` when drawn.
export function compositeCanvas(recipe, imagesById, { pixelRatio = 1 } = {}) {
  const c = document.createElement('canvas');
  c.className = 'composite';
  c.width = c.height = recipe?.size || 1080;
  c.ready = (async () => {
    const fr = await loadFragments(versionOf(recipe));
    if (!fr) throw new Error('fragments not available');
    const src = (id) => (imagesById[id] ? imageUrl(imagesById[id]) : tileUrl({ file: '' }));
    return drawComposite(c, recipe, fr.items, src, { pixelRatio });
  })();
  return c;
}

function versionOf(recipe) { return recipe?.fragments_version || null; }

// Renders the three blocks. `labels` lets /all say "The room's most".
// most: {most_image_id, most_runnerups, most_made_of, most_composite, mode}
// "Build your own": the poster composer on /cloud (composer.js), starting from what the visitor kept
// (the composite's own images first), with RankNet suggestions trained on their session.
export function buildHref(split, most) {
  const kept = [...new Set([...(most?.most_composite?.images || []), ...(split?.kept || []).map((k) => k.id)])].slice(0, 12);
  if (!kept.length) return null;
  const letGo = [...new Set(split?.letGo || [])].slice(0, 60);
  return '/cloud.html#build=' + encodeURIComponent(JSON.stringify({ k: kept, l: letGo }));
}

export function renderMost(el, most, imagesById, { labels = {}, showRunnerups = false, build = null } = {}) {
  if (!most?.most_image_id) { el.hidden = true; return null; }
  el.hidden = false;
  const L = {
    most: 'Your most', composite: 'Your composite', madeOf: 'Made of',
    mostNote: 'An existing image, chosen for being the most like what you kept and the least like what you let go.',
    compositeNote: 'Assembled only from real fragments of the images you kept.',
    ...labels,
  };
  const m = imagesById[most.most_image_id];
  const comp = most.most_composite;
  const nImg = comp?.images?.length || 0;
  const letGoNote = most.mode === 'let-go' ? '<p class="muted small">You let everything go.</p>' : '';
  // Be exact about where the fragments came from (a composite is topped up from other grid images
  // when the kept images give fewer than 12 fragments, or when nothing was kept).
  if (comp && labels.compositeNote === undefined) {
    const nk = comp.n_from_kept ?? comp.n_fragments;
    if (most.mode === 'let-go' || nk === 0) L.compositeNote = 'You kept nothing, so it is assembled from real fragments of grid images, the furthest from what you let go.';
    else if (nk < comp.n_fragments) L.compositeNote = `Assembled from real fragments: ${nk} from the images you kept, ${comp.n_fragments - nk} from other grid images closest to them.`;
  }
  const madeOf = (most.most_made_of || []).map((x) => imagesById[x.id]).filter(Boolean);
  const runner = (most.most_runnerups || []).map((x) => imagesById[x.id]).filter(Boolean);
  const fragCredits = comp ? comp.images.map((id) => imagesById[id]).filter(Boolean) : [];

  el.innerHTML = `
    <div class="most-pair">
      <section class="most-block">
        <h2>${esc(L.most)}</h2>
        <p class="muted small">${esc(L.mostNote)}</p>
        ${letGoNote}
        <figure class="most-found">${m ? `<img src="${esc(imageUrl(m))}" alt="${esc(shortCaption(m))}" crossorigin="anonymous">` : ''}
          <figcaption>${esc(credit(m) || most.most_image_id)}</figcaption></figure>
      </section>
      ${comp ? `<section class="most-block">
        <h2>${esc(L.composite)}</h2>
        <p class="muted small">${esc(L.compositeNote)}</p>
        <figure class="most-composite"><div class="composite-slot"></div>
          <figcaption>made from ${comp.n_fragments} fragment${comp.n_fragments === 1 ? '' : 's'} of ${nImg} image${nImg === 1 ? '' : 's'}</figcaption></figure>
        ${build ? `<p class="build-own"><a class="button" href="${esc(build)}" target="_blank" rel="noopener">Build your own →</a> <span class="muted small">Make a poster or a sculpture from what you kept, in a new tab.</span></p>` : ''}
        <details class="credits small"><summary>Fragment credits</summary><ul>${fragCredits.map((i) => `<li>${esc(credit(i))}</li>`).join('')}</ul></details>
      </section>` : ''}
    </div>
    ${madeOf.length ? `<h3>${esc(L.madeOf)}</h3>
    <div class="thumbs3">${madeOf.map((i) => `<figure><img src="${esc(imageUrl(i))}" alt="${esc(shortCaption(i))}" crossorigin="anonymous"><figcaption>${esc(shortCaption(i))}</figcaption></figure>`).join('')}</div>` : ''}
    ${showRunnerups && runner.length ? `<h3>Runner-ups</h3>
    <div class="thumbs3 four">${runner.map((i) => `<figure><img src="${esc(imageUrl(i))}" alt="${esc(shortCaption(i))}"><figcaption>${esc(shortCaption(i))}</figcaption></figure>`).join('')}</div>` : ''}`;

  let canvas = null;
  if (comp) {
    canvas = compositeCanvas(comp, imagesById);
    el.querySelector('.composite-slot').append(canvas);
    canvas.ready.catch(() => { el.querySelector('.most-composite')?.closest('.most-block')?.remove(); });
  }
  return { canvas, mostSrc: m ? imageUrl(m) : null, mostCaption: credit(m), madeOfSrcs: madeOf.map(imageUrl) };
}

// Reads every row of a view (Supabase returns at most 1,000 rows per request).
export async function fetchAll(supabase, view, { select = '*', order = [], includeTest = false, pageSize = 1000 } = {}) {
  const out = [];
  if (supabase) {
    try {
      for (let from = 0; ; from += pageSize) {
        // pilot (test) sessions are kept unless short: is_test is needed to tell them apart
        const sel = includeTest || select === '*' || /(^|,)is_test(,|$)/.test(select) ? select : `${select},is_test`;
        let q = supabase.from(view).select(sel);
        for (const [col, asc] of order) q = q.order(col, { ascending: asc });
        const { data, error } = await q.range(from, from + pageSize - 1);
        if (error) throw error;
        out.push(...data);
        if (data.length < pageSize) break;
      }
      if (!includeTest && out.length && 'session_key' in out[0]) {
        const kept = keepSessions(out);
        out.length = 0; out.push(...kept);
      }
    } catch (e) {
      // e.g. the migration has not been run yet: carry on with the simulated visitors only
      console.warn(`${view}: could not read the database (${e.message || e}); using simulated visitors only`);
      out.length = 0;
    }
  }
  // ?demo=1: add the simulated visitors (never stored), keeping the requested order.
  const { demoRows } = await import('./demo.js');
  const demo = await demoRows(view);
  if (!demo.length) return out;
  const all = out.concat(demo);
  const cmp = (a, b) => {
    for (const [col, asc] of order) {
      if (a[col] < b[col]) return asc ? -1 : 1;
      if (a[col] > b[col]) return asc ? 1 : -1;
    }
    return 0;
  };
  return order.length ? all.sort(cmp) : all;
}

// The room's most, rendered into `el` (with a refresh button). Returns nothing; never throws.
export async function renderRoomMost(el, { supabase, images, includeTest, lambda }) {
  const { computeRoomMost } = await import('./most.js');
  const draw = async () => {
    el.innerHTML = '<p class="muted small">Computing the room\'s most…</p>';
    try {
      const [rows, ctx, all] = await Promise.all([
        fetchAll(supabase, 'v_most_exposures', { includeTest, order: [['started_at', true], ['session_key', true], ['image_id', true]] }),
        loadMostContext(),
        allImagesById(images),
      ]);
      if (!ctx) { el.innerHTML = ''; return; }
      const nSessions = new Set(rows.map((r) => r.session_key)).size;
      const most = rows.length ? computeRoomMost(rows, ctx, { lambda }) : null;
      if (!most) { el.innerHTML = '<p class="muted">Not enough sessions yet for the room\'s most.</p>'; return; }
      const box = document.createElement('div');
      el.innerHTML = '';
      el.append(box);
      renderMost(box, most, all, {
        labels: {
          most: "The room's most", composite: "The room's composite", madeOf: 'Made of (what the room kept most)',
          mostNote: `An existing image, the most like what ${nSessions} session${nSessions === 1 ? '' : 's'} kept and the least like what they let go.`,
          compositeNote: 'Assembled only from real fragments of the 40 images the room looked at most.',
        },
      });
      const p = document.createElement('p');
      p.className = 'small muted';
      p.innerHTML = `Updated ${new Date().toLocaleTimeString()} · <button type="button" class="link">refresh</button>`;
      p.querySelector('button').onclick = draw;
      el.append(p);
    } catch (e) {
      console.warn('room most failed', e);
      el.innerHTML = '<p class="muted small">The room\'s most isn\'t available yet (database migration not run?).</p>';
    }
  };
  await draw();
}
