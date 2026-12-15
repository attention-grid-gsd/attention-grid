# Attention Is What We Design (attention-grid)

*Working title, a play on "Attention Is What We Design" (Vaswani et al., 2017).*

A website and art piece about attention. Visitors see a 2×5 grid of images (historic art, modern art, news, ads). **What they don't attend to fades and is replaced; what they attend to stays, and the longer they look, the longer it lingers.** At the end they get a personal result (QR code → phone), and every session feeds a shared dataset.

Harvard class project (Quantitative Aesthetics / AI & Design). The full plan and decisions are in `PLAN.md` in the Claude project.

## Pages
| URL | What |
|---|---|
| `/` | The experience: name + consent → grid → end screen with results + QR |
| `/r/<session-id>` | Personal results (phone-friendly, "save as image") |
| `/all` | Collective view, with the room's most and composite (add `?test=1` to include test sessions) |
| `/cloud` | Map of all 1,000 grid images placed by CLIP similarity, with named clusters and the room's attention as an overlay. Linked from the end screen, so it is seen after the experience, not before |
| `/room` | Opened by "In a room" on `/` (or directly): live projection of the session in another window of the same browser (see "Running the live demo") |
| `/admin` | Live settings, image catalog sync, CSV export (password-protected) |

Useful URL parameters on `/`: `test=1` (marks the session as a test), `fade=`, `grace=`, `linger=`, `gap=` (0 = off), `rows=`, `cols=`, `dwell=`, `style=opacity|blur|flip`, `endafter=`, `autoend=`, `input=mouse|gaze`, `engine=webgazer|iris`, `prompt=` (seconds between "keep going?" questions, 0 = off), `zones=batches|text-left|text-right|off`, `batch=` (images per batch), `textcols=`, `lambda=` (The Most).

Tests: `npm test` (the pure functions in `src/most.js`).

## Run locally
```bash
npm install
cp .env.example .env.local   # fill in Supabase URL + publishable/anon key (optional)
npm run dev                  # http://localhost:5173  (results page in dev: /r.html?id=<id>)
```
Without the two Supabase variables the site runs in **local mode**: everything works, nothing is saved, no QR code.

## Running the live demo
`/room` is a full-screen projection: the room's **collective attention map** (all 1,000 images at their CLIP positions from `/cloud`, brightness = the room's attention index, size = the room's total dwell, with the cluster names), **the forgotten** of every session on the right (each line starts with a 4-character anonymous session code), **the room's numbers** at the bottom (with a tick for the current visitor on each attention-index bar), and **the visitor's grid** small at the bottom left. Every 9 s a **statement** fills the screen ("YOU HAVE LET 34 IMAGES DISAPPEAR."), made only from fixed templates and live numbers.

The visitor in the other window of **the same browser on the same laptop** arrives instantly through the browser (`BroadcastChannel`): the image they look at pulses on the map, joined to their grid cell by a thin line; a lost image flickers once and dims. Other laptops arrive from the database every 5 s (the read-only view `v_most_exposures`, no names). If the database can't be reached, `/room` keeps working with the visitor alone (the header says `LOCAL ONLY`). `/` asks first: **On my own** (the grid in one window) or **In a room**, which opens `/room?color=1` in a second window of the same browser and keeps the grid in this one (a browser lets one click open one window). `?mode=single` or `?mode=room` skips the question.

**Before the day:** run `supabase/migrations/20261213_most.sql` once in Supabase → SQL Editor. It creates `v_most_exposures`; without it `/room` (and `/all`, `/cloud`) only shows this laptop plus the simulated visitors. Public pages include the pilot sessions (marked as tests) that showed at least 20 images; `?test=1` includes every session.

The quick way: plug in the projector (set to **extend**, not mirror), open `/` in Chrome, choose **In a room**, drag the new window to the projector, click it once and press **F**. Then carry on from step 5. The long way:

1. Plug in the projector and set it to **extend** the display (not mirror).
2. In Chrome, open the site's `/room` (for example `https://attention-grid.vercel.app/room`, or `http://localhost:5173/room.html` with `npm run dev`). Drag that window to the projector.
3. Click once on `/room` (this starts the sound: browsers need a click or key press first), then press **F** for full screen. The header should say `NO VISITOR`, `THE ROOM: … SESSIONS · UPDATED … S AGO` and `SOUND: ON`.
4. Open `/` in a **separate window** (Ctrl+N / Cmd+N, not a tab) of the **same browser**, on the laptop screen, at the same address as step 2 (`localhost` and `vercel.app` don't see each other). **Make this window full-width** (maximised): the grid has fewer columns in a narrow window, and should stay 2×5. Add `?save=0` for a rehearsal that saves nothing.
5. **Click into the `/` window** before the visitor starts. The grid stops counting attention when its window loses focus, so don't press keys on `/room` while a visitor is looking.
6. The visitor enters a name, agrees, (calibrates, in gaze mode), and the grid starts. When the session ends, `/room` runs on its own:
   - the end statements (`YOU KEPT 12. YOU LOST 40.`, then the room's);
   - **the visitor's animation, full screen** (about 15 s): all 1,000 images reshuffled around what they kept, their most, then cut into their composite;
   - **their results for 20 s**: totals, attention index, their most and composite, the room's composite, and what they kept beside what they lost;
   - **the room's animation**: its map and composite side by side, session by session (as on `/all`), with statements, until the next visitor starts. Underneath, bar graphs for the sessions shown so far move on with each session: survival and attention index per category, and each category's five best-kept kinds.
7. For the next visitor, just start a new session on `/`; `/room` goes back to the live map by itself.

Keys on `/room`: **F** full screen · **M** mute · **I** images or plain squares · **W** warp (attention slowly pulls looked-at images to the centre and pushes the never-looked-at out; **W** again eases back) · **S** statements on/off · **R** reset the visitor's counters · **E** results on/off · **L** the room's animation on/off. The keys are also listed, small, at the bottom right of `/room`.

`/room?color=1`: the page stays black and white, but the images and composites keep their colours.

On the visitor's results page (`/` after the end, and `/r.html`), **Build your own →** next to the composite opens the poster studio on `/cloud` with the images they kept, and RankNet suggestions trained on what they kept and let go.

Statements come from fixed templates filled with live numbers, about the visitor (`YOU`, after 30 s of session) and the room (`THE ROOM`, from 3 sessions), including what kind of image we look at or ignore within each category (from `public/cloud/kinds.json`: news by topic, ads by product, historic art by medium, modern art by style), e.g. `WE LOOK AT NEWS ABOUT DISASTER 2.1× LONGER THAN AT OTHER NEWS.` or `WE IGNORE ADS FOR TRAVEL: 78% LEFT WITHOUT A GLANCE.`
Address options: `?test=1` includes test sessions, `?every=12` changes the statement interval (seconds), `?demo=0` leaves out the simulated visitors (by default they are included, as on `/all`).
Sound: a soft tone per category while the visitor looks (historic art 220 Hz, modern art 330, newspapers 440, ads 660), a short noise click when an image is lost, a very quiet tick for each change from another laptop (at most 10 per poll). Never more than 3 bright flashes a second. Names are never sent to `/room`.

## Deploy
Vercel (framework: Vite) with env vars `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Database: run `supabase/schema.sql` in the Supabase SQL editor, then `select public.set_admin_password('…');`. Step by step: `SETUP.md`.

## How it works
```
src/main.js              start screen → session → end screen
src/grid.js              tile life cycle (entering → unseen/grace → attended → linger → fading → gone → gap → new)
src/attention/mouse.js   input: reports which tile has attention (onEnter/onLeave)
src/attention/gaze.js    same interface, from the webcam (WebGazer); calibrate.js is its setup screen
src/sampler.js           next image: weighted random by category, no repeats in a session
src/clock.js             session clock (ms since start, excluding paused time)
src/logger.js            batches data to Supabase every 5 s and at the end
src/results.js           metrics + rendering for end screen and /r page, PNG poster
src/most.js              "The Most": pure functions (target vector, found most, MMR, layout); tested by src/most.test.js
src/embeddings.js        loads CLIP vectors and fragment polygons from public/embeddings and public/segments
src/composite.js         draws a composite from its recipe (tiles clipped by fragment polygons)
src/mostView.js          the most / composite / made-of blocks, shared by every page
src/atlasStage.js        the animated CLIP map (results loop, stills, GIF)
src/roomLive.js          /all: the room's live map and composite, with history stills
src/summaryText.js       written readings of what was kept and let fade (personal and the room)
src/cloud.js             /cloud image map (pan, zoom, clusters, attention overlay)
src/config.js            default settings, admin schema, URL overrides
src/admin.js, all.js, r.js   the other pages
supabase/schema.sql      tables, row-level security, functions (results, stats, admin)
public/tiles/            images + manifest.json
scripts/make_placeholders.py  generates placeholder tiles
scripts/embeddings/      CLIP embeddings (embed.py) and text/visual zones (text_zone.py)
scripts/segments/        SAM segmentation into fragments (segment.py) + preview.html
scripts/found_pool/      downloader for the found pool (fetch.py)
analysis/                report figures (simulate.mjs, make_figures.py → figures/) and REPORT.md
```

### Data recorded
- **sessions**: name, start/end, end reason, test flag, the full settings snapshot, viewport and tile size
- **exposures**: one row per image appearance: image, category, slot (row/col), shown/removed time, total dwell, visits, rescues (brought back while fading), attended (dwell ≥ threshold)
- **attention_events**: one row per attention interval: slot, image, `t_start`/`t_end` (ms since session start), input mode

No cursor coordinates are stored; positions are fixed, so scanpaths, jump distances and switch rates are derived from the slot sequence.

### Settings (`/admin`)
Grid rows/cols, dwell threshold, grace period, linger multiplier (+ min/max), fade duration and style (`opacity`, `blur`, `flip`), fade-in, blank gap (on/off, ms), end-button delay, auto-end (hard cap), "keep going?" interval and time-out, zones (text-heavy images in their own columns) and text-zone width, The Most's λ, category weights. Each session stores the settings it ran with.

**Look with:** the start screen asks the visitor to look with their eyes (webcam, calibrated first) or the mouse; it is preselected from `/admin` or `?input=gaze|mouse`.

**New images follow attention:** with `sampler` = `attentive` (the default), 7 in 10 new images are the unseen images most like what the visitor has kept so far (CLIP, the same direction as their most), the rest random; `attentiveShare` sets the share, `?sampler=random` turns it off. Sessions record which sampler ran.

**Code defaults (since 2026-12-13):** 2×5 grid, grace 2 s, fade 2 s, a "Keep going?" question every 45 s (no answer within 15 s ends the session; hard cap 5 min), text zone = the left 2 columns, λ = 0.5. Settings saved in `/admin` override code defaults, but only if they were saved with the current settings version (`settingsVersion` 2): the old saved values (3×6, 1 s, the old title) are ignored. Save in `/admin` once to make the stored settings current again. New sessions record `n_continues` and `end_reason` = `prompt` (chose "End here") or `prompt_timeout`.

## Images
`public/tiles/manifest.json` is an array of entries like:
```json
{"id": "aic_12345", "file": "art_historic/aic_12345.webp", "category": "art", "subcategory": "art_historic",
 "source": "Art Institute of Chicago", "title": "...", "creator": "...", "date": "1875", "style": "...", "medium": "...",
 "place": "...", "outlet": null, "brand": null, "ad_category": null, "source_url": "...", "credit": "...", "license": "CC0"}
```
Subcategories: `art_historic`, `art_modern`, `news`, `ads`, plus `other` reserved for future non-art sources. Tiles are square (800×800 WebP recommended). After changing images: push, then `/admin` → **Sync image catalog**. To host images elsewhere (e.g. Supabase Storage), set `VITE_TILES_BASE`.

## Gaze tracking (webcam, optional)
Set **Input** to `gaze` in `/admin`, or add `?input=gaze` to the URL to try it. Visitors then get a calibration step before the grid: camera permission → face position → 13 dots, one click each (the eyes are measured on every camera frame while the dot shrinks) → a 4-dot accuracy check. If the camera is refused or tracking is poor they can continue with the mouse, and the session is recorded with the input that was actually used (`input_mode`). The measured error is saved as `viewport.gaze_error_px`.

- `src/attention/gaze.js`: loads [WebGazer](https://webgazer.cs.brown.edu/) on demand and maps each gaze prediction to the nearest tile. Predictions are median-smoothed over 250 ms; a tile gets attention after 120 ms of steady gaze, keeps it until gaze is clearly on another tile, and loses it after 400 ms away (blinks are ignored). The page goes full screen for calibration.
- `src/attention/iris.js`: a second, interchangeable eye tracker built on MediaPipe iris landmarks, eye-look scores and head pose, with its own ridge regression. Choose with **Gaze engine** in `/admin` or `?engine=iris` / `?engine=webgazer`. The engine used is saved as `viewport.gaze_engine`, so the two can be compared by `gaze_error_px`. Its model is `public/models/face_landmarker.task` (MediaPipe, Apache-2.0).
- `src/attention/regress.js`: the iris engine's fit. Each calibration dot is left out in turn and predicted from the others; that picks the ridge strength and corrects the fit's pull towards the screen centre, which otherwise makes corner images hard to reach.
- `src/attention/calibrate.js`: the calibration screen.
- `scripts/copy-mediapipe.mjs`: copies the engines' run-time files into `public/mediapipe/` before `dev` and `build`.
- The camera picture is processed in the browser and never stored or sent. Calibration is not kept between visitors.
- Debug: add `&gazedot=1` to see a red dot where the tracker thinks you are looking.
- Limits: accuracy is about one tile (≈4.4 cm on a 13" laptop at 3×6), so don't add rows. It needs good light, a still head, and Chrome/Edge/Firefox over https or localhost. WebGazer is licensed GPLv3 (LGPLv3 for small organisations); fine for a class project, check before any commercial use.

## Swapping the sampler (RankNet, later)
`src/sampler.js` exposes `pickNext({ onBoard, history })`. A learned ranker only needs to implement the same function and be selected via `settings.sampler`.

## The Most (found + composite)
*All images are found:* nothing here generates pixels. Every visitor gets two artifacts, both made only from existing images.

**In plain words**
- **What you kept** = images you looked at for at least the dwell threshold, weighted by how long. **What you let go** = images that faded before you looked long enough.
- **Target vector** `v`: the average CLIP embedding of what you kept, minus λ × the average of what you let go (λ = 0.5, admin setting `mostLambda`). If you kept nothing, `v` points away from everything you let go ("you let everything go").
- **Your most** (C1): the existing image closest to `v`. Candidates are the **found pool**, 1,000 images never shown in the grid, so it is always an image you haven't seen. Without a found pool, grid images not shown in your session. The next 4 are runner-ups. **Made of** = the 3 kept images with the highest dwell × similarity to your most.
- **Your composite** (C2): 12–24 real **fragments** (pieces cut out of the tiles by SAM) from the images you kept, chosen for being close to `v` but not repeating each other (maximal marginal relevance, redundancy weight 0.3). The best fragments are drawn biggest, in the centre and on top; weaker ones smaller, toward the edges, behind. A light jitter is seeded by the session id, so the same session always gives the same picture. Only the **recipe** is saved (`{fragment_id, x, y, scale, rotation, z}` per fragment); any page can redraw it from the tiles.
- **The room** (`/all`): the same computation over every non-test session: kept weight = total dwell per image across sessions; let go = every unattended appearance; fragments from the room's 40 most-attended images.
- **The room over time** (`/all`, under the live stages): the room's map and composite after 10, 20, 30… sessions, recomputed in the browser from the `v_most_exposures` view.

**Data.** `sessions` gains `most_image_id`, `most_runnerups`, `most_made_of`, `most_composite`, `most_version` (`clip-b32-seg-v1`) and `n_continues`. Visitors write them through `save_session_most` (once, within 30 min of the session ending, like `end_session`). Pages read through two views that contain no names: `v_most_exposures` (a hashed session key, never the id, since the id opens a named /r page) and `v_mosts`. Migration: `supabase/migrations/20261213_most.sql` (also appended to `schema.sql`).

**Everything is optional.** If the embeddings, fragments or found pool fail to load, sessions still end and save normally and the end screen simply omits the section. `/r` computes (without saving) a most for sessions that never saved one.

### Offline steps (Windows, from the repo folder)
Uses the course environment (`C:\Harvard GSD Hard Drive Copy\VSCode Quant\.venv`, with CUDA PyTorch). Any Python 3.10+ works: `pip install -r scripts/<folder>/requirements.txt`.

```powershell
$py = "C:\Harvard GSD Hard Drive Copy\VSCode Quant\.venv\Scripts\python.exe"
& $py scripts/found_pool/fetch.py --count 1000     # Part F: ~40–60 min, network-bound; resumable
& $py scripts/embeddings/embed.py                  # Part A: ~1 min on GPU; only new/changed images (--force: all)
& $py scripts/embeddings/text_zone.py              # zones: text / visual label per image
& $py scripts/embeddings/cloud.py                 # /cloud: t-SNE map + 12 clusters + thumbnail atlas (~1 min)
& $py scripts/segments/segment.py                  # Part B: ~1 h on GPU (SAM ViT-B); --limit 10 for a test
start scripts/segments/preview.html                # check the fragments
```
Then push, and on `/admin` click **Sync image catalog** (the manifests gained `zone` and `text_score`).

| Step | Output | Time on this laptop (RTX 5070) | CPU only |
|---|---|---|---|
| `embed.py` | `public/embeddings/ids.json`, `vectors.bin` (int8, ~1 MB) | ~1 min | ~5–8 min |
| `segment.py` | `public/segments/fragments.json`, `vectors.bin` | ~60 min (3.5 s/tile) | use `--method rembg-slic` (~30 min) |
| `fetch.py` | `public/found/` (400 px WebP) + manifest | ~40–60 min | same |

**Re-running segmentation** with `--force` needs a new `--version` (e.g. `seg-v2`): saved composites refer to fragment ids, so the old set is moved to `public/segments/archive/<version>/`, where old recipes still find it.

**Part 0 (tiles).** The tiles were already real (1,000: 250 each from the Art Institute of Chicago, WikiArt, MAdVerse, Freedom Forum + 19 phone homepages), so they were not replaced. 32 unused `ph_*.webp` placeholders remain on disk; nothing loads them.

### Text and visual zones
`text_zone.py` compares each image's CLIP vector with descriptions of text ("a newspaper front page", "a page of printed text", …) and of pictures ("a painting", "a photograph", …). News is always text; other images are text if their score is ≥ 0.5. With `zoneLayout = batches` (the default) the whole grid takes turns: the first `batchSize` images (0 = one full board, rows × cols) are visual, the next batch text, and so on; kept images stay on across the switch. `text-left` / `text-right` split the grid instead (`textCols` columns of text). We read text longer than we look at pictures, so dwell is compared within each kind, and gaze accuracy can be checked per kind.
