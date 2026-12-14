"""Figures for the report and presentation: the build, the image pool, CLIP embeddings,
text/visual zones, segmentation, The Most (on simulated visitors) and gaze tracking.

Needs: public/embeddings, public/segments, public/tiles (+ public/found), and
analysis/out/simulated_mosts.json (run `node analysis/simulate.mjs` first).
Writes analysis/figures/*.png. Style: YB design kit, mono (two colours, no colour coding).

    uv run --project "C:\\Harvard GSD Hard Drive Copy\\VSCode Quant" python analysis/make_figures.py [--only 06,07]
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, r"C:\Harvard GSD Hard Drive Copy\00 YB Design Kit\python")
import yb_style  # noqa: E402

import matplotlib  # noqa: E402
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import FancyArrowPatch, Rectangle  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "public"
FIG = ROOT / "analysis" / "figures"
OUT = ROOT / "analysis" / "out"
SEED = 7

yb_style.use("mono", "white")   # white field, black marks: matches the site and prints well
FG = yb_style.fg
SUBS = ["art_historic", "art_modern", "news", "ads"]
LABEL = {"art_historic": "historic art", "art_modern": "modern art", "news": "news", "ads": "ads"}
# Mono encoding: art = squares, non-art = circles; historic / news filled, modern / ads hollow.
MARK = {"art_historic": ("s", True), "art_modern": ("s", False), "news": ("o", True), "ads": ("o", False)}
SHADE = {"art_historic": 1.0, "art_modern": 0.6, "news": 0.35, "ads": 0.15}
HATCH = {"art_historic": "", "art_modern": "////", "news": "....", "ads": ""}


# ------------------------------------------------------------------ data

def load_json(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


def dequant(q, scale):
    v = q.astype(np.float32) / scale
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


class Data:
    def __init__(self):
        self.tiles = load_json(PUB / "tiles" / "manifest.json")
        fm = PUB / "found" / "manifest.json"
        self.found = load_json(fm) if fm.exists() else []
        for f in self.found:
            f["pool"] = "found"
        for t in self.tiles:
            t["pool"] = "grid"
        self.by_id = {i["id"]: i for i in self.tiles + self.found}
        ids = load_json(PUB / "embeddings" / "ids.json")
        q = np.fromfile(PUB / "embeddings" / "vectors.bin", dtype=np.int8).reshape(ids["count"], ids["dim"])
        self.ids = [it["id"] for it in ids["items"]]
        self.V = dequant(q, ids["scale"])
        self.row = {i: k for k, i in enumerate(self.ids)}
        fr = PUB / "segments" / "fragments.json"
        self.frag = load_json(fr) if fr.exists() else None
        if self.frag:
            fq = np.fromfile(PUB / "segments" / "vectors.bin", dtype=np.int8).reshape(self.frag["count"], self.frag["dim"])
            self.FV = dequant(fq, self.frag["scale"])
            self.frags = {f["id"]: f for f in self.frag["items"]}
            self.frags_by_image = {}
            for f in self.frag["items"]:
                self.frags_by_image.setdefault(f["image"], []).append(f)
        sim = OUT / "simulated_mosts.json"
        self.sim = load_json(sim) if sim.exists() else None

    def path(self, iid):
        i = self.by_id[iid]
        return PUB / ("found" if i.get("pool") == "found" else "tiles") / i["file"]

    _cache = {}

    def img(self, iid, size=None):
        key = (iid, size)
        if key not in self._cache:
            im = Image.open(self.path(iid)).convert("RGB")
            if size:
                im = im.resize((size, size), Image.LANCZOS)
            self._cache[key] = im
        return self._cache[key]


def save(fig, name, note=None):
    FIG.mkdir(parents=True, exist_ok=True)
    if note:
        fig.text(0.0, -0.02, note, fontsize=7.5, color=FG(0.5), ha="left", va="top", wrap=True)
    fig.savefig(FIG / name, dpi=200)
    plt.close(fig)
    print("  wrote", name)


def save_pil(im: Image.Image, name):
    FIG.mkdir(parents=True, exist_ok=True)
    im.save(FIG / name)
    print("  wrote", name)


def caption(ax, text, y=-0.08):
    ax.text(0, y, text, transform=ax.transAxes, fontsize=7.5, color=FG(0.6), va="top")


def subcat_legend(ax, subs=SUBS, extra=None, loc="upper right"):
    hs = []
    for s in subs:
        m, filled = MARK[s]
        hs.append(ax.scatter([], [], marker=m, s=28, facecolor=FG(1) if filled else "none", edgecolor=FG(1), linewidth=0.8, label=LABEL[s]))
    if extra:
        hs += extra
    ax.legend(handles=hs, loc=loc, fontsize=7.5, handletextpad=0.3, borderaxespad=0.2)


# ------------------------------------------------------------------ geometry shared with the site (src/style.css)

def tile_px(rows, cols, vw=1440, vh=780, header=44, footer=28, margin=16, gap=4):
    w = (vw - 2 * margin - (cols - 1) * gap) / cols
    h = (vh - header - footer - 2 * margin - (rows - 1) * gap) / rows
    return min(w, h)


CM_PER_PX_13IN = 28.6 / 1440   # 13" MacBook Air: ~28.6 cm wide panel, 1440 CSS px default scaling


# ------------------------------------------------------------------ 01 architecture

def fig01(d):
    fig, ax = plt.subplots(figsize=(11, 6.6))
    ax.set_xlim(0, 100); ax.set_ylim(0, 62); ax.axis("off")

    def box(x, y, w, h, title, lines, dashed=False, weight=1.0):
        ax.add_patch(Rectangle((x, y), w, h, fill=False, edgecolor=FG(weight), linewidth=0.9, linestyle=(0, (3, 2)) if dashed else "-"))
        ax.text(x + 1, y + h - 1.4, title.upper(), fontsize=7.5, fontweight="bold", va="top")
        ax.text(x + 1, y + h - 4.2, "\n".join(lines), fontsize=6.6, va="top", color=FG(0.75), linespacing=1.35)

    def arrow(x0, y0, x1, y1, text=None, dashed=False):
        ax.add_patch(FancyArrowPatch((x0, y0), (x1, y1), arrowstyle="-|>", mutation_scale=8, color=FG(0.8), linewidth=0.8,
                                     linestyle=(0, (3, 2)) if dashed else "-"))
        if text:
            ax.text((x0 + x1) / 2 + 0.6, (y0 + y1) / 2, text, fontsize=6, color=FG(0.55), va="center")

    ax.text(0, 61.5, "OFFLINE · PYTHON ON A LAPTOP (RTX 5070)", fontsize=7, color=FG(0.5), va="top")
    box(0, 46, 22, 13, "Sources", ["Art Institute of Chicago API", "WikiArt (Hugging Face)", "MAdVerse (Zenodo)", "Freedom Forum front pages"])
    box(26, 46, 22, 13, "found_pool/fetch.py", ["1,000 images never shown", "400 px WebP · 1 req/s", "→ public/found/"], dashed=False)
    box(52, 46, 22, 13, "embeddings/embed.py", ["CLIP ViT-B-32 (OpenAI)", "2,000 × 512 int8", "+ text_zone.py: text / visual"])
    box(78, 46, 22, 13, "segments/segment.py", ["SAM ViT-B masks → ≤ 8 polygons", "per tile + CLIP per fragment", "no cut-out files saved"])
    arrow(22, 52.5, 26, 52.5); arrow(48, 52.5, 52, 52.5); arrow(74, 52.5, 78, 52.5)

    ax.text(0, 43.5, "BROWSER · VITE + PLAIN JS (STATIC FILES ON VERCEL)", fontsize=7, color=FG(0.5), va="top")
    box(0, 33, 20, 8.5, "Attention source", ["mouse.js · hover", "gaze.js · webcam (iris | WebGazer)"])
    box(0, 24, 20, 8, "sampler.js", ["category weights · no repeats", "text zone / visual zone"])
    box(24, 24, 24, 17, "grid.js", ["tile life cycle:", "enter → grace → attended", "→ linger (k × dwell) → fade", "→ gap → replace", "3 × 5 · zones · keep-going prompt"])
    box(54, 24, 46, 17, "End screen", ["results.js    metrics + poster", "most.js       target vector, MMR, seeded layout", "composite.js  clips tiles with polygons on a canvas", "mostView.js   your most · your composite · made of"])
    arrow(20, 37, 24, 37); arrow(20, 28, 24, 28); arrow(48, 32.5, 54, 32.5)
    ax.text(48.4, 33.6, "exposures", fontsize=6, color=FG(0.55))
    for x in (61, 89):
        arrow(x, 46, x, 41, dashed=True)
    ax.text(62, 43.6, "vectors, fragments", fontsize=6, color=FG(0.55))

    ax.text(0, 21.5, "SUPABASE · POSTGRES WITH ROW-LEVEL SECURITY", fontsize=7, color=FG(0.5), va="top")
    box(0, 4, 30, 15, "Tables", ["sessions  (+ most_*, n_continues)", "exposures · attention_events", "config · images · admin_secret", "visitors may insert, not read"])
    box(34, 4, 30, 15, "Functions (security definer)", ["end_session_v2 · save_session_most", "get_session_result · collective_stats", "admin: update_config, export_data"])
    box(68, 4, 32, 15, "Views (no names)", ["v_most_exposures  hashed session key", "v_mosts            saved mosts", "→ /r/<id> · /all · /mosts · /admin"])
    arrow(36, 24, 40, 19)
    ax.text(41, 22.2, "logger.js: every 5 s + at the end", fontsize=6, color=FG(0.55))
    arrow(85, 24, 85, 19)
    save(fig, "01_architecture.png", "Figure 1. The system. Offline scripts turn found images into vectors and polygons; the browser runs the grid and computes each visitor's most; Supabase stores sessions without exposing names.")


# ------------------------------------------------------------------ 02 timing old vs new

def fig02(d):
    fig, axes = plt.subplots(2, 1, figsize=(10, 4.4), sharex=True)
    for ax, (name, grace, fade) in zip(axes, [("before · 3×6 · grace 1 s · fade 1 s", 1.0, 1.0), ("now · 3×5 · grace 2 s · fade 2 s", 2.0, 2.0)]):
        enter, gap = 0.3, 1.0
        lanes = []
        # unattended tile
        t = 0; seg = []
        for lab, dur, a in [("fade in", enter, 0.3), ("grace", grace, 1.0), ("fade", fade, 0.5), ("gap", gap, 0.08)]:
            seg.append((t, dur, a, lab)); t += dur
        lanes.append(("not looked at", seg, enter + grace + fade))
        # looked at for 1.5 s, half a second after it appears
        seg = []; t = 0
        for lab, dur, a in [("fade in", enter, 0.3), ("grace", 0.2, 1.0), ("attended 1.5 s", 1.5, 1.0), ("linger 1.0 × 1.5 s", 1.5, 0.75), ("fade", fade, 0.5), ("gap", gap, 0.08)]:
            seg.append((t, dur, a, lab)); t += dur
        lanes.append(("looked at for 1.5 s", seg, enter + 0.2 + 1.5 + 1.5 + fade))
        for k, (lane, segs, life) in enumerate(lanes):
            y = 1 - k
            for (x, w, a, lab) in segs:
                hatch = "////" if lab.startswith("attended") else None
                ax.barh(y, w, left=x, height=0.55, color=FG(a), hatch=hatch, edgecolor=yb_style.bg() if hatch else None, linewidth=0)
                if w >= 0.9:
                    box = dict(boxstyle="square,pad=0.15", facecolor=yb_style.bg(), edgecolor="none") if hatch else None
                    ax.text(x + w / 2, y, lab, ha="center", va="center", fontsize=6.5, bbox=box,
                            color=FG(1) if hatch or a <= 0.6 else yb_style.bg())
            ax.text(-0.1, y, lane, ha="right", va="center", fontsize=7.5)
            ax.text(life + 0.05, y + 0.36, f"visible {life:.1f} s", fontsize=6.5, color=FG(0.6))
        ax.set_yticks([]); ax.set_ylim(-0.6, 1.6); ax.grid(False)
        ax.set_title(name.upper(), fontsize=8)
    axes[-1].set_xlabel("seconds after the image appears")
    axes[-1].set_xlim(0, 8.5)
    save(fig, "02_tile_timing.png", "Figure 2. One tile's life under the old and new settings. Doubling grace and fade gives a passing glance almost twice as long (2.3 s → 4.3 s) before an unattended image is gone.")


# ------------------------------------------------------------------ 03 gaze geometry

def fig03(d):
    from math import erf, sqrt
    layouts = [(3, 6), (3, 5), (3, 4), (2, 5), (2, 4)]
    win = {f"{r}×{c}": tile_px(r, c) for r, c in layouts}                 # browser window 1440 × 780
    full = {f"{r}×{c}": tile_px(r, c, vh=900) for r, c in layouts}        # full screen 1440 × 900 (gaze mode)
    err_ref = 0.3 * win["3×6"]                                            # Yolanda: mean error ≈ 0.3 tile width at 3×6
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(11.5, 4.2), gridspec_kw={"width_ratios": [1.1, 1.5], "wspace": 0.38})
    names = list(win)
    x = np.arange(len(names))
    a1.bar(x - 0.2, [win[n] for n in names], 0.38, color=FG(1), label="window 1440 × 780")
    a1.bar(x + 0.2, [full[n] for n in names], 0.38, color=FG(0.35), label="full screen 1440 × 900")
    for i, n in enumerate(names):
        a1.text(i - 0.2, win[n] + 6, f"{win[n]:.0f}", ha="center", fontsize=7)
        a1.text(i + 0.2, full[n] + 6, f"{full[n]:.0f}", ha="center", fontsize=7, color=FG(0.6))
    a1.set_xticks(x, [f"{n}\n{int(n[0]) * int(n[-1])} tiles" for n in names])
    a1.set_ylabel("tile width (CSS px) · 13\" laptop")
    sec = a1.secondary_yaxis("right", functions=(lambda v: v * CM_PER_PX_13IN, lambda v: v / CM_PER_PX_13IN))
    sec.set_ylabel("cm on screen")
    a1.set_ylim(0, 420); a1.legend(fontsize=7, loc="upper left"); a1.set_title("TILE SIZE: ROWS DECIDE, NOT COLUMNS")

    errs = np.linspace(10, 260, 300)

    def p_hit(tile, mean_err):
        s_ = mean_err / math.sqrt(math.pi / 2)      # 2-D Gaussian: mean radial error = σ·√(π/2)
        return erf(tile / 2 / (s_ * sqrt(2))) ** 2

    curves = [("3 rows (3×6, 3×5, 3×4)", win["3×5"], 1.0, "-"), ("2×5", win["2×5"], 0.6, "--"), ("2×4", win["2×4"], 0.35, ":")]
    for lab, tpx, a, ls in curves:
        a2.plot(errs, [p_hit(tpx, e) for e in errs], color=FG(a), linestyle=ls, linewidth=1.4, label=f"{lab}: {tpx:.0f} px")
    for e, lab in [(err_ref, "Yolanda's laptop\n(0.3 tile at 3×6)"), (2 * err_ref, "2× worse\n(glasses, low light)")]:
        a2.axvline(e, color=FG(0.3), linewidth=0.6)
        a2.text(e + 3, 0.04, lab, fontsize=6.5, color=FG(0.6))
        for _, tpx, a, _ in curves:
            p = p_hit(tpx, e)
            a2.plot([e], [p], marker="o", color=FG(a), markersize=3)
            a2.text(e + 3, p + 0.012, f"{p:.0%}", fontsize=6.5, color=FG(a))
    a2.set_xlabel("average gaze error (px)"); a2.set_ylabel("share of raw gaze samples on the right tile")
    a2.set_ylim(0, 1.02); a2.legend(fontsize=7, loc="upper right"); a2.set_title("WHY BIGGER TILES HELP GAZE")
    save(fig, "03_gaze_geometry.png", "Figure 3. Tile size follows the site's CSS: square tiles limited by the window's height, so with 3 rows a 3×5 grid has the same tiles as 3×6, only fewer of them. "
         "Two rows, or full screen, make them bigger. Right: a simple model of webcam error (round Gaussian scatter, no smoothing or stickiness, which help further).")


# ------------------------------------------------------------------ 04 image pool

def fig04(d):
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(12, 4.2), gridspec_kw={"width_ratios": [1, 1.3], "wspace": 0.55})
    x = np.arange(len(SUBS))
    g = [sum(1 for t in d.tiles if t["subcategory"] == s) for s in SUBS]
    f = [sum(1 for t in d.found if t["subcategory"] == s) for s in SUBS]
    a1.bar(x - 0.2, g, 0.38, color=FG(1), label="grid (shown)")
    a1.bar(x + 0.2, f, 0.38, color=FG(0.3), label="found pool (never shown)")
    for i in range(len(SUBS)):
        a1.text(x[i] - 0.2, g[i] + 4, g[i], ha="center", fontsize=7); a1.text(x[i] + 0.2, f[i] + 4, f[i], ha="center", fontsize=7)
    a1.set_xticks(x, [LABEL[s].replace(" ", "\n") for s in SUBS]); a1.set_ylim(0, 330)
    a1.legend(fontsize=7.5, loc="upper left", ncol=2); a1.set_title("IMAGES PER CATEGORY")
    srcs = {}
    for t in d.tiles + d.found:
        if t.get("width") and t.get("height"):
            srcs.setdefault(t.get("source"), []).append(t["width"] / t["height"])
    names = sorted(srcs, key=lambda s: -len(srcs[s]))
    a2.axvspan(np.log10(0.75), np.log10(1.33), color=FG(0.08))
    a2.text(0, -0.75, "kept for art + ads (0.75–1.33)", fontsize=6.5, ha="center", color=FG(0.6))
    rng = np.random.default_rng(SEED)
    for k, s in enumerate(names):
        r = np.log10(np.array(srcs[s]))
        a2.scatter(r, k + rng.uniform(-0.25, 0.25, len(r)), s=3, color=FG(0.6), linewidth=0)
        a2.text(np.log10(4.2), k, f"n = {len(r)}", fontsize=6.5, va="center", color=FG(0.6))
    a2.set_ylim(-0.9, len(names) - 0.5)
    a2.set_yticks(range(len(names)), names); a2.set_xlabel("original aspect ratio (width / height, log)")
    ticks = [0.33, 0.5, 0.75, 1, 1.33, 2, 3]
    a2.set_xticks(np.log10(ticks), [str(t) for t in ticks]); a2.set_xlim(np.log10(0.25), np.log10(5)); a2.set_title("SHAPES BEFORE THE SQUARE CROP")
    save(fig, "04_image_pool.png", "Figure 4. All images are found: 1,000 grid tiles and a separate found pool from the same four sources. News front pages are tall, so they get a top-anchored square crop (masthead and lead story); art and ads are centre-cropped.")


def fig05(d):
    S, n = 150, 10
    rng = np.random.default_rng(SEED)
    im = Image.new("RGB", (n * (S + 4), len(SUBS) * (S + 4)), "white")
    for r, s in enumerate(SUBS):
        pool = [t["id"] for t in d.tiles if t["subcategory"] == s]
        for c, iid in enumerate(rng.choice(pool, n, replace=False)):
            im.paste(d.img(iid, S), (c * (S + 4), r * (S + 4)))
    save_pil(im, "05_tile_samples.png")


# ------------------------------------------------------------------ 06–09 CLIP map + clusters

def tsne(X, seed=SEED, perplexity=30):
    from sklearn.manifold import TSNE
    return TSNE(n_components=2, perplexity=perplexity, init="pca", random_state=seed, metric="cosine").fit_transform(X)


_emb2d = {}


def emb2d(d):
    if "img" not in _emb2d:
        _emb2d["img"] = tsne(d.V)
    return _emb2d["img"]


def fig06(d):
    Y = emb2d(d)
    fig, ax = plt.subplots(figsize=(9, 8))
    for s in SUBS:
        for pool, a in (("found", 0.35), ("grid", 1.0)):
            idx = [k for k, i in enumerate(d.ids) if d.by_id[i]["subcategory"] == s and d.by_id[i].get("pool") == pool]
            if not idx:
                continue
            m, filled = MARK[s]
            ax.scatter(Y[idx, 0], Y[idx, 1], marker=m, s=9, facecolor=FG(a) if filled else "none", edgecolor=FG(a), linewidth=0.5)
    ax.set_xticks([]); ax.set_yticks([]); ax.grid(False)
    for sp in ax.spines.values():
        sp.set_visible(False)
    subcat_legend(ax, extra=[ax.scatter([], [], marker="s", s=28, color=FG(0.35), label="found pool (faint)")], loc="lower left")
    ax.set_title("CLIP VIT-B-32 · T-SNE OF EVERY IMAGE")
    save(fig, "06_clip_map.png", "Figure 6. Each mark is one image, placed by t-SNE (cosine, perplexity 30) on its CLIP embedding. Similar images sit close. Faint marks are the found pool, the candidates for each visitor's found most.")


def grid_assign(Y, n_side):
    """Snap 2-D points onto an n×n grid of cells without collisions (linear assignment)."""
    import lap
    Yn = (Y - Y.min(0)) / (Y.max(0) - Y.min(0) + 1e-9)
    gx, gy = np.meshgrid(np.linspace(0, 1, n_side), np.linspace(0, 1, n_side))
    cells = np.c_[gx.ravel(), gy.ravel()]
    cost = ((Yn[:, None, :] - cells[None, :, :]) ** 2).sum(-1)
    _, x, _ = lap.lapjv(cost, extend_cost=True)
    return cells[x] * (n_side - 1)


def fig07(d):
    Y = emb2d(d)
    n_side = math.ceil(math.sqrt(len(d.ids)))
    pos = grid_assign(Y, n_side)
    S = 40
    im = Image.new("RGB", (n_side * S, n_side * S), "white")
    for k, iid in enumerate(d.ids):
        x, y = pos[k]
        im.paste(d.img(iid, S), (int(round(x)) * S, int(round(n_side - 1 - y)) * S))
    save_pil(im, "07_clip_mosaic.png")


def kmeans(d, k=8):
    from sklearn.cluster import KMeans
    km = KMeans(n_clusters=k, n_init=10, random_state=SEED).fit(d.V)
    return km


def fig08_09(d):
    km = kmeans(d)
    lab = km.labels_
    C = km.cluster_centers_ / np.linalg.norm(km.cluster_centers_, axis=1, keepdims=True)
    order = np.argsort(-np.bincount(lab))
    S, n = 120, 8
    pad_left = 330
    im = Image.new("RGB", (pad_left + n * (S + 4), len(order) * (S + 18)), "white")
    dr = ImageDraw.Draw(im)
    comp_rows = []
    for r, c in enumerate(order):
        idx = np.where(lab == c)[0]
        sims = d.V[idx] @ C[c]
        top = idx[np.argsort(-sims)[:n]]
        subs = [d.by_id[d.ids[i]]["subcategory"] for i in idx]
        share = {s: subs.count(s) / len(subs) for s in SUBS}
        comp_rows.append((c, len(idx), share))
        desc = " · ".join(f"{LABEL[s]} {share[s]:.0%}" for s in sorted(SUBS, key=lambda s: -share[s]) if share[s] >= 0.05)
        y = r * (S + 18) + 6
        dr.text((6, y), f"CLUSTER {r + 1} · {len(idx)} images", fill="black")
        dr.text((6, y + 18), desc, fill=(110, 110, 110))
        for j, i in enumerate(top):
            im.paste(d.img(d.ids[i], S), (pad_left + j * (S + 4), y))
    save_pil(im, "08_clip_clusters_archetypes.png")

    fig, ax = plt.subplots(figsize=(9, 3.6))
    for r, (c, n_, share) in enumerate(comp_rows):
        left = 0
        for s in SUBS:
            ax.barh(r, share[s], left=left, color=FG(SHADE[s]), height=0.7, edgecolor=FG(1), linewidth=0.4)
            if share[s] > 0.08:
                ax.text(left + share[s] / 2, r, f"{share[s]:.0%}", ha="center", va="center", fontsize=6.5, color=yb_style.bg() if SHADE[s] > 0.5 else FG(1))
            left += share[s]
    ax.set_yticks(range(len(comp_rows)), [f"cluster {r + 1} (n={n_})" for r, (_, n_, _) in enumerate(comp_rows)])
    ax.invert_yaxis(); ax.set_xlim(0, 1); ax.grid(False)
    from matplotlib.patches import Patch
    ax.legend(handles=[Patch(facecolor=FG(SHADE[s]), edgecolor=FG(1), linewidth=0.4, label=LABEL[s]) for s in SUBS], ncol=4, fontsize=7.5, loc="upper center", bbox_to_anchor=(0.5, 1.18))
    save(fig, "09_cluster_composition.png", "Figure 9. k-means (k = 8) on the CLIP vectors, same clusters as Figure 8. Each bar is one cluster; segments are the share of each category in it.")


# ------------------------------------------------------------------ 10–11 text / visual zones

def fig10(d):
    items = [t for t in d.tiles if "text_score" in t]
    if not items:
        print("  10: no text_score in the manifest (run scripts/embeddings/text_zone.py)"); return
    fig, axes = plt.subplots(1, 4, figsize=(11, 2.6), sharey=True)
    bins = np.linspace(0, 1, 21)
    for ax, s in zip(axes, SUBS):
        v = [t["text_score"] for t in items if t["subcategory"] == s]
        ax.hist(v, bins=bins, color=FG(0.8))
        ax.axvline(0.5, color=FG(1), linestyle="--", linewidth=0.7)
        n_text = sum(1 for t in items if t["subcategory"] == s and t.get("zone") == "text")
        ax.set_title(f"{LABEL[s].upper()} · {n_text}/{len(v)} TEXT", fontsize=8)
        ax.set_xlabel("text score")
    axes[0].set_ylabel("images")
    save(fig, "10_text_scores.png", "Figure 10. CLIP zero-shot text score: how much more an image resembles 'a newspaper front page', 'a page of printed text'... than 'a painting', 'a photograph'... Dashed: threshold 0.5. News is always placed in the text zone.")

    S = 130
    rows = [("art labelled text", sorted([t for t in items if t["subcategory"].startswith("art")], key=lambda t: -t["text_score"])[:8]),
            ("ads labelled text", sorted([t for t in items if t["subcategory"] == "ads"], key=lambda t: -t["text_score"])[:8]),
            ("ads just under the line", sorted([t for t in items if t["subcategory"] == "ads" and t["text_score"] < 0.5], key=lambda t: -t["text_score"])[:8]),
            ("news with the lowest score", sorted([t for t in items if t["subcategory"] == "news"], key=lambda t: t["text_score"])[:8])]
    im = Image.new("RGB", (220 + 8 * (S + 4), len(rows) * (S + 22)), "white")
    dr = ImageDraw.Draw(im)
    for r, (lab, ts) in enumerate(rows):
        y = r * (S + 22)
        dr.text((6, y + 6), lab.upper(), fill="black")
        for j, t in enumerate(ts):
            im.paste(d.img(t["id"], S), (220 + j * (S + 4), y))
            dr.text((220 + j * (S + 4), y + S + 3), f"{t['text_score']:.2f}", fill=(110, 110, 110))
    save_pil(im, "10b_text_examples.png")


def fig11(d):
    """Zones as batches: the whole 3 x 5 grid alternates a batch of visual images and a batch of text images.
    Images a visitor keeps (outlined) stay on the board when the batch changes."""
    rows, cols = 3, 5
    S, gap, pad = 120, 4, 40
    rng = np.random.default_rng(SEED + 1)
    text = [t["id"] for t in d.tiles if t.get("zone") == "text"]
    vis = [t["id"] for t in d.tiles if t.get("zone", "visual") == "visual"]
    W = cols * (S + gap) - gap
    H = rows * (S + gap) - gap
    im = Image.new("RGB", (3 * W + 2 * pad + 2 * gap, H + 60), "white")
    dr = ImageDraw.Draw(im)
    kept_prev, used = {}, set()
    def draw_from(pool):
        while True:
            iid = rng.choice(pool)
            if iid not in used:
                used.add(iid)
                return iid
    titles = ["batch 1 · visual", "batch 2 · text", "batch 3 · visual"]
    for k in range(3):
        x0 = k * (W + pad + gap)
        pool = vis if k % 2 == 0 else text
        kept_now = {}
        for r in range(rows):
            for c in range(cols):
                slot = r * cols + c
                if slot in kept_prev:
                    iid, keep = kept_prev[slot], True
                else:
                    iid, keep = draw_from(pool), False
                x, y = x0 + c * (S + gap), r * (S + gap)
                im.paste(d.img(iid, S), (x, y))
                if keep:
                    dr.rectangle([x + 1, y + 1, x + S - 2, y + S - 2], outline="black", width=4)
                if k < 2 and rng.random() < 0.13:
                    kept_now[slot] = iid
        kept_prev = kept_now
        dr.text((x0, H + 10), titles[k], fill="black")
        if k < 2:
            ax = x0 + W + 8
            dr.line([(ax, H // 2), (ax + pad - 14, H // 2)], fill="black", width=2)
            dr.polygon([(ax + pad - 10, H // 2), (ax + pad - 18, H // 2 - 5), (ax + pad - 18, H // 2 + 5)], fill="black")
    dr.text((0, H + 32), "Each batch is one full board (15 images). Outlined: images the visitor kept, which stay on across the switch.", fill="black")
    save_pil(im, "11_zone_layout.png")


# ------------------------------------------------------------------ 12–14 segmentation

def clip_fragment(d, f, S):
    """The fragment as the site draws it: the tile, clipped by the polygon, cropped to its bounding box."""
    tile = d.img(f["image"], S).convert("RGBA")
    mask = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask)
    for ring in f["poly"]:
        md.polygon([(ring[i] * S, ring[i + 1] * S) for i in range(0, len(ring), 2)], fill=255)
    tile.putalpha(mask)
    x, y, w, h = f["bbox"]
    return tile.crop((int(x * S), int(y * S), int(math.ceil((x + w) * S)), int(math.ceil((y + h) * S))))


def fit(im, S, bg=(255, 255, 255)):
    canvas = Image.new("RGB", (S, S), bg)
    k = S / max(im.size)
    sm = im.resize((max(1, int(im.width * k)), max(1, int(im.height * k))), Image.LANCZOS)
    canvas.paste(sm, ((S - sm.width) // 2, (S - sm.height) // 2), sm if sm.mode == "RGBA" else None)
    return canvas


def fig12(d):
    if not d.frag:
        print("  12: no fragments yet"); return
    S, n_frag = 160, 8
    rng = np.random.default_rng(SEED + 2)
    chosen = []
    for s in SUBS:
        ids = [t["id"] for t in d.tiles if t["subcategory"] == s and len(d.frags_by_image.get(t["id"], [])) >= 4]
        chosen += list(rng.choice(ids, 2, replace=False))
    im = Image.new("RGB", ((n_frag + 1) * (S + 6) + 6, len(chosen) * (S + 6) + 6), "white")
    for r, iid in enumerate(chosen):
        tile = d.img(iid, S).copy()
        dr = ImageDraw.Draw(tile)
        frs = d.frags_by_image[iid]
        for f in frs:
            for ring in f["poly"]:
                pts = [(ring[i] * S, ring[i + 1] * S) for i in range(0, len(ring), 2)]
                dr.line(pts + [pts[0]], fill=(0, 0, 0), width=2)
                dr.line(pts + [pts[0]], fill=(255, 255, 255), width=1)
        y = 6 + r * (S + 6)
        im.paste(tile, (6, y))
        for j, f in enumerate(frs[:n_frag]):
            im.paste(fit(clip_fragment(d, f, 400), S, (242, 242, 242)), (6 + (j + 1) * (S + 6), y))
    save_pil(im, "12_segmentation_examples.png")


def fig13(d):
    if not d.frag:
        return
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(11, 3.4))
    for k, s in enumerate(SUBS):
        counts = [len(d.frags_by_image.get(t["id"], [])) for t in d.tiles if t["subcategory"] == s]
        a1.bar(np.arange(9) + (k - 1.5) * 0.2, np.bincount(counts, minlength=9)[:9], 0.2, color=FG(SHADE[s]), edgecolor=FG(1), linewidth=0.4, label=f"{LABEL[s]} (mean {np.mean(counts):.1f})")
    a1.set_xlabel("fragments kept per tile (max 8)"); a1.set_ylabel("tiles"); a1.legend(fontsize=7); a1.set_title("FRAGMENTS PER TILE")
    bins = np.linspace(0.02, 0.85, 25)
    for s in SUBS:
        areas = [f["area"] for f in d.frag["items"] if d.by_id[f["image"]]["subcategory"] == s]
        a2.hist(areas, bins=bins, histtype="step", color=FG(max(SHADE[s], 0.3)), linewidth=1.2, linestyle={"art_historic": "-", "art_modern": "--", "news": ":", "ads": "-."}[s], label=LABEL[s])
    a2.set_xlabel("fragment area (share of the tile)"); a2.set_ylabel("fragments"); a2.legend(fontsize=7); a2.set_title("FRAGMENT SIZE")
    n = d.frag["count"]
    save(fig, "13_fragment_stats.png", f"Figure 13. {n:,} fragments from {len(d.frags_by_image):,} tiles (SAM ViT-B automatic masks; kept: 2–85% of the tile, textured, not slivers, not near-duplicates; at most 8 per tile).")


def fig14(d):
    if not d.frag:
        return
    rng = np.random.default_rng(SEED + 3)
    n_side = 36
    idx = np.sort(rng.choice(len(d.frag["items"]), min(n_side * n_side, len(d.frag["items"])), replace=False))
    Y = tsne(d.FV[idx])
    pos = grid_assign(Y, n_side)
    S = 56
    im = Image.new("RGB", (n_side * S, n_side * S), "white")
    for k, i in enumerate(idx):
        f = d.frag["items"][i]
        x, y = pos[k]
        im.paste(fit(clip_fragment(d, f, 240), S), (int(round(x)) * S, int(round(n_side - 1 - y)) * S))
    save_pil(im, "14_fragment_mosaic.png")


# ------------------------------------------------------------------ 15–17 The Most (simulated)

def render_recipe(d, recipe, size=None):
    """The composite as the site draws it: analysis/render_composites.py renders each recipe with
    src/composite.js in a browser. Without that render, a plain placement (no grid style) stands in."""
    import hashlib
    items = ",".join(f"{i['fragment_id']}:{i['x']}:{i['y']}:{i['scale']}:{i['z']}" for i in recipe["items"])
    png = ROOT / "analysis" / "out" / "composites" / f"{hashlib.sha1(items.encode()).hexdigest()[:16]}.png"
    if png.exists():
        im = Image.open(png).convert("RGB")
        return im.resize((size, size), Image.LANCZOS) if size else im
    print("  (no browser render for a composite: run analysis/render_composites.py)")
    R = recipe["size"]
    out = Image.new("RGB", (R, R), recipe.get("background", "#ffffff"))
    for it in sorted(recipe["items"], key=lambda i: i["z"]):
        f = d.frags.get(it["fragment_id"])
        if not f:
            continue
        sc = max(2, int(round(it["scale"])))
        piece = clip_fragment(d, f, sc)
        piece = piece.rotate(-it["rotation"], resample=Image.BICUBIC, expand=True)
        out.paste(piece, (int(round(it["x"] - piece.width / 2)), int(round(it["y"] - piece.height / 2))), piece)
    return out.resize((size, size), Image.LANCZOS) if size else out


def fig15(d):
    if not d.sim:
        print("  15–17: run node analysis/simulate.mjs first"); return
    p = d.sim["personas"][4]
    r = p["result"]
    S = 110
    W = 1700
    im = Image.new("RGB", (W, 900), "white")
    dr = ImageDraw.Draw(im)
    dr.text((10, 8), f"SIMULATED VISITOR · \"{p['name']}\" · {len(p['kept'])} kept, {p['n_let_go']} let go".upper(), fill="black")
    dr.text((10, 34), "KEPT (dwell)", fill="black")
    for j, k in enumerate(p["kept"][:6]):
        im.paste(d.img(k["id"], S), (10 + j * (S + 4), 54))
        dr.text((10 + j * (S + 4), 54 + S + 2), f"{k['w'] / 1000:.1f} s", fill=(110, 110, 110))
    y2 = 54 + S + 30
    dr.text((10, y2), "THE TARGET", fill="black")
    dr.text((10, y2 + 20), "v = normalize(k - 0.5 · l) · k = dwell-weighted mean of kept · l = mean of let go", fill=(110, 110, 110))
    y3 = y2 + 60
    dr.text((10, y3), "FOUND MOST + RUNNER-UPS (from the found pool, never shown)", fill="black")
    big = 300
    im.paste(d.img(r["most_image_id"], big), (10, y3 + 22))
    for j, ru in enumerate(r["most_runnerups"]):
        im.paste(d.img(ru["id"], 140), (10 + big + 10 + (j % 2) * 144, y3 + 22 + (j // 2) * 160))
        dr.text((10 + big + 10 + (j % 2) * 144, y3 + 22 + (j // 2) * 160 + 141), f"{ru['score']:.3f}", fill=(110, 110, 110))
    dr.text((10, y3 + 22 + big + 4), f"cos = {r['most_score']:.3f}", fill=(110, 110, 110))
    xm = 640
    dr.text((xm, y3), "MADE OF", fill="black")
    for j, m in enumerate(r["most_made_of"]):
        im.paste(d.img(m["id"], 140), (xm, y3 + 22 + j * 150))
    xc = 800
    comp = r["most_composite"]
    dr.text((xc, y3 - 200), f"COMPOSITE · {comp['n_fragments']} FRAGMENTS OF {len(comp['images'])} IMAGES", fill="black")
    im.paste(render_recipe(d, comp, 880 - (y3 - 180) + 160), (xc, y3 - 180))
    save_pil(im.crop((0, 0, W, 900)), "15_most_walkthrough.png")


def fig16(d):
    if not d.sim:
        return
    S = 360
    ps = d.sim["personas"]
    im = Image.new("RGB", (4 * (S * 3 // 2 + 30), 2 * (S + 70)), "white")
    dr = ImageDraw.Draw(im)
    for k, p in enumerate(ps):
        r = p["result"]
        x = (k % 4) * (S * 3 // 2 + 30) + 10
        y = (k // 4) * (S + 70) + 10
        dr.text((x, y), p["name"].upper(), fill="black")
        if not r:
            continue
        if r.get("most_composite"):
            im.paste(render_recipe(d, r["most_composite"], S), (x, y + 22))
        im.paste(d.img(r["most_image_id"], S // 2), (x + S + 6, y + 22))
        dr.text((x + S + 6, y + 22 + S // 2 + 4), f"mode: {r['mode']}", fill=(110, 110, 110))
        it = d.by_id[r["most_image_id"]]
        dr.text((x + S + 6, y + 22 + S // 2 + 20), (LABEL.get(it["subcategory"], it["subcategory"]))[:22], fill=(110, 110, 110))
    save_pil(im, "16_personas_composites.png")


def fig17(d):
    if not d.sim:
        return
    S = 220
    sw = d.sim["lambda_sweep"]
    im = Image.new("RGB", (len(sw) * (S + 10) + 10, S + 70), "white")
    dr = ImageDraw.Draw(im)
    dr.text((10, 6), f"FOUND MOST AS LAMBDA GROWS · \"{sw[0]['persona']}\"".upper(), fill="black")
    for j, s in enumerate(sw):
        im.paste(d.img(s["most_image_id"], S), (10 + j * (S + 10), 28))
        dr.text((10 + j * (S + 10), 28 + S + 4), f"lambda = {s['lambda']} · cos {s['most_score']:.3f}", fill=(80, 80, 80))
    save_pil(im, "17_lambda_sweep.png")


# ------------------------------------------------------------------ 18 gaze calibration (from src/attention/calibrate.js)

CALIB = [(50, 50), (7, 15), (93, 15), (93, 85), (7, 85), (50, 15), (93, 50), (50, 85), (7, 50), (30, 34), (70, 34), (70, 66), (30, 66)]
CHECK = [(40, 26), (78, 42), (60, 74), (22, 58)]


def fig18(d):
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(11, 3.9), gridspec_kw={"width_ratios": [1.5, 1]})
    vw, vh = 1440, 780
    a1.add_patch(Rectangle((0, 0), vw, vh, fill=False, edgecolor=FG(1), linewidth=1))
    t = tile_px(3, 5)
    x0 = (vw - (5 * t + 4 * 4)) / 2
    y0 = 44 + 16
    for r in range(3):
        for c in range(5):
            a1.add_patch(Rectangle((x0 + c * (t + 4), y0 + r * (t + 4)), t, t, facecolor=FG(0.12 if c < 2 else 0.05), edgecolor=FG(0.25), linewidth=0.5))
    for k, (px, py) in enumerate(CALIB):
        a1.plot(px / 100 * vw, py / 100 * vh, "o", color=FG(1), markersize=6)
        a1.text(px / 100 * vw + 14, py / 100 * vh - 8, str(k + 1), fontsize=6.5)
    for px, py in CHECK:
        a1.plot(px / 100 * vw, py / 100 * vh, "o", markerfacecolor="none", markeredgecolor=FG(1), markersize=8, markeredgewidth=1)
    a1.set_xlim(-20, vw + 20); a1.set_ylim(vh + 20, -20); a1.set_aspect("equal"); a1.axis("off")
    a1.set_title("13 CALIBRATION DOTS (FILLED, IN ORDER) · 4 CHECK DOTS (HOLLOW) · 3×5 GRID")
    # stickiness / hysteresis
    a2.add_patch(Rectangle((-0.5, -0.5), 1, 1, fill=False, edgecolor=FG(1), linewidth=1))
    a2.add_patch(Rectangle((-0.57, -0.57), 1.14, 1.14, fill=False, edgecolor=FG(1), linestyle="--", linewidth=0.8))
    for dx in (-1.04, 1.04):
        a2.add_patch(Rectangle((dx - 0.5, -0.5), 1, 1, fill=False, edgecolor=FG(0.3), linewidth=0.6))
    a2.text(0, 0.05, "current tile", ha="center", fontsize=7)
    a2.text(0, 0.66, "leave only beyond 0.57 tile from centre (dashed)", ha="center", fontsize=6.5, color=FG(0.6))
    a2.set_xlim(-1.6, 1.6); a2.set_ylim(-1.45, 0.8); a2.set_aspect("equal"); a2.axis("off")
    a2.text(-1.55, -0.72, "median of the last 250 ms of predictions\nnew tile counts after 120 ms of steady gaze\nface lost > 400 ms → attention released", fontsize=6.8, va="top", color=FG(0.75))
    a2.set_title("HOW A GAZE POINT BECOMES A TILE")
    save(fig, "18_gaze_calibration.png", "Figure 18. Yolanda's gaze input (src/attention/). Dots reach just beyond the outer tiles' centres; check dots sit where nothing was calibrated, and their median error decides whether gaze is used (< 0.6 tile) or the visitor falls back to the mouse.")


FIGS = {"01": fig01, "02": fig02, "03": fig03, "04": fig04, "05": fig05, "06": fig06, "07": fig07, "08": fig08_09,
        "10": fig10, "11": fig11, "12": fig12, "13": fig13, "14": fig14, "15": fig15, "16": fig16, "17": fig17, "18": fig18}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="", help="comma-separated figure numbers, e.g. 06,07")
    args = ap.parse_args()
    only = [x.strip() for x in args.only.split(",") if x.strip()]
    d = Data()
    print(f"{len(d.tiles)} grid · {len(d.found)} found · {len(d.ids)} vectors · {d.frag['count'] if d.frag else 0} fragments")
    for k, fn in FIGS.items():
        if only and k not in only:
            continue
        try:
            fn(d)
        except Exception as e:  # one broken figure shouldn't stop the rest
            import traceback
            traceback.print_exc()
            print(f"  {k} FAILED: {e}")


if __name__ == "__main__":
    main()
