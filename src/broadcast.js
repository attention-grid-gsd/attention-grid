// Live feed for the projection page (/room): the grid publishes what happens on a BroadcastChannel,
// which reaches other windows of the same browser on the same machine, instantly, with no server.
// Publishing only: nothing here changes the grid, its timing or its logging. Without BroadcastChannel
// (or if posting fails) every call does nothing.
//
// Message: {type, wall: Date.now(), ...data}. Types: session_start, meta, shown, attend_start,
// attend_end, fade_start, gone, pause, resume, session_end, most, state (answer to "hello").

export const CHANNEL = 'attention-room';
const ch = typeof BroadcastChannel !== 'undefined' ? (() => { try { return new BroadcastChannel(CHANNEL); } catch { return null; } })() : null;

let snapshot = null;   // () => state, set by the grid while a session runs
let meta = null;       // the last 'meta' (input mode), repeated in a 'state' answer

export function emit(type, data = {}) {
  if (!ch) return;
  if (type === 'meta') meta = data;
  if (type === 'session_start') meta = null;
  try { ch.postMessage({ type, wall: Date.now(), ...data }); } catch { /* never disturb the grid */ }
}

// The grid registers a function that describes the board now, so a /room opened mid-session catches up.
export function setSnapshot(fn) { snapshot = fn; }

if (ch) {
  ch.addEventListener('message', (e) => {
    if (e.data?.type === 'hello' && snapshot) {
      try { emit('state', { ...snapshot(), input_mode: meta?.input_mode ?? null }); } catch { /* ignore */ }
    }
  });
}

// What /room needs to know about an image.
export function describe(image, tileUrl) {
  if (!image) return {};
  // No title (most WikiArt and ad images): the artist, brand or outlet, written out ("koloman-moser" → "Koloman Moser").
  const who = String(image.creator || image.brand || image.outlet || '').replace(/[-_]+/g, ' ').trim()
    .replace(/\b\p{Ll}/gu, (c) => c.toUpperCase());
  const title = image.title || who || image.id;
  return { image_id: image.id, title, subcategory: image.subcategory, src: tileUrl ? tileUrl(image) : null };
}
