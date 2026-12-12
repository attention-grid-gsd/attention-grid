# Art Is All You Need (attention-grid)

*Working title, a play on "Attention Is All You Need" (Vaswani et al., 2017).*

A website and art piece about attention. Visitors see a 3×6 grid of images (historic art, modern art, news, ads). **What they don't attend to fades and is replaced; what they attend to stays, and the longer they look, the longer it lingers.** At the end they get a personal result (QR code → phone), and every session feeds a shared dataset.

Harvard class project (Quantitative Aesthetics / AI & Design). The full plan and decisions are in `PLAN.md` in the Claude project.

## Pages
| URL | What |
|---|---|
| `/` | The experience: name + consent → grid → end screen with results + QR |
| `/r/<session-id>` | Personal results (phone-friendly, "save as image") |
| `/all` | Collective view (add `?test=1` to include test sessions) |
| `/admin` | Live settings, image catalog sync, CSV export (password-protected) |

Useful URL parameters on `/`: `test=1` (marks the session as a test), `fade=`, `grace=`, `linger=`, `gap=` (0 = off), `rows=`, `cols=`, `dwell=`, `style=opacity|blur|flip`, `endafter=`, `autoend=`.

## Run locally
```bash
npm install
cp .env.example .env.local   # fill in Supabase URL + publishable/anon key (optional)
npm run dev                  # http://localhost:5173  (results page in dev: /r.html?id=<id>)
```
Without the two Supabase variables the site runs in **local mode**: everything works, nothing is saved, no QR code.

## Deploy
Vercel (framework: Vite) with env vars `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Database: run `supabase/schema.sql` in the Supabase SQL editor, then `select public.set_admin_password('…');`. Step by step: `SETUP.md`.

## How it works
```
src/main.js              start screen → session → end screen
src/grid.js              tile life cycle (entering → unseen/grace → attended → linger → fading → gone → gap → new)
src/attention/mouse.js   input: reports which tile has attention (onEnter/onLeave)
src/sampler.js           next image: weighted random by category, no repeats in a session
src/clock.js             session clock (ms since start, excluding paused time)
src/logger.js            batches data to Supabase every 5 s and at the end
src/results.js           metrics + rendering for end screen and /r page, PNG poster
src/config.js            default settings, admin schema, URL overrides
src/admin.js, all.js, r.js   the other pages
supabase/schema.sql      tables, row-level security, functions (results, stats, admin)
public/tiles/            images + manifest.json
scripts/make_placeholders.py  generates placeholder tiles
```

### Data recorded
- **sessions**: name, start/end, end reason, test flag, the full settings snapshot, viewport and tile size
- **exposures**: one row per image appearance: image, category, slot (row/col), shown/removed time, total dwell, visits, rescues (brought back while fading), attended (dwell ≥ threshold)
- **attention_events**: one row per attention interval: slot, image, `t_start`/`t_end` (ms since session start), input mode

No cursor coordinates are stored; positions are fixed, so scanpaths, jump distances and switch rates are derived from the slot sequence.

### Settings (`/admin`)
Grid rows/cols, dwell threshold, grace period, linger multiplier (+ min/max), fade duration and style (`opacity`, `blur`, `flip`), fade-in, blank gap (on/off, ms), end-button delay, auto-end, category weights. Each session stores the settings it ran with.

## Images
`public/tiles/manifest.json` is an array of entries like:
```json
{"id": "aic_12345", "file": "art_historic/aic_12345.webp", "category": "art", "subcategory": "art_historic",
 "source": "Art Institute of Chicago", "title": "...", "creator": "...", "date": "1875", "style": "...", "medium": "...",
 "place": "...", "outlet": null, "brand": null, "ad_category": null, "source_url": "...", "credit": "...", "license": "CC0"}
```
Subcategories: `art_historic`, `art_modern`, `news`, `ads`, plus `other` reserved for future non-art sources. Tiles are square (800×800 WebP recommended). After changing images: push, then `/admin` → **Sync image catalog**. To host images elsewhere (e.g. Supabase Storage), set `VITE_TILES_BASE`.

## Adding gaze tracking (Phase 2, Yolanda)
Create `src/attention/gaze.js` with the same interface as `mouse.js`:
```js
export function createGazeSource() {
  return { name: 'gaze', start(gridEl, { onEnter, onLeave }) {...}, stop() {...}, release() {...} };
}
```
Map each gaze prediction (e.g. WebGazer) to the tile under it, smooth it (e.g. require ~100–200 ms on a tile before calling `onEnter`), and call `onEnter(slot)` / `onLeave(slot)`. Then pick the source in `main.js` based on `settings.inputMode` and add a calibration screen before the grid. The logger already stores `input_mode` on sessions and events, so nothing in the database changes. Tile size is about 4.4 cm on a 13" laptop at 3×6, roughly the accuracy limit of webcam gaze; don't add rows.

## Swapping the sampler (RankNet, later)
`src/sampler.js` exposes `pickNext({ onBoard, history })`. A learned ranker only needs to implement the same function and be selected via `settings.sampler`.
