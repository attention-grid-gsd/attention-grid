# Art Is All You Need · build report

*Group MYALY · Quantitative Aesthetics · Fall 2026 · draft of 14 December 2026*

This report covers what we built and what the pipeline does with images: the platform, the image pool, CLIP embeddings, the text and visual batches, segmentation, "The Most" and gaze tracking (sections A–I), and section J covers the animated map that shows visitors their results and the room. Section K is a first look at attention data from the team's pilot sessions, and section L asks whether a RankNet can predict attention from it.

Every figure is in `analysis/figures/` as a PNG and can go straight into slides. Figures 15–17 and 23 use **simulated** visitors or test sessions, run through the site's own code, because no real sessions have used the new features yet.

## A. The piece

Visitors see a grid of found images: historic art, modern art, newspaper front pages and ads. Whatever they don't attend to fades and is replaced. Whatever they look at stays, and the longer they look, the longer it lingers. At the end they get two new artifacts built only from existing images: **their most**, an image they have never seen, chosen as the most like what they kept and the least like what they let go; and **their composite**, a dense collage of real fragments cut from the images they kept. The room accumulates the same two artifacts for everyone, live on `/all`, with a history of both after every 10 sessions.

The course theme is *all images are found*. Nothing in the pipeline generates pixels. Images are selected (CLIP similarity), cut (segmentation into polygons) and arranged (a seeded layout). The composites are clipped from the original files at display time.

| Who | Built |
|---|---|
| Mo, Annie | Concept, decisions, accounts, MVP: grid engine, logging, results + QR, `/all`, `/admin`; the first 240 tiles, then 1,000 |
| Yolanda | Webcam gaze input: calibration, two engines (MediaPipe iris + ridge regression, and WebGazer), fallback to the mouse |
| Yasmine | Project lead: The Most (found + composite, personal + room), found pool, embeddings, segmentation, zones, timing and keep-going prompt, this report |
| Lia | Final report and presentation |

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
- This map is no longer a separate page: it is now the opening frame of every visitor's results and of the room's live view (section J). The `/cloud` page still exists at its address for exploring (12 clusters named by CLIP, optional overlay of the room's attention). With 12 clusters, a few cross categories: sculpture and vases mix historic and modern (68 % / 32 %), some front pages fall in with the ads (8.5 % of that cluster), and ads that use paintings or nudes join a painting cluster (4.6 %). These small crossings are where art and non-art meet.

## E. Text and visual zones

We read text longer than we look at pictures. In a mixed grid, that makes dwell time on a front page and on a painting hard to compare, and text tiles scattered across the grid pull the eyes around in reading patterns. So the grid now takes turns: the first board is all pictures, the next board is all text, then pictures again, and so on. The grid is never split; the whole board changes kind together, and images a visitor keeps stay on across the switch. (Admin setting: batch size, or the older split into a text column block and a picture block, or off.)

![](figures/10_text_scores.png)

![](figures/10b_text_examples.png)

*Figure 10b. Edge cases. Top: art the model reads as text (illustrated broadsheets, a book page, a printed fabric). Second row: ads that are mostly slogan. Third: ads just under the line, a product photo with a headline. Bottom: the news pages with the lowest scores are phone homepages led by a photo; news always goes to the text zone anyway.*

![](figures/11_zone_layout.png)

*Figure 11. Zones as batches (shown on 3 × 5): the whole grid shows a batch of visual images, then a batch of text images, then visual again. Outlined tiles were kept and stay on the board.*

In the grid, 303 of 1,000 tiles are text: all 250 news pages, 40 ads and 13 artworks (illustrated broadsheets, pages, printed fabrics). The found pool is labelled the same way (250 news, 36 ads, 3 artworks). Because batches alternate, about half of all new images are text, against about 30 % under the old random mix. The category balance now depends on the zone setting, which every session records.

## F. Segmentation: from images to fragments

To build a composite from what someone looked at, we needed parts of images rather than whole ones. Segment Anything (SAM, ViT-B) proposes masks automatically. We kept up to 8 per tile, dropping pieces under 2 % of the tile, whole-tile masks, flat regions (blank paper, solid colour bands), thin slivers and near-duplicates. Each fragment is stored as a **polygon**, not a cut-out file, with its own CLIP vector computed on the fragment alone (background greyed out).

![](figures/12_segmentation_examples.png)

*Figure 12. Two tiles per category: the tile with its fragment outlines, then each fragment clipped exactly as the site draws it.*

![](figures/13_fragment_stats.png)

*Figure 13. Fragments per tile and fragment size, by category.*

![](figures/14_fragment_mosaic.png)

*Figure 14. A map of fragments: a random sample, placed by t-SNE on their own CLIP vectors and quantized to a grid. Fragments group by what they are (faces, figures, text blocks, products, foliage) across categories: a hand from an ad can sit beside a hand from a painting.*

SAM gave 4,518 fragments from 936 of the 1,000 tiles (4.5 per tile). The categories split clearly:

- **Ads** give the most (5.7 per tile; 69 tiles hit the cap of 8). They are built from separate objects (a product, a logo, a face, a price), which is exactly what SAM looks for.
- **News** pages (4.8) break into their own parts: masthead, headline, a column of text, a photo. The fragments are a found cut-up of the page.
- **Modern art** (4.6) splits into colour fields and brushwork.
- **Historic art** gives the fewest (3.1), and 37 of the 64 tiles with no fragment at all are historic. Engravings and drawings on paper are mostly flat paper with fine lines; the filters drop the paper, and SAM rarely finds the lines as objects.

Most fragments are small: the majority cover under 6 % of the tile. Composites are therefore built from many small pieces plus a few large ones.

## G. The Most

**Target.** For each visitor: k = the dwell-weighted average of the images they kept; l = the average of the images they let fade; v = normalize(k − λ·l), with λ = 0.5. If they kept nothing, v points away from everything they let go.

**Found most.** The found-pool image with the highest cosine similarity to v, plus four runner-ups. **Made of** lists the three kept images that most explain it (dwell × similarity).

**Composite.** The fragments of the kept images, ranked by similarity to v. 12 to 24 are chosen by maximal marginal relevance (relevance minus 0.3 × similarity to fragments already chosen), so one motif can't fill the canvas. The best are biggest, central and on top; weaker ones smaller, outward and behind, on a golden-angle spiral with a jitter seeded by the session id. Only the recipe is saved; any page redraws the same picture from the original tiles.

**The look of the composite.** The composite is drawn as a Swiss-grid collage, after printed editorial collage:

- **Grid.** Everything snaps to a 12 × 12 grid, and each fragment's outline is rebuilt from half-cell squares, so the edges are cut, not traced. The three strongest fragments are kept as whole rectangles.
- **Duotone.** The photos are printed as a duotone, ink on paper.
- **Colour.** One accent colour comes from the fragments themselves: their average hue, weighted by saturation and rank. The colour follows the mood of what was kept (sepia engravings give ochre, a feed of blue news pages gives blue), and the paper is a pale tint of the same hue.
- **Collage marks.** Accent blocks laid over the photos, a few ink and paper blocks, squares displaced by one cell, circles, hairlines on the grid, and small numbers taken from the recipe (fragment and image counts, grid positions, the hue).

The style lives in the renderer, not in the saved recipe, so composites saved earlier are drawn the same way. Figures 15 and 16 are rendered by the site's own code in a browser (`analysis/render_composites.py`).

![](figures/15_most_walkthrough.png)

*Figure 15. One simulated visitor, step by step: what was kept (with dwell), the found most and runner-ups (never shown in the grid), made of, and the composite.*

![](figures/16_personas_composites.png)

*Figure 16. Eight simulated visitors who keep different things. The composite is built only from fragments of what each one kept; the found most comes from outside the grid.*

![](figures/17_lambda_sweep.png)

*Figure 17. One simulated visitor, λ from 0 (only what was kept counts) to 1 (what was let go pushes away as strongly).*

- **The composites look like what was kept.** The ad visitor's composite is products and logos, the news visitor's is headlines and columns, the historic-art visitor's is engraved figures. The found most comes from outside the grid, yet it usually stays in the same category.
- **"Let everything go"** has no kept images, so it has no fragments of its own. The site switches to *let go* mode and builds the composite from what was let go; its found most is an ad.
- **λ barely matters here.** For "kept art, let the feed go" the found most is the same image from λ = 0 to 1; only its score falls (0.90 → 0.36). When kept and let-go images are already far apart in CLIP space, subtracting the let-go images changes the score, not the winner. λ matters more for visitors who keep a mix.

## H. Gaze tracking

Yolanda's gaze input runs entirely in the browser. After name and consent, the visitor allows the camera and clicks 13 dots; the eyes are measured on every camera frame while each dot shrinks. Then 4 check dots, placed where nothing was calibrated, measure the error. Below 0.6 tile widths, gaze is used; otherwise the visitor continues with the mouse, and the session records which input was actually used, with the measured error and the engine.

![](figures/18_gaze_calibration.png)

On Yolanda's laptop the average error was about 0.3 of a tile width at 3 × 6. Bigger tiles make the same error matter less:

![](figures/03_gaze_geometry.png)

One finding changed our plan. The tiles are square and sized to fit the window, and on a laptop the window's **height** is the limit. With three rows, a 3 × 5 grid has exactly the same tile size as 3 × 6 (223 px in a 1440 × 780 window); it only has fewer tiles. 3 × 5 does give bigger tiles in full screen (263 vs 231 px), which is how gaze sessions run. Only **two rows** make tiles clearly bigger everywhere (2 × 5: 278 px; 2 × 4: 336 px). A large external screen helps the same way, as Yolanda suggested.

## I. Settings changed on 13 December

| Setting | Before | Now | Why |
|---|---|---|---|
| Grid | 3 × 6 (18 tiles) | 2 × 5 (10 tiles; 3 × 5 with `?rows=3`) | biggest tiles that still fill a laptop screen: 278 px against 223 px in a 1440 × 780 window, which gaze needs (section K) |
| Grace before an unseen image fades | 1 s | 2 s | time to glance |
| Fade | 1 s | 2 s | time to rescue an image |
| Session length | end after 60 s, auto-end at 5 min | "Keep going?" every 45 s; no answer in 15 s ends it; 5 min cap | short default visits, opt-in to longer ones |
| Zones | none | batches: a whole board of visual images, then a whole board of text images | compare reading and looking without splitting the grid |
| The Most | none | λ = 0.5 | |
| Simulated visitors | none | public pages include them without a label (this is a trial, proof-of-concept platform); `/admin` can turn them off; internal pages (`?test=1`) label them and have a checkbox | show the piece full while real data is thin |

![](figures/02_tile_timing.png)

Sessions store the settings they ran with, so sessions from before and after the change can be separated in the analysis. Batches also change the mix: about half of all new images are text, against about 30 % under the old random mix. With 2 × 5, one board, and so one batch, is 10 images.

## J. The map, reshuffled: results as an animation

The CLIP map (section D) is now part of what everyone sees. At the end of a session the results open with an animation that loops:

1. **The map.** All 1,000 grid images in their CLIP positions.
2. **Reshuffled by you.** Every image moves onto a spiral. The images the visitor kept take the centre, the longest-held in the very middle, and grow with their dwell. Around them come the images most like any one of them (highest CLIP similarity to the nearest kept image), and the edge holds what is least like anything they kept. Images they let fade shrink and dim. The spiral is spaced by area, so the large kept images ring the centre instead of covering each other.
3. **Your most** appears beside the circle.
4. **Cut.** The images behind the composite enlarge, crop to their fragments' grid rectangles (turning grey as they go) and move into place while the rest of the map fades. The finished collage is drawn over them.

The visitor can watch it full screen and save it as a GIF (rendered in the browser with `gifenc`, about 25 seconds and a few MB). The shared results link (`/r/…`) shows the same animation. The results end with two still images to keep, each with a download link: the visitor's reshuffled map and their collage.

**A written reading.** Above the numbers, the results now say in words what happened, from templates filled with the visitor's data (no generated text):
- how many images they kept and let fade, and in which categories;
- which category drew them most and least, and how that compares with everyone;
- reading or looking: how much of the text they kept against the pictures;
- their longest look and how many images they rescued;
- in CLIP's terms, the clusters what they kept gathers around and the cluster they let fade most, using the names CLIP gave the map's clusters.

`/all` gives the same reading for the room, updated live.

![](figures/23_map_animation.png)

*Figure 23. Six frames of one test session's loop: the map, the reshuffle (kept images in the centre), the most beside it, the cut, the arranged pieces, the finished composite.*

**Before and after.** Figure 25 holds the reshuffle still. On the left is the CLIP map as it is; on the right are the same 1,000 images rearranged for three simulated visitors and for the room.

![](figures/25_maps_before_after.png)

*Figure 25. Before: all 1,000 grid images on their CLIP map. After: the same images reshuffled around what was kept by a visitor who kept mostly historic art, one who kept mostly news, one who kept mostly ads, and the room (all 36 simulated visitors). Kept images take the centre (the room: the 40 images it looked at longest), each ringed by the images most like it; the edge holds what is least like anything kept. Kept images grow with their dwell; images let fade shrink and dim. Drawn by the site's own code (`analysis/render_maps.py`).*

- **The map's islands dissolve.** In the CLIP map, art and the feed are separate continents (section D). After the reshuffle there is one disc, ordered by a single question: how close is each image to something this visitor kept?
- **Each visitor gets a different centre, and the ring around it shows their taste spreading.** The images that move inwards were never chosen; they rise only because they resemble something that was.
- **Nobody keeps just one thing.** The simulated visitors keep mostly one category but not only that one, so every centre is mixed. Real visitors will be the test.
- **The room's centre is mixed too.** With 36 visitors almost every image was kept by someone, so the room's map is crowded with large tiles. With real visitors, its centre will show what the room agrees on.

**The room, live.** `/all` is the collective page; the separate gallery (`/mosts`) is gone. It opens with two stages built the same way for everyone together, and neither is ever still:
- **The room's map** loops: the CLIP map, reshuffled by what the room looked at longest, the room's most beside it, then back to the map.
- **The room's composite** loops: the reshuffled map, cut into the room's composite, held, then back.

Every 20 seconds both check for new sessions; when there are some, they move on from where they are to the new arrangement, with no jump or reload. Each stage has a full-screen button, so the two can be projected on the wall during the presentation. Under each stage is its history: the room's map and composite as still images after every 10 sessions, and now, each with a download link.

![](figures/24_room_live.png)

*Figure 24. The room live on `/all`, with the 36 simulated visitors: the reshuffled map with the room's most beside it (left) and the room's composite (right).*

## K. First data: the team's pilot sessions

This data comes from the `/admin` export of 14 December: 14 sessions by 4 people on the team (P1–P4), with 2,705 images shown and 1,468 attention events. All are pilot sessions, most marked as tests. **All of them ran on the old 3 × 6 grid without batches**, so they show how the piece behaves, not how the new settings do. Names are in the export and are left out here. The numbers come from `analysis/session_data.py`.

![](figures/19_sessions.png)

*Figure 19. Every session: how long it ran, how many images it showed, and the share of them that were kept (looked at for at least 300 ms). Diamonds are gaze; hollow markers are sessions that were never ended (the tab was closed).*

**Sessions.** 8 of 14 sessions ended properly: 6 by the visitor, 1 at the 5-minute cap and 1 after the visitor stopped interacting. The other 6 were short tests whose tab was closed. The comparisons below use the 10 sessions that showed at least 90 images (S1–S10: 7 mouse, 3 gaze).

**The new timing is visible in the data.** An image nobody looks at stayed on the board 2.3 s in S1 and S2 (1 s grace + 1 s fade) and 4.3 s from S3 on (2 s + 2 s). The data shows exactly the setting each session ran with (Figure 22).

![](figures/20_kept_by_category.png)

*Figure 20. Left: the share of shown images that were kept, by category and input (the numbers in the bars are images shown). Right: median dwell on kept images.*

**Mouse vs gaze.** Gaze keeps more images (16 % of those shown, against 10 % with the mouse) and holds them longer (median look 0.49 s against 0.20 s). With a mouse the cursor rests on one tile and crosses others in one or two frames (the spikes at 17 and 33 ms in Figure 21). The eyes are always on something, and the gaze point is smoothed, so every look lasts longer.

**Categories.** With the mouse, art was kept more often than news and ads (12 % against 8 %), and kept ads were held shortest (0.41 s median against about 0.65 s). With gaze the order flips: ads were kept most (22 %). That rests on 3 gaze sessions, so it is a question for the real sessions, not a finding. The text images (news and text-heavy ads) were kept less than visual ones with the mouse (7.6 % against 10.7 %) but about the same with gaze (15.7 % against 16.5 %).

![](figures/21_looks_and_switching.png)

*Figure 21. Left: how long each look at a single tile lasted (log scale). The dashed line is the 300 ms needed to keep an image. Right: per session, how often attention moved to a new tile against the share kept.*

**Restless viewing keeps more.** Sessions where attention moved more often kept more images. To keep an image you have to go to it, so a still cursor lets the whole board fade. S5 is the exception: it moved very often (206 changes a minute) without keeping proportionally more, which looks like sweeping the mouse across the grid.

**Rescues.** Images are often saved only once they start to fade. 7.5 % of all images shown were looked at while fading, and **53 % of kept images were rescues**. The fade works as a call for attention, which is the point of the piece.

**First look.** A kept image was first looked at a median of 1.3 s (mouse) or 1.6 s (gaze) after it appeared, well inside the new 2 s grace.

**Within a session.** In 7 of 10 sessions, fewer images were kept in the last third than in the first: S8, for example, fell from 25 % to 3 %. Visitors seem to settle on what they already hold and let new images go. Kept images stay on the board, so attention also has fewer new tiles to go to.

![](figures/22_time_on_board.png)

*Figure 22. How long images stayed on the board. Images nobody looked at form two sharp peaks: 2.3 s under the old timing and 4.3 s under the new. Kept images stay much longer (the last bar collects everything over 40 s).*

**Gaze accuracy in use.** The three gaze sessions measured errors of 104–153 px on tiles of 206–276 px, that is 0.50–0.58 of a tile width. This is just under the 0.6 limit and worse than the 0.3 measured on Yolanda's laptop. Gaze works, but only just, at 3 × 6; bigger tiles (two rows, or a large screen) would give it more room.

**Limits.** This is pilot data from the people who built the piece. They knew how it worked and often tested a feature rather than looking. 34 attention events point to images that are missing from the export (cut off when a tab was closed). The export does not record the "Keep going?" answers. The real test is visitors on the new settings: 2 × 5, 2 s + 2 s, and batches.


## L. Can a RankNet predict attention?

The question: could a RankNet, trained on what people kept and what they let fade, predict which images they would have been drawn to, including images they were never shown? And where on the map does predicted attention differ from observed attention?

**Pairs, not labels.** Inside one session, an image that was kept beats an image that faded while both were on the board at the same time, in the same batch (text or visual). Among kept images, one held at least twice as long beats the other. Comparing only images that were on the board together cancels out timing, position and the difference between reading and looking. The 9 pilot sessions with enough data give 7,708 pairs. Each image is its CLIP vector. The score head is the one from our Week 9 RankNet (512 → 128 → 64 → 1), trained so that P(a beats b) = sigmoid(score a − score b); each result is the average of 5 runs. The simulated visitors are never used, because they were made by our own rule and a model would only learn that rule back. Script: `analysis/ranknet.py`.

Three tests, all on data the model did not train on:

- **A. The room → a new visitor.** Train on all sessions but one and predict the pairs of the one left out.
- **B. One visitor → later in their own session.** Use the first half of a session to predict the pairs in its second half.
- **C. Images never seen.** Split the images into 5 groups; each image is scored by a model trained without any pair that contains it.

![](figures/26_ranknet_accuracy.png)

*Figure 26. Share of pairs ordered correctly (0.5 = chance); bars are means, dots are sessions. A compares the RankNet with two simple predictors: each category's keep rate, and the CLIP target that picks the Most. B compares the room's RankNet with the visitor's own CLIP target from the first half of their session.*

![](figures/27_ranknet_predicted_vs_observed.png)

*Figure 27. Test C: for the 372 images shown at least twice, the predicted score (from a model that never trained on the image) against how often the image was actually kept.*

![](figures/28_ranknet_cloud.png)

*Figure 28. Observed against predicted attention on the CLIP map. Size: predicted attention (final model, all sessions). Solid: shown and kept; hollow: shown, never kept; grey: never shown. M marks the never-shown images it ranks highest ("missed"), S the images kept at least half the time that it ranks lowest ("surprises").*

**Result: with the pilot data it predicts at chance.**

- **A.** The linear RankNet orders 54 % of a new visitor's pairs correctly and the full RankNet 52 %, against 51 % for the CLIP target and 47 % for category keep rates. Sessions range from 38 % to 64 %.
- **B.** Within a session, nothing beats chance either: 48 % for the room's RankNet, 50 % for the visitor's own first half, 53 % for both together.
- **C.** For images it never trained on, the predicted score is unrelated to how often an image was kept (Spearman ρ = −0.02, p = 0.68).

That is a finding, not a failure of the method. 14 sessions by 4 people who built the piece, mostly testing features rather than looking, do not hold a taste that CLIP content can explain. Pairs are also noisy: an image that faded may never have been noticed, not rejected, especially with the mouse.

**What it would take.** The pipeline is ready for real visitors and reruns on a new `/admin` export. If a model beats chance on held-out sessions, Figure 28's "missed" images (what the room would have kept but never saw) and "surprises" (what people kept that CLIP cannot explain) become meaningful, and the same scores could enter the results animation as one more phase, the map re-sorted by predicted attention. Until then, Figure 28 shows the method, not a result, and the list of missed and surprising images (`analysis/figures/29_ranknet_missed_surprises.png`) stays out of the report.
