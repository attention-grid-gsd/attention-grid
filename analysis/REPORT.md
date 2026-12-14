# Art Is All You Need · build report

*Group MYALY · Quantitative Aesthetics · Fall 2026 · draft of 13 December 2026*

This is part one of the report: what we built and what the pipeline does with images. It covers the platform, the image pool, CLIP embeddings, the text and visual zones, segmentation, "The Most" and gaze tracking. Part two, the analysis of visitors' attention, follows once the session data is exported (section I lists what it will show).

Every figure is in `analysis/figures/` as a PNG and can go straight into slides. Figures 15–17 use **simulated** visitors, run through the site's own code, because real sessions with the new features don't exist yet.

## A. The piece

Visitors see a grid of found images: historic art, modern art, newspaper front pages and ads. Whatever they don't attend to fades and is replaced. Whatever they look at stays, and the longer they look, the longer it lingers. At the end they get two new artifacts built only from existing images: **their most**, an image they have never seen, chosen as the most like what they kept and the least like what they let go; and **their composite**, a dense collage of real fragments cut from the images they kept. The room accumulates the same two artifacts for everyone, and a gallery keeps them all.

The course theme is *all images are found*. Nothing in the pipeline generates pixels. Images are selected (CLIP similarity), cut (segmentation into polygons) and arranged (a seeded layout). The composites are clipped from the original files at display time.

| Who | Built |
|---|---|
| Mo, Annie | Concept, decisions, accounts, MVP: grid engine, logging, results + QR, `/all`, `/admin`; the first 240 tiles, then 1,000 |
| Yolanda | Webcam gaze input: calibration, two engines (MediaPipe iris + ridge regression, and WebGazer), fallback to the mouse |
| Yasmine | Project lead from 13 Dec: The Most (found + composite, personal + room), found pool, embeddings, segmentation, zones, timing and keep-going prompt, this report |
| Leah | Final report and presentation |

## B. Platform

![](figures/01_architecture.png)

The site is a set of static files (Vite + plain JavaScript) on Vercel; data goes to Supabase (Postgres). The attention input is swappable: the mouse and the gaze tracker both report only *which tile* has attention (`onEnter` / `onLeave`), so the grid engine, the logging and the analysis don't change with the input. No cursor or gaze coordinates are stored, only which tile was attended, from when to when.

Privacy is built into the database. Visitors can insert their own session data but read nothing directly. Results pages go through functions that need the session's random id. The new public views (`v_most_exposures`, `v_mosts`) carry no names, and they replace the session id with a hash, because the id opens a results page that shows the visitor's name.

## C. All images are found

![](figures/04_image_pool.png)

![](figures/05_tile_samples.png)

*Figure 5. Ten random tiles per category: historic art, modern art, news, ads.*

The grid has 1,000 tiles: 250 per category from four public sources. The **found pool** is a second set from the same sources that is never shown in the grid. It exists so that a visitor's most is always an image they haven't seen. It holds 1,000 images, 250 from each source, the same split as the grid: the Art Institute of Chicago (public domain, dated up to 1886), WikiArt (post-Impressionist styles, from parts of the dataset the grid did not use), MAdVerse (English ads) and Freedom Forum (front pages of 12–13 December, papers not in the grid).

Every image is a square. Art and ads keep only originals between 0.75 and 1.33 wide-to-tall and are centre-cropped. News front pages are about twice as tall as they are wide, so they are cropped from the top, keeping the masthead and the lead story, which is roughly what a phone shows first.

## D. A map of the images (CLIP)

Every image is embedded with CLIP ViT-B/32, the same frozen backbone as in our classifier assignment, into 512 numbers. Distances between those vectors drive everything that follows: the zones, the found most and the choice of fragments.

![](figures/06_clip_map.png)

![](figures/07_clip_mosaic.png)

*Figure 7. The same map, quantized so that no image is hidden: every image gets one cell, as close as possible to its t-SNE position (linear assignment), as in our leaf wall.*

![](figures/08_clip_clusters_archetypes.png)

*Figure 8. k-means (k = 8) on the CLIP vectors. Each row is one cluster's most typical images (closest to its centre), with the cluster's mix of categories.*

![](figures/09_cluster_composition.png)

**Observations**

- **For CLIP, art and the feed are different continents.** News, ads and art form separate islands (Figure 6), and each of the eight clusters falls almost entirely on one side, art or non-art (Figure 9). The categories we chose by hand are also the strongest structure in the images themselves.
- **Within art, period is a softer line than medium.** Clusters 4 and 5 are modern painting but hold 13–15 % historic works; historic prints and drawings (cluster 2) hold 7 % modern. Historic **objects** (vases, ceramics, cluster 7) form their own group: for CLIP, what a thing is matters more than when it was made.
- **Each non-art category splits in two.** News splits into two groups of front pages (clusters 1 and 8), and ads into two (clusters 3 and 6), which the archetype rows suggest are mostly-text ads versus product photography. These sub-groups are not in our metadata.
- **The found pool covers the same ground** (faint marks), so whatever a visitor keeps, there is an unseen image nearby to become their most.
- The interactive version of this map is the new `/cloud` page (all 1,000 grid images, 12 clusters named by CLIP, optional overlay of the room's attention). With 12 clusters, a few cross categories: sculpture and vases mix historic and modern (68 % / 32 %), some front pages fall in with the ads (8.5 % of that cluster), and ads that use paintings or nudes join a painting cluster (4.6 %). These small crossings are where art and non-art meet.

## E. Text and visual zones

We read text longer than we look at pictures. In a mixed grid, that makes dwell time on a front page and on a painting hard to compare, and text tiles scattered across the grid pull the eyes around in reading patterns. So the grid now takes turns: the first board is all pictures, the next 15 images are all text, then pictures again, and so on. The grid is never split; the whole board changes kind together, and images a visitor keeps stay on across the switch. (Admin setting: batch size, or the older split into a text column block and a picture block, or off.)

![](figures/10_text_scores.png)

![](figures/10b_text_examples.png)

*Figure 10b. Edge cases. Top: art the model reads as text (illustrated broadsheets, a book page, a printed fabric). Second row: ads that are mostly slogan. Third: ads just under the line, a product photo with a headline. Bottom: the news pages with the lowest scores are phone homepages led by a photo; news always goes to the text zone anyway.*

![](figures/11_zone_layout.png)

*Figure 11. Zones as batches: the whole 3 × 5 grid shows a batch of visual images, then a batch of text images, then visual again. Outlined tiles were kept and stay on the board.*

In the grid, 303 of 1,000 tiles are text: all 250 news pages, 40 ads and 13 artworks (illustrated broadsheets, pages, printed fabrics). The found pool is labelled the same way (250 news, 36 ads, 3 artworks). Because batches alternate, about half of all new images are text, against about 30 % under the old random mix. The category balance now depends on the zone setting, which every session records.

## F. Segmentation: from images to fragments

To build a composite from what someone looked at, we needed parts of images rather than whole ones. Segment Anything (SAM, ViT-B) proposes masks automatically. We kept up to 8 per tile, dropping pieces under 2 % of the tile, whole-tile masks, flat regions (blank paper, solid colour bands), thin slivers and near-duplicates. Each fragment is stored as a **polygon**, not a cut-out file, with its own CLIP vector computed on the fragment alone (background greyed out).

![](figures/12_segmentation_examples.png)

*Figure 12. Two tiles per category: the tile with its fragment outlines, then each fragment clipped exactly as the site draws it.*

![](figures/13_fragment_stats.png)

![](figures/14_fragment_mosaic.png)

*Figure 14. A map of fragments: a random sample, placed by t-SNE on their own CLIP vectors and quantized to a grid. Fragments group by what they are (faces, figures, text blocks, products, foliage) across categories: a hand from an ad can sit beside a hand from a painting.*

SEGMENT_OBSERVATIONS

## G. The Most

**Target.** For each visitor: k = the dwell-weighted average of the images they kept; l = the average of the images they let fade; v = normalize(k − λ·l), with λ = 0.5. If they kept nothing, v points away from everything they let go.

**Found most.** The found-pool image with the highest cosine similarity to v, plus four runner-ups. **Made of** lists the three kept images that most explain it (dwell × similarity).

**Composite.** The fragments of the kept images, ranked by similarity to v. 12 to 24 are chosen by maximal marginal relevance (relevance minus 0.3 × similarity to fragments already chosen), so one motif can't fill the canvas. The best are biggest, central and on top; weaker ones smaller, outward and behind, on a golden-angle spiral with a jitter seeded by the session id. Only the recipe is saved; any page redraws the same picture from the original tiles.

![](figures/15_most_walkthrough.png)

*Figure 15. One simulated visitor, step by step: what was kept (with dwell), the found most and runner-ups (never shown in the grid), made of, and the composite.*

![](figures/16_personas_composites.png)

*Figure 16. Eight simulated visitors who keep different things. The composite is built only from fragments of what each one kept; the found most comes from outside the grid.*

![](figures/17_lambda_sweep.png)

*Figure 17. One simulated visitor, λ from 0 (only what was kept counts) to 1 (what was let go pushes away as strongly).*

MOST_OBSERVATIONS

## H. Gaze tracking

Yolanda's gaze input runs entirely in the browser. After name and consent, the visitor allows the camera and clicks 13 dots; the eyes are measured on every camera frame while each dot shrinks. Then 4 check dots, placed where nothing was calibrated, measure the error. Below 0.6 tile widths, gaze is used; otherwise the visitor continues with the mouse, and the session records which input was actually used, with the measured error and the engine.

![](figures/18_gaze_calibration.png)

On Yolanda's laptop the average error was about 0.3 of a tile width at 3 × 6. Bigger tiles make the same error matter less:

![](figures/03_gaze_geometry.png)

One finding changed our plan. The tiles are square and sized to fit the window, and on a laptop the window's **height** is the limit. With three rows, a 3 × 5 grid has exactly the same tile size as 3 × 6 (223 px in a 1440 × 780 window); it only has fewer tiles. 3 × 5 does give bigger tiles in full screen (263 vs 231 px), which is how gaze sessions run. Only **two rows** make tiles clearly bigger everywhere (2 × 5: 278 px; 2 × 4: 336 px). A large external screen helps the same way, as Yolanda suggested.

## I. Settings changed on 13 December

| Setting | Before | Now | Why |
|---|---|---|---|
| Grid | 3 × 6 (18 tiles) | 3 × 5 (15 tiles) | fewer, calmer; bigger in full screen (gaze) |
| Grace before an unseen image fades | 1 s | 2 s | time to glance |
| Fade | 1 s | 2 s | time to rescue an image |
| Session length | end after 60 s, auto-end at 5 min | "Keep going?" every 45 s; no answer in 15 s ends it; 5 min cap | short default visits, opt-in to longer ones |
| Zones | none | text left (2 columns), visual right | comparable dwell; per-zone gaze accuracy |
| The Most | none | λ = 0.5 | |

![](figures/02_tile_timing.png)

Sessions store the settings they ran with, so sessions from before and after the change can be separated in the analysis. The zones also change the mix: on a 3 × 5 grid with 2 text columns, 40 % of slots show text images, against about 30 % (news, text-heavy ads and a few artworks) under the old random mix.

**Planned for part two (needs the session data export):** survival and dwell by category, by zone and by input (mouse vs gaze); time to first attention; rescues; scanpaths (switches per minute, jump length, centre and reading-order bias); learning within a session (first vs last third); before vs after the settings change; how often visitors choose "keep going"; and the room's most over time.
