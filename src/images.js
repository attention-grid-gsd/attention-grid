// Image catalog: public/tiles/manifest.json + the tile files next to it.
// To use another host for images (e.g. Supabase Storage), set VITE_TILES_BASE to its URL.
const BASE = (import.meta.env.VITE_TILES_BASE || '/tiles/').replace(/\/?$/, '/');

export const tileUrl = (img) => (/^https?:\/\//.test(img.file) ? img.file : BASE + img.file);

export async function loadManifest() {
  const res = await fetch(BASE + 'manifest.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`manifest.json not found (${res.status})`);
  const list = await res.json();
  return list.filter((i) => i && i.id && i.file && i.subcategory);
}

export const byId = (list) => Object.fromEntries(list.map((i) => [i.id, i]));
