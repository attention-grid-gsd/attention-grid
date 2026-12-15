# Art Is All You Need · final report

*Group MYALY · SCI 6492 Quantitative Aesthetics · Fall 2026 · draft of 15 December 2026*

## Key concept

**Whatever you don't look at disappears.** Visitors see a grid of found images: museum art, modern art, newspaper front pages and ads. Nothing is explained. An image nobody looks at fades and is replaced; an image someone looks at stays, and the longer they look, the longer it lingers. A glance at a fading image brings it back. Once it is gone, it is gone.

What a visitor keeps is a portrait of their attention. Session by session, what everyone keeps is a portrait of ours.

## Why

Feeds, newsrooms and museums already sort images by the attention they get. What isn't looked at sinks, scrolls away or goes back to storage. That filter is usually invisible, and it runs on everyone else's looking as well as our own. Our piece turns the filter on the viewer: the visitor *is* the ranking, and they can watch it work while it happens.

Two questions run through the piece and the analysis:

- **A. Art against the feed.** Does art survive when it competes with front pages and ads?
- **B. Which art survives.** Within art, and within each category, which periods, media, styles and subjects get kept?

**From information to meaning.** Our first reference was Ryoji Ikeda's data works, in which thousands of simple elements (flickering numbers, letters, test patterns) add up to one collective experience. Ours is far smaller in scale and movement, but each element is an image that carries semantic and historical weight: an engraving from 1650, a front page from last week, an ad for detergent. So the piece is less an accumulation of visual information than an accumulation of *meaning*, and the question becomes how meaning shapes collective attention (Annie). The live projection `/room` (section O) brings this back to Ikeda directly: a black-and-white field of every session's images, set by what CLIP sees in them, flickering as people look.

## How the project answers the brief

The brief asks for cultural artifacts made **solely of found elements or fragments**, where the models from the course **select and assemble new forms out of existing components**, using an assemblage of models with at least **a classifier we trained (as deliberate bias)** and **a chorus of RankNets (surrogates of taste for individual team members)**, built from three kinds of dataset. The course theme is *all images are found*: generating an image is, at bottom, navigating a space of possible images and finding one.

| The brief asks for | What we made | Status |
|---|---|---|
| Artifacts made only of found elements | Per visitor: **their most** (a found image they have never seen), **their composite** (a collage of fragments cut from what they kept), **their reshuffled map**. For the room: the same three, rebuilt after every session. Made by hand from those: **posters** and **attention sculptures** on `/cloud` (section N). Shown live: the `/room` projection (section O). No pixel is generated anywhere. | Done |
| Models that select and assemble | **Select:** CLIP ViT-B/32 (similarity to what was kept and let go). **Cut:** Segment Anything (4,518 fragments). **Arrange:** a 12 × 12 grid for composites, a square-ring reshuffle for maps, image edges for sculptures. **Rank:** RankNet. | Done |
| A classifier we trained, as deliberate bias | The bias is deliberate and ours: we chose the four categories and the split between historic and modern at Impressionism, and the piece measures the world through them. The text/visual zones (section E) and the news subjects (section M) come from **zero-shot CLIP prompts**, not a trained classifier. The classifier we trained was in Assignment C, on video frames, and is not part of the piece. | **Gap:** a small classifier trained on our own labels (for example art vs the feed, or calm vs busy) to drive selection |
| A chorus of RankNets, one per team member | A RankNet is trained **for each visitor** on their own session, in the browser, and suggests "what you might have been drawn to". Another is trained for the room, and Annie's studio uses RankNet picks for swaps (section N). The pilot sessions are by the five of us, so each of us already has one. | **Partly:** the analysis (section L) trains one model on everyone; a chorus with one model per team member, compared side by side, is the next step |
| a. Components | 1,000 grid tiles (250 per category), their 4,518 SAM fragments, and a found pool of 1,000 more images that are never shown | Done |
| b. Semantic / aesthetic reference | The four categories; each image's **kind** (style, medium, product, news subject, section M); 12 CLIP clusters named by CLIP | Done |
| c. Object reference | The composites follow printed editorial (Swiss-grid) collage, and the sculptures follow cubist collage and architecture, but we did not collect a reference set of these to test the models on | **Gap** |

## What this report covers

Sections A–I cover the platform, the image pool, CLIP embeddings, the text and visual batches, segmentation, "The Most" and gaze tracking. Section J covers the animated map that shows visitors their results and the room. Section K looks at attention data from the team's 24 pilot sessions. Section L asks whether a RankNet can predict attention from it, and how the site now uses one. Section M asks what catches attention *within* each category: which kind of news, which style of modern art. Section N covers Annie's studio on `/cloud`, which turns attention into making: posters and 3D sculptures. Section O covers `/room`, the live projection for showing the piece in a room.

Every figure is in `analysis/figures/` as a PNG and can go straight into slides. Figures 15–17, 23–25, 31–33 and 34–36 use **simulated** visitors or test sessions, run through the site's own code, because few real sessions have used the new features yet.

## A. The piece

Visitors see a grid of found images: historic art, modern art, newspaper front pages and ads. Whatever they don't attend to fades and is replaced. Whatever they look at stays, and the longer they look, the longer it lingers. At the end they get two new artifacts built only from existing images: **their most**, an image they have never seen, chosen as the most like what they kept and the least like what they let go; and **their composite**, a dense collage of real fragments cut from the images they kept. The room accumulates the same two artifacts for everyone, live on `/all`, with a history of both after every session.

The course theme is *all images are found*. Nothing in the pipeline generates pixels. Images are selected (CLIP similarity), cut (segmentation into polygons) and arranged (a seeded layout). The composites are clipped from the original files at display time.

| Who | Built |
|---|---|
| Mo, Annie | Concept, decisions, accounts, MVP: grid engine, logging, results + QR, `/all`, `/admin`; the first 240 tiles, then 1,000 |
| Annie | The studio on `/cloud`: poster composer, RankNet and CLIP swaps, attention sculptures with STL export (section N) |
| Yolanda | Webcam gaze input: calibration, two engines (MediaPipe iris + ridge regression, and WebGazer), fallback to the mouse |
| Yasmine | Project lead: The Most (found + composite, personal + room), found pool, embeddings, segmentation, zones, timing and keep-going prompt, the animated maps, the RankNet (analysis and on the site), the live projection `/room` (section O), this report |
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

**Reading against looking, in the data.** We expected text to hold the eyes longer. In the pilot sessions it does not: once an image is kept, the median look is 0.45 s on text and 0.59 s on pictures with the mouse, and 0.70 s against 0.68 s with gaze (section K). Still, any difference in reading time would decide whose dwell counts more in a visitor's most and in the room. So the site now weighs each kept image's dwell against its own zone: dwell is divided by the median kept dwell of that zone (text or pictures), then rescaled to milliseconds. A front page read for a typical reading time then counts the same as a picture looked at for a typical looking time. The correction only applies when there are at least 5 kept images in each zone; otherwise dwell is used as it is. The same weighting is used for the room.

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

**Why the same most came back, and the fix (14 December).** One of us did the test three times and got the same most each time. Running all 23 real sessions through the rule showed two causes:

- **Nothing kept.** 7 sessions kept nothing, mostly short ones whose tab was closed. Their target points away from everything they let go, and that direction lands on almost the same ad every time: one bank ad was the most for 5 of them.
- **Hubs.** In CLIP space some images are close to almost everything. One modern painting was the most for 3 visitors with quite different tastes.

Four changes to the rule:

- **Centred cosine.** Similarity is now measured from the average of the found pool, so the direction that every image shares no longer decides the winner.
- **Hub penalty.** Each found image carries a hub score: its average similarity to its 10 nearest grid images (CSLS, as in cross-lingual word retrieval). The top 40 candidates are re-ranked by score minus hub score. The hub scores are computed once (`scripts/embeddings/hubness.mjs`).
- **Nothing kept.** The most is drawn from the 12 images furthest from what was let go, seeded by the session, so it is still reproducible.
- **Coming back.** A browser remembers its last 30 mosts and leaves them out, so a visitor who plays again always gets a new image.

With the plain rule, the 23 real sessions gave 17 different mosts, and one image won 5 times. With the new rule they give 21 different mosts, and no image wins more than twice. For the 36 simulated visitors, the centred cosine alone gives 26 different mosts and the hub penalty raises that to 32.

**Composites are not all newsprint.** At most a third of a composite's fragments may come from text images (front pages, wordy ads). If a visitor kept mostly text, the composite is topped up with the picture fragments closest to their target.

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

**Changed on 14 December**

| What | Before | Now | Why |
|---|---|---|---|
| The Most | plain cosine to the target | centred cosine, hub penalty, seeded pick when nothing was kept, a browser's last 30 mosts left out | the same most kept coming back (section G) |
| Dwell | milliseconds as measured | divided by the median kept dwell of the image's zone (text or pictures) | reading and looking count the same (section E) |
| Composite | any fragments | at most a third from text images | composites were mostly newsprint |
| Maps | a spiral (a disc) | a grid: the t-SNE mosaic, reshuffled into square rings | the mosaic reads better, and stays a grid (section J) |
| The room | history after every 10 sessions; stages sampled a few moments | stages play every session in order, both in step; gallery after every 5 sessions and now | the room changes with each visitor |
| Results page | QR code beside the results | a large "See the room, live" button on top; the QR code at the bottom | more width for the pictures |
| Simulated visitors | one kind of visitor; text read 2× longer | six kinds; text about a third of what is shown, read as long as pictures, as in the real sessions | the room's composite was mostly text |

**Changed on 15 December**

| What | Before | Now | Why |
|---|---|---|---|
| Reshuffle | images entered each ring in order of angle, so the map seemed to rotate | each ring is filled in a seeded random order, and images start moving at random moments | the reshuffle read as a spin, not a shuffle |
| `/cloud` | an explorable map | a studio: posters, RankNet and CLIP swaps, attention sculptures, STL export (Annie, section N) | something to make and take home |
| Results page | composite and most | a **Build your own →** link beside the composite opens the studio with the visitor's kept images, and RankNet suggestions trained on what they kept and let go | joins the results to the studio |
| Showing the piece | `/all` on a second screen | `/room`, a live projection fed by the visitor's window (section O) | the room can watch someone look |

## J. The map, reshuffled: results as an animation

The CLIP map (section D) is now part of what everyone sees. At the end of a session the results open with an animation that loops:

1. **The map.** All 1,000 grid images as the t-SNE mosaic of Figure 7: each image in its own cell, as close as possible to its place on the CLIP map.
2. **Reshuffled by you.** Every image moves to a new cell, and the result is still a grid. The images the visitor kept take the centre as larger tiles (2 × 2 to 4 × 4 cells, by dwell), the longest-held in the very middle. Around them, in square rings, come the images most like any one of them (highest CLIP similarity to the nearest kept image), and the outer ring holds what is least like anything they kept. Images they let fade dim.
3. **Your most** appears in the corner.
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

*Figure 23. Six frames of one test session's loop: the mosaic, the reshuffle into a grid (kept images in the centre as larger tiles), the most in the corner, the cut, the arranged pieces, the finished composite.*

**Before and after.** Figure 25 holds the reshuffle still. On the left is the CLIP map as it is; on the right are the same 1,000 images rearranged for three simulated visitors and for the room.

![](figures/25_maps_before_after.png)

*Figure 25. Before: all 1,000 grid images as the CLIP mosaic. After: the same images reshuffled around what was kept by a simulated visitor who kept mostly historic art, one who kept mostly news, one who kept mostly ads, and the room (all 36 simulated visitors). Kept images take the centre as larger tiles (the room: the 40 images it looked at longest), ringed by the images most like them; the outer ring holds what is least like anything kept. Images let fade dim. Drawn by the site's own code (`analysis/render_maps.py`).*

- **The map's islands dissolve.** In the CLIP mosaic, art and the feed are separate continents (section D). After the reshuffle there is one square, ordered from the centre out by a single question: how close is each image to something this visitor kept?
- **Each visitor gets a different centre, and the ring around it shows their taste spreading.** The images that move inwards were never chosen; they rise only because they resemble something that was.
- **Nobody keeps just one thing.** The simulated visitors keep mostly one category but not only that one, so every centre is mixed. Real visitors will be the test.
- **The room's centre is mixed too.** With 36 visitors of six kinds, the room's 40 longest-held images take in all four categories. With real visitors, its centre will show what the room agrees on.

**The room, live.** `/all` is the collective page. It opens with two stages built the same way for everyone together. Neither is ever still, and neither goes back to the original map unless the page is reloaded:

- **The room's map** starts as the mosaic and reshuffles into the room's map after session 1. Then it moves on one session at a time, in order (after session 2, 3, … up to now), with the room's most in the corner at the end. Then it starts again from session 1, never from the original map. A **revert to original map** button shows the mosaic again and holds it until it is pressed a second time.
- **The room's composite** starts as the mosaic and is cut straight into the room's composite after session 1. After that it goes from composite to composite through the same sessions: the old pieces stay while the new ones fly out from among them to their places.

The two stages run **in step, on one clock**: at any moment both show the room after the same session, with the same caption ("after session 9 of 36 · Dec 8"). Each session gets 4 seconds, 2.5 of movement and 1.5 held, and the newest session is held a little longer. So the map and the composite can be compared directly, and the room can be watched building up session by session.

Every 20 seconds both stages check for new sessions. When one comes in, both **fast-forward** like a time lapse, at 0.4 s a session (at most about 10 s), from the session on screen to the new one. They hold it, then carry on with the round from session 1, with no jump or reload. The room is recomputed after **every** session (it was every 10).

For projecting, each stage has its own full-screen button, and one more button shows **both side by side in one full screen** (Figure 24).

Below the stages the page goes: a short written reading of the room (in two columns), the room's most and composite, then **the room over time**. This is one horizontal strip along a time line, with one card for every 5 sessions and one for now: the room's map and composite as they were then, each with a download link. The newest card is on the right, and the strip scrolls sideways; it is not a grid. At the end of the page comes the RankNet row (section L), then the bar charts.

![](figures/24_room_live.png)

*Figure 24. `/all` in the side-by-side full screen, with the 36 simulated visitors and the real sessions: the room's map as a grid (left) and the room's composite (right).*

## K. First data: the team's pilot sessions

This data comes from the `/admin` export of 14 December: **24 sessions by 5 people on the team** (P1–P5), with 3,359 images shown and 2,113 attention events. All are pilot sessions, most marked as tests. S1–S20 ran on the old 3 × 6 grid without batches. **S21–S24 are the first sessions on the new settings**: 2 × 5 (278 px tiles), the "Keep going?" prompt, two with the mouse and two with gaze. Names are in the export and are left out here. The numbers come from `analysis/session_data.py`.

![](figures/19_sessions.png)

*Figure 19. Every session: how long it ran, how many images it showed, and the share of them that were kept (looked at for at least 300 ms). Diamonds are gaze; hollow markers are sessions that were never ended (the tab was closed).*

**Sessions.** 15 of 24 sessions ended properly: 8 by the visitor, 4 at the "Keep going?" prompt, 2 at the 5-minute cap and 1 after the visitor stopped interacting. The other 9 were short tests whose tab was closed, most within a few seconds. The comparisons below use the 12 sessions that showed at least 90 images (S1–S10, S23 and S24: 7 mouse, 5 gaze).

**The new timing is visible in the data.** An image nobody looks at stayed on the board 2.3 s in S1 and S2 (1 s grace + 1 s fade) and 4.3 s from S3 on (2 s + 2 s). The data shows exactly the setting each session ran with (Figure 22).

**Bigger tiles, much more attention.** The four 2 × 5 sessions kept **52 %** of the images they showed, with the mouse (51 %) and with gaze (52 %) alike. The nine full 3 × 6 sessions kept 12 % (mouse 11 %, gaze 16 %). Both settings use the same 2 s + 2 s timing, so the difference comes from the grid: 10 large tiles instead of 18 smaller ones. This is the clearest effect in the data, but all four 2 × 5 sessions are by one person, who knew the piece well. It needs visitors to confirm it.

![](figures/20_kept_by_category.png)

*Figure 20. Left: the share of shown images that were kept, by category and input (the numbers in the bars are images shown). Right: median dwell on kept images. Gaze includes the two 2 × 5 gaze sessions, which keep much more.*

**Mouse vs gaze.** Gaze keeps more images and holds them longer: the median look is 0.47 s with gaze against 0.20 s with the mouse. With a mouse the cursor rests on one tile and crosses others in one or two frames (the spikes at 17 and 33 ms in Figure 21). The eyes are always on something, and the gaze point is smoothed, so every look lasts longer.

**Categories.** With the mouse, art was kept more often than news and ads (11–12 % against 8 %). With gaze the order changes: ads 32 %, modern art 30 %, historic art 28 % and news 21 %. News is kept least with both inputs. **Reading against looking:** with the mouse, text images (news and text-heavy ads) were kept less than pictures (7.6 % against 10.7 %) and looked at more briefly (median 0.45 s against 0.59 s). With gaze, text was kept a little more (31 % against 26 %) and for the same time (0.70 s against 0.68 s). So reading does not take longer here, but the site now weighs dwell by zone anyway (section E), so a difference would not skew the most.

![](figures/21_looks_and_switching.png)

*Figure 21. Left: how long each look at a single tile lasted (log scale). The dashed line is the 300 ms needed to keep an image. Right: per session, how often attention moved to a new tile against the share kept.*

**Restless viewing keeps more.** Sessions where attention moved more often kept more images (Spearman ρ = 0.81 over the 12 full sessions). To keep an image you have to go to it, so a still cursor lets the whole board fade.

**Rescues.** Images are often saved only once they start to fade. 9.5 % of all images shown were looked at while fading, and **49 % of kept images were rescues**. The fade works as a call for attention, which is the point of the piece.

**First look.** A kept image was first looked at a median of 1.3 s (mouse) or 1.4 s (gaze) after it appeared, well inside the 2 s grace.

**Within a session.** In 8 of 12 sessions, fewer images were kept in the last third than in the first: S8, for example, fell from 25 % to 3 %. Visitors seem to settle on what they already hold and let new images go. Kept images stay on the board, so attention also has fewer new tiles to go to.

![](figures/22_time_on_board.png)

*Figure 22. How long images stayed on the board. Images nobody looked at form two sharp peaks: 2.3 s under the old timing and 4.3 s under the new. Kept images stay much longer (the last bar collects everything over 40 s).*

**Gaze accuracy in use.** The five gaze sessions measured errors of 102–153 px. On the 3 × 6 tiles (206–276 px) that is 0.50–0.58 of a tile width, just under the 0.6 limit. On the 2 × 5 tiles (278 px) it is 0.37–0.40, well inside it. Two rows give gaze the room it needs.

**Limits.** This is pilot data from the people who built the piece. They knew how it worked and often tested a feature rather than looking. 134 attention events point to images that are missing from the export (cut off when a tab was closed). The export does not record the "Keep going?" answers. The new settings have only four sessions so far, all by one person.

## L. Can a RankNet predict attention?

The question: could a RankNet, trained on what people kept and what they let fade, predict which images they would have been drawn to, including images they were never shown? And where on the map does predicted attention differ from observed attention?

**Pairs, not labels.** Inside one session, an image that was kept beats an image that faded while both were on the board at the same time, in the same batch (text or visual). Among kept images, one held at least twice as long beats the other. Comparing only images that were on the board together cancels out timing, position and the difference between reading and looking. The 14 pilot sessions with enough data (all 24 sessions of the 14 December export, minus the short ones) give 9,286 pairs. Each image is its CLIP vector. The score head is the one from our Week 9 RankNet (512 → 128 → 64 → 1), trained so that P(a beats b) = sigmoid(score a − score b); each result is the average of 5 runs. The simulated visitors are never used, because they were made by our own rule and a model would only learn that rule back. Script: `analysis/ranknet.py`.

Three tests, all on data the model did not train on:

- **A. The room → a new visitor.** Train on all sessions but one and predict the pairs of the one left out.
- **B. One visitor → later in their own session.** Use the first half of a session to predict the pairs in its second half.
- **C. Images never seen.** Split the images into 5 groups; each image is scored by a model trained without any pair that contains it.

![](figures/26_ranknet_accuracy.png)

*Figure 26. Share of pairs ordered correctly (0.5 = chance); bars are means, dots are sessions. A compares the RankNet with two simple predictors: each category's keep rate, and the CLIP target that picks the Most. B compares the room's RankNet with the visitor's own CLIP target from the first half of their session.*

![](figures/27_ranknet_predicted_vs_observed.png)

*Figure 27. Test C: for the 530 images shown at least twice, the predicted score (from a model that never trained on the image) against how often the image was actually kept.*

![](figures/28_ranknet_cloud.png)

*Figure 28. Observed against predicted attention on the CLIP map. Size: predicted attention (final model, all sessions). Solid: shown and kept; hollow: shown, never kept; grey: never shown. M marks the never-shown images it ranks highest ("missed"), S the images kept at least half the time that it ranks lowest ("surprises").*

**Result: a little better than chance, not yet reliably.**

- **A.** The linear RankNet orders 56 % of a new visitor's pairs correctly and the full RankNet 53 %, against 49 % for the CLIP target and 48 % for category keep rates. The linear model is above chance for 9 of 14 sessions and the full one for 10, but across sessions neither is significant (Wilcoxon p = 0.07 and 0.08). Sessions range from 42 % to 74 %.
- **B.** Within a session, the room's RankNet gets 55 % of the second half right, the visitor's own first half 50 %, and both together 56 % (p = 0.10 and 0.09).
- **C.** For images it never trained on, the predicted score is still unrelated to how often an image was kept (Spearman ρ = 0.03, p = 0.53, 530 images).

With 9 pilot sessions it was at chance (52–54 %). With 14 it moves up a little, in the direction a real effect would. Still, 14 sessions by 5 people who built the piece cannot settle it, and pairs are noisy: an image that faded may never have been noticed, not rejected.

**On the site.** A small RankNet now runs on the site itself, in the browser. It is the linear version, because that did best in test A. It learns one weight per CLIP dimension from pairs in the data: a kept image beats a faded one shown in the same zone. Then it ranks the 1,000 found images, which nobody is ever shown.

- **Your results** end with **"What you might have been drawn to"**: six found images, from a model trained only on that visitor's session.
- **`/all`** shows **"What the room might be drawn to next"**: six found images, from a model trained on every session.

Each says how it was tested: it is trained on 80 % of the images and checked on pairs among the other 20 %, and the share it got right is printed, with "read these as a guess" when it is under 58 %. It trains in well under a second (`src/ranknet.js`, with tests in `src/ranknet.test.js`).

**What it would take.** The pipeline reruns on each new `/admin` export. If the models beat chance clearly on held-out sessions, Figure 28's "missed" images (what the room would have kept but never saw) and "surprises" (what people kept that CLIP cannot explain) become meaningful. Until then, Figure 28 shows the method, not a result, and the list of missed and surprising images (`analysis/figures/29_ranknet_missed_surprises.png`) stays out of the report.

## M. What catches attention within each category

Categories are coarse: "news" holds a fire on page one and a basketball score. To see what catches attention *within* a category, every grid image now has a **kind** (`scripts/embeddings/kinds.py`, saved in `public/cloud/kinds.json`):

- **Ads:** the product, from the MAdVerse metadata (food, electronics, drinks, cosmetics and so on).
- **Modern art:** the WikiArt style (Expressionism, Art Nouveau, Minimalism and so on).
- **Historic art:** the medium, from the Art Institute of Chicago metadata (print, drawing and watercolour, textile, photograph and so on).
- **News:** the subject of the front page. There is no metadata for this, so CLIP chooses among ten fixed subjects ("a newspaper front page about politics, an election or government", "… sports", "… a fire, flood, storm or disaster", and so on). A front page carries many stories, so this label is approximate: it mostly follows the lead photo.

For each kind with at least 15 appearances, Figure 30 shows the share kept, with a 95 % interval from resampling whole sessions (looks within one session are not independent).


![](figures/30_within_category.png)

*Figure 30. Within each category, the share of appearances kept, by kind (all 24 sessions). The dashed line is the whole category; the number after each kind is how often it appeared. p is a χ² test of whether the kinds differ.*

- **Modern art: minimalism and Art Nouveau hold the eye; cubism and pop art do not.** Minimalism was kept 42 % of the time, Art Nouveau 26 %, against 20 % for modern art overall. Cubism (9 %), pop art (8 %) and analytical cubism (0 of 18) were kept least. This is the only category where the kinds clearly differ (χ² p = 0.004). Even so, the intervals are wide and minimalism appeared only 26 times. One guess: a few calm, large shapes are easy to take in during a short look, while dense, broken-up surfaces are not.
- **Historic art: textiles first, photographs last.** Textiles were kept 28 % of the time, drawings and watercolours 20 %, prints 18 % and photographs 10 % (p = 0.13). Colour and pattern seem to beat monochrome on paper. This fits the segmentation (section F), where prints are mostly blank paper with fine lines.
- **News: health and science first, sports last.** Front pages led by health and science were kept 18 % of the time, against 13 % for news overall; sports were kept least (6 %). The differences are within noise (p = 0.59), and the subjects are CLIP's approximate reading.
- **Ads: food and clothing first, cosmetics and banks last.** Food (25 %) and body wear (24 %) ads were kept most; cosmetics (12 %), vehicles (13 %) and banks (16 %) least. Also within noise (p = 0.57).

**On the site.** The written readings now name the kinds. For a visitor: "Within each kind of image, what held you: in modern art, expressionism (3 of the 5 you kept) …". For the room: "Within each category, what catches attention most: modern art, minimalism (42 % kept, against 20 % for all modern art) …". Both are updated live, with the same 15-appearance minimum for the room. On `/all`, after the survival and attention-index bars, a bar chart **What we focus on within each category** shows the top five kinds in each category by share kept, next to the category's own rate, from every session in the room.

**Limits.** 24 pilot sessions are not enough to rank kinds with confidence; only the modern-art result passes a test, and that test treats every look as independent. The same analysis reruns on each new `/admin` export.

## N. From attention to making: the studio on `/cloud` (Annie)

The grid is passive: a visitor only decides what to look at. The studio gives them something to make from what they looked at, and something to take home. In Annie's words, it gives people "more agency in transforming their attention data into something personal and creative". It starts from the CLIP map on `/cloud`, where a visitor picks up to 12 images, or from a visitor's results through **Build your own →**, which opens it with the images they kept.


![](figures/34_cloud_poster.png)

*Figure 34. The poster studio on `/cloud`, started from RankNet picks: layers on the left, the poster in the middle, the selected layer's tools on the right.*

**01 Creative canvas.** Select images from the cloud, then crop, recolour, adjust transparency, resize and compose a collage on a 2,000 × 2,500 px poster. Each layer can be masked (rectangle or ellipse), blended (multiply, screen, overlay), moved to the front or back and undone; the paper colour can be changed, and the poster saved as a PNG.

**02 RankNet and CLIP.** Any layer can be replaced from three lists: **CLIP · Similar** (the images closest to it), **CLIP · Unexpected** (images far from it, for contrast) and **RankNet · Your picks** (found images ranked by a RankNet trained in the browser on the visitor's session). Started from **Build your own**, the RankNet is trained on what the visitor kept against what they let go, and its picks come from the found pool, which they never saw.

**03 Attention sculpture.** A selection becomes a 3D composition (three.js) whose colours, materials and forms come from the images themselves. There are two directions:

- **Cubist collage.** Each image becomes a piece (a cut-out, a folded fan or a loop) set in space and linked by wires. The visitor can trace their own outline on the source image to cut a piece; its material is sampled from the pixels inside that outline, or chosen (silver, porcelain, copper, obsidian, or the original image).
- **Architecture.** Long straight edges found in the images (a weighted Hough transform that ignores scattered texture) guide the columns, levels and braces of a structure, with a choice of support (atelier, steel, concrete, solid colour).

Pieces can be edited one at a time, replaced from RankNet picks, moved in relation to each other, and exported: the view as a PNG, and, in the cubist-collage direction, a selected piece as a **watertight STL** for 3D printing (each section is a closed surface around one axis, so the mesh has no holes; tests in `src/sculpture.test.js`).


![](figures/35_cloud_sculpture.png)

*Figure 35. An attention sculpture in the cubist-collage direction, built from the same picks. Every surface is cut from a found image.*

![](figures/36_cloud_architecture.png)

*Figure 36. The same picks in the architecture direction: edges in the images set the columns, levels and braces; the forms and their glaze are sampled from the images. Preview and PNG only.*

**Why it matters for the brief.** The studio is the most direct answer to "select and assemble new forms out of existing components": CLIP and a RankNet select, the visitor assembles, and nothing is generated. It also moves the piece from images to objects, which the brief names (sculpture, building).

**Limits.** The swap lists can show the same image twice. Sculpture edits reset when the visitor leaves the view, and STL export is one piece at a time; disconnected parts, scale and supports need checking before printing.

## O. The room, live: a projection after Ikeda

`/room` is made to be projected while someone uses the piece. It runs in a second window of the same browser as the grid. The grid sends what happens to every tile to it as it happens (a `BroadcastChannel`, so nothing goes through a server), and every 5 seconds it reads all other sessions from the database's public view (`v_most_exposures`, no names). If the database cannot be reached, it carries on with the visitor in front of it. It writes nothing, and nothing it does can affect the grid.


![](figures/31_room_live_map.png)

*Figure 31. `/room` during a session (colour version). Centre: every grid image at its place on the CLIP map, by cluster; brightness is how much the room has looked at it, size how long. Right: "The forgotten", every session's lost images, newest first, each with a four-character session code. Bottom left: the visitor's grid, live, with a line to where the image they are looking at sits on the map. Bottom: the room's numbers, with ticks for this visitor. A statement fills the screen at regular intervals.*

**Live.** While a visitor looks, their tiles flash on the map, sound a tone per category, and break into noise when they are lost. Press **W** (warp) and the map slowly pulls what the room looks at towards the centre and pushes the never-looked-at out.

**Statements.** In the manner of Jenny Holzer's *Truisms*, short statements fill the screen, made only from fixed templates and live numbers, with no generated text. They alternate between YOU and THE ROOM, and say what kind of image we look at or ignore within each category, for example: `WE LOOK AT NEWS ABOUT DISASTER 2.1× LONGER THAN AT OTHER NEWS.`, `WE IGNORE ADS FOR TRAVEL: 78% LEFT WITHOUT A GLANCE.`, `TOGETHER, WE HAVE FORGOTTEN 2,962 IMAGES.`

**After a session** the projection goes on by itself:

1. the end statements (`YOU KEPT 12. YOU LOST 40.`, then the room's);
2. **the visitor's animation, full screen**: all 1,000 images reshuffled around what they kept, their most, then cut into their composite (section J);
3. **their results for 20 seconds**: totals, attention index against the room, their most, their composite, the room's composite, and what they **kept** beside what they **lost** (Figure 32);
4. **the room's animation**: the room's map and composite side by side, session by session, with statements over them. Underneath, bar graphs move on with each session shown: survival and attention index per category, and each category's five best-kept kinds (Figure 33). It runs until the next visitor starts.


![](figures/32_room_results.png)

*Figure 32. The visitor's results on `/room`: kept (solid) beside lost (dimmed, dashed).*


![](figures/33_room_loop_bars.png)

*Figure 33. The room's animation, with the bar graphs for the sessions shown so far.*

**Black and white, or colour.** The page is black and white throughout, closer to Ikeda. With `?color=1` the text and frame stay black and white, but the images and composites keep their colours. Keys for whoever runs the room are listed small at the bottom right (full screen, mute, images, warp, statements, reset, results, room animation).

**Limits.** Other laptops' sessions appear only once the database migration that creates the public view has been run in production; until then the room shows the visitor in the same browser and the simulated sessions. The visitor's window must stay full width so the grid keeps its layout. Simulated sessions are mixed in unless `?demo=0`.
