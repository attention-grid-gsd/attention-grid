"""RankNet on the session data: can we predict which images people would have been drawn to,
including images they were never shown?

Pairs (same session, both images on the board at the same time, same zone: text or visual):
  kept  beats  faded            (kept = looked at for at least 300 ms)
  kept  beats  kept             when one held attention at least twice as long
Each image is its CLIP ViT-B/32 vector (public/embeddings). A score head learns one number per image
so that P(a beats b) = sigmoid(score_a - score_b), as in the Week 9 RankNet (same head: 512 → 128 → 64 → 1).

Tests (all out of sample):
  A. the room → a new visitor: leave one session out, predict its pairs
  B. one visitor → later in their session: first half of a session → pairs in its second half
  C. images never seen: 5 folds over images; an image's score comes from a model trained without it

Then a final model (all real sessions; simulated visitors are never used: they were made by our own
rule) scores all 2,000 images, the 1,000 found-pool images included, none of which anyone was shown.

    "C:/Harvard GSD Hard Drive Copy/VSCode Quant/.venv/Scripts/python.exe" analysis/ranknet.py

Reads analysis/data/{sessions,exposures}.csv (the /admin export, git-ignored). Writes figures 26-29 and
analysis/out/ranknet_{stats,predictions}.json.
"""
from __future__ import annotations

import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image

sys.path.insert(0, r"C:\Harvard GSD Hard Drive Copy\00 YB Design Kit\python")
import yb_style  # noqa: E402
import matplotlib  # noqa: E402
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA, FIG, OUT = ROOT / "analysis" / "data", ROOT / "analysis" / "figures", ROOT / "analysis" / "out"
yb_style.use("mono", "white")
FG = yb_style.fg
SUBS = ["art_historic", "art_modern", "news", "ads"]
LABEL = {"art_historic": "historic art", "art_modern": "modern art", "news": "news", "ads": "ads"}
MARK = {"art_historic": ("s", True), "art_modern": ("s", False), "news": ("o", True), "ads": ("o", False)}
DWELL = 300
SEEDS = 5
rng = np.random.default_rng(7)
torch.manual_seed(7)


# ------------------------------------------------------------------ data

def read_csv(p):
    with open(p, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def load():
    meta = json.loads((ROOT / "public/embeddings/ids.json").read_text(encoding="utf-8"))
    q = np.fromfile(ROOT / "public/embeddings/vectors.bin", dtype=np.int8).reshape(meta["count"], meta["dim"])
    X = q.astype(np.float32) / meta["scale"]
    X /= np.linalg.norm(X, axis=1, keepdims=True) + 1e-9
    ids = [it["id"] for it in meta["items"]]
    pool = {it["id"]: it["pool"] for it in meta["items"]}
    idx = {i: k for k, i in enumerate(ids)}
    tiles = json.loads((ROOT / "public/tiles/manifest.json").read_text(encoding="utf-8"))
    found = json.loads((ROOT / "public/found/manifest.json").read_text(encoding="utf-8"))
    info = {t["id"]: {**t, "dir": "tiles"} for t in tiles}
    info.update({t["id"]: {**t, "dir": "found"} for t in found})

    sessions = sorted(read_csv(DATA / "sessions.csv"), key=lambda s: s["started_at"])
    label = {s["id"]: f"S{k + 1}" for k, s in enumerate(sessions)}
    mode = {s["id"]: s["input_mode"] for s in sessions}
    exps = defaultdict(list)
    for e in read_csv(DATA / "exposures.csv"):
        if e["image_id"] not in idx:
            continue
        shown = float(e["shown_ms"] or 0)
        removed = float(e["removed_ms"]) if e["removed_ms"] else float("inf")
        dwell = float(e["total_dwell_ms"] or 0)
        exps[e["session_id"]].append(dict(img=e["image_id"], k=idx[e["image_id"]], shown=shown, removed=removed, dwell=dwell,
                                          kept=dwell >= DWELL, faded=dwell < DWELL and e["outcome"] == "faded",
                                          zone=info.get(e["image_id"], {}).get("zone", "visual"), sub=e["subcategory"]))
    return X, ids, idx, pool, info, exps, label, mode


def pairs_for(ex, cap=4000):
    """(winner index, loser index) for one session's exposures."""
    out = []
    for a in ex:
        if not a["kept"]:
            continue
        for b in ex:
            if a is b or a["zone"] != b["zone"] or not (a["shown"] < b["removed"] and b["shown"] < a["removed"]):
                continue
            if b["faded"] or (b["kept"] and a["dwell"] >= 2 * b["dwell"]):
                out.append((a["k"], b["k"]))
    out = [p for p in out if p[0] != p[1]]
    if len(out) > cap:
        out = [out[i] for i in rng.choice(len(out), cap, replace=False)]
    return np.array(out, dtype=np.int64).reshape(-1, 2)


# ------------------------------------------------------------------ models

class ScoreHead(nn.Module):          # the Week 9 RankNet head
    def __init__(self, d=512, hidden=128, dropout=0.3):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(d, hidden), nn.ReLU(), nn.Dropout(dropout), nn.Linear(hidden, 64), nn.ReLU(), nn.Linear(64, 1))

    def forward(self, x):
        return self.net(x).squeeze(-1)


class Linear(nn.Module):
    def __init__(self, d=512):
        super().__init__()
        self.w = nn.Linear(d, 1)

    def forward(self, x):
        return self.w(x).squeeze(-1)


def train(X, pairs, weights, kind="mlp", epochs=80, seed=0):
    torch.manual_seed(seed)
    m = ScoreHead() if kind == "mlp" else Linear()
    opt = torch.optim.Adam(m.parameters(), lr=1e-3, weight_decay=1e-3 if kind == "mlp" else 1e-2)
    Xt = torch.from_numpy(X)
    P = torch.from_numpy(pairs)
    W = torch.from_numpy(weights.astype(np.float32))
    W = W / W.mean()
    m.train()
    for _ in range(epochs):
        perm = torch.randperm(len(P))
        for s in range(0, len(P), 512):
            b = perm[s:s + 512]
            d = m(Xt[P[b, 0]]) - m(Xt[P[b, 1]])
            loss = (F.binary_cross_entropy_with_logits(d, torch.ones_like(d), reduction="none") * W[b]).mean()
            opt.zero_grad(); loss.backward(); opt.step()
    m.eval()
    with torch.no_grad():
        return m(Xt).numpy()


def ensemble(X, pairs, weights, kind):
    s = np.mean([zs(train(X, pairs, weights, kind, seed=k)) for k in range(SEEDS)], axis=0)
    return s


def zs(v):
    return (v - v.mean()) / (v.std() + 1e-9)


def acc(score, pairs):
    if not len(pairs):
        return None
    d = score[pairs[:, 0]] - score[pairs[:, 1]]
    return float(np.mean((d > 0) + 0.5 * (d == 0)))


def v_rule(X, ex_list, lam=0.5):
    """The Most's target: dwell-weighted mean of kept − λ · mean of faded (normalized)."""
    kept = [(e["k"], e["dwell"]) for ex in ex_list for e in ex if e["kept"]]
    faded = [e["k"] for ex in ex_list for e in ex if e["faded"]]
    if not kept:
        return np.zeros(len(X))
    k = sum(X[i] * w for i, w in kept); k /= np.linalg.norm(k) + 1e-9
    v = k
    if faded:
        l = X[faded].mean(0); l /= np.linalg.norm(l) + 1e-9
        v = k - lam * l
    return X @ (v / (np.linalg.norm(v) + 1e-9))


def category_prior(ex_list, ids, info):
    n, kept = defaultdict(int), defaultdict(int)
    for ex in ex_list:
        for e in ex:
            n[e["sub"]] += 1; kept[e["sub"]] += e["kept"]
    rate = {s: kept[s] / n[s] if n[s] else 0 for s in n}
    return np.array([rate.get(info.get(i, {}).get("subcategory"), 0) for i in ids])


# ------------------------------------------------------------------ figures helpers

def save(fig, name):
    FIG.mkdir(parents=True, exist_ok=True)
    fig.savefig(FIG / name, dpi=200)
    plt.close(fig)
    print("  wrote", name)


def mark(ax, x, y, sub, s=30, **kw):
    m, filled = MARK.get(sub, ("o", True))
    ax.scatter(x, y, s=s, marker=m, facecolor=FG(1) if filled else "white", edgecolors=FG(1), linewidths=0.8, **kw)


def thumb(info, i, size=150):
    it = info[i]
    p = ROOT / "public" / it["dir"] / it["file"]
    im = Image.open(p).convert("RGB")
    w, h = im.size; s = min(w, h)
    return im.crop(((w - s) // 2, 0 if it.get("subcategory") == "news" else (h - s) // 2, (w - s) // 2 + s, (0 if it.get("subcategory") == "news" else (h - s) // 2) + s)).resize((size, size))


# ------------------------------------------------------------------ main

def main():
    X, ids, idx, pool, info, exps, label, mode = load()
    sess = [s for s in exps if len(exps[s]) >= 30]
    P = {s: pairs_for(exps[s]) for s in sess}
    sess = [s for s in sess if len(P[s]) >= 20]
    print(f"{len(sess)} sessions with pairs:", {label[s]: len(P[s]) for s in sess})
    all_pairs = np.concatenate([P[s] for s in sess])
    all_w = np.concatenate([np.full(len(P[s]), 1 / len(P[s])) for s in sess])

    # A. leave one session out
    A = defaultdict(dict)
    for s in sess:
        tr = [t for t in sess if t != s]
        pr = np.concatenate([P[t] for t in tr]); w = np.concatenate([np.full(len(P[t]), 1 / len(P[t])) for t in tr])
        A["category prior"][s] = acc(category_prior([exps[t] for t in tr], ids, info), P[s])
        A["CLIP target (the Most's rule)"][s] = acc(v_rule(X, [exps[t] for t in tr]), P[s])
        A["RankNet, linear"][s] = acc(ensemble(X, pr, w, "linear"), P[s])
        A["RankNet"][s] = acc(ensemble(X, pr, w, "mlp"), P[s])
        print("A", label[s], {k: round(v[s], 3) for k, v in A.items()})

    # B. first half of a session → its second half (with the room model trained on the other sessions)
    B = defaultdict(dict)
    for s in sess:
        ex = exps[s]
        cut = np.median([e["shown"] for e in ex])
        first = [e for e in ex if e["shown"] <= cut]; second = [e for e in ex if e["shown"] > cut]
        p2 = pairs_for(second)
        if len(p2) < 10 or not any(e["kept"] for e in first):
            continue
        tr = [t for t in sess if t != s]
        pr = np.concatenate([P[t] for t in tr]); w = np.concatenate([np.full(len(P[t]), 1 / len(P[t])) for t in tr])
        room = ensemble(X, pr, w, "mlp")
        own = zs(v_rule(X, [first]))
        B["the room's RankNet"][s] = acc(room, p2)
        B["their own CLIP target (first half)"][s] = acc(own, p2)
        B["both together"][s] = acc(zs(room) + own, p2)
        print("B", label[s], {k: round(v[s], 3) for k, v in B.items()})

    # C. images never seen: 5 folds over grid images
    grid = [i for i in ids if pool[i] == "grid"]
    fold = {i: f for i, f in zip(grid, rng.permutation(np.arange(len(grid)) % 5))}
    oof = np.full(len(ids), np.nan)
    for f in range(5):
        keep = np.array([fold.get(ids[a], -1) != f and fold.get(ids[b], -1) != f for a, b in all_pairs])
        sc = ensemble(X, all_pairs[keep], all_w[keep], "mlp")
        for i in grid:
            if fold[i] == f:
                oof[idx[i]] = sc[idx[i]]
    shown_n, kept_n, dwell = defaultdict(int), defaultdict(int), defaultdict(float)
    for s in sess:
        for e in exps[s]:
            shown_n[e["img"]] += 1; kept_n[e["img"]] += e["kept"]; dwell[e["img"]] += e["dwell"]
    obs = [(i, kept_n[i] / shown_n[i], shown_n[i]) for i in grid if shown_n[i] >= 2]
    from scipy.stats import spearmanr  # noqa: E402
    rho, pval = spearmanr([oof[idx[i]] for i, _, _ in obs], [r for _, r, _ in obs])
    print(f"C: {len(obs)} images shown ≥2×, Spearman ρ(out-of-fold prediction, kept rate) = {rho:.3f} (p = {pval:.3g})")

    # final model: all sessions
    final = ensemble(X, all_pairs, all_w, "mlp")
    pred = {i: float(final[idx[i]]) for i in ids}
    never = [i for i in grid if shown_n[i] == 0]
    missed = sorted(never, key=lambda i: -pred[i])[:8]
    found_top = sorted([i for i in ids if pool[i] == "found"], key=lambda i: -pred[i])[:8]
    surprises = sorted([i for i, r, n in obs if r >= 0.5], key=lambda i: oof[idx[i]])[:8]
    sub_mean = {s: float(np.mean([pred[i] for i in ids if info.get(i, {}).get("subcategory") == s])) for s in SUBS}

    stats = dict(
        sessions=len(sess), pairs=int(len(all_pairs)), pairs_by_session={label[s]: int(len(P[s])) for s in sess},
        A={k: {"mean": float(np.mean(list(v.values()))), "by_session": {label[s]: x for s, x in v.items()}} for k, v in A.items()},
        B={k: {"mean": float(np.mean(list(v.values()))), "by_session": {label[s]: x for s, x in v.items()}} for k, v in B.items()},
        C={"images": len(obs), "spearman": float(rho), "p": float(pval)},
        never_shown_grid=len(never), predicted_mean_by_category=sub_mean,
        missed=missed, found_top=found_top, surprises=surprises,
    )
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "ranknet_stats.json").write_text(json.dumps(stats, indent=1), encoding="utf-8")
    (OUT / "ranknet_predictions.json").write_text(json.dumps({"model": "RankNet head on CLIP ViT-B/32, 5 seeds, z-scored", "scores": {i: round(v, 4) for i, v in pred.items()}}), encoding="utf-8")
    print(json.dumps({k: v["mean"] for k, v in stats["A"].items()}, indent=1))
    print(json.dumps({k: v["mean"] for k, v in stats["B"].items()}, indent=1))
    print("mean predicted score by category:", {k: round(v, 2) for k, v in sub_mean.items()})

    # ---- 26: accuracy
    fig, axes = plt.subplots(1, 2, figsize=(10, 3.8), gridspec_kw={"wspace": 0.55, "width_ratios": [4, 3]})
    for ax, res, title in [(axes[0], A, "A · the room → a new visitor\n(leave one session out)"),
                           (axes[1], B, "B · first half of a session → its second half")]:
        names = list(res)
        for j, n in enumerate(names):
            vals = list(res[n].values())
            ax.barh(j, np.mean(vals), color=FG(0.15), edgecolor=FG(1), lw=0.8, height=0.6)
            ax.scatter(vals, j + (rng.random(len(vals)) - 0.5) * 0.3, s=12, color=FG(1), zorder=3)
            ax.text(np.mean(vals) + 0.005, j - 0.34, f"{np.mean(vals):.2f}", fontsize=7)
        ax.axvline(0.5, color=FG(0.6), ls="--", lw=0.8)
        ax.set_yticks(range(len(names))); ax.set_yticklabels(names, fontsize=8); ax.invert_yaxis()
        ax.set_xlim(0.2, 1.0); ax.set_xlabel("pairs ordered correctly (0.5 = chance)", fontsize=8)
        ax.set_title(title, fontsize=9, loc="left")
    save(fig, "26_ranknet_accuracy.png")

    # ---- 27: predicted vs observed (images out of fold)
    fig, ax = plt.subplots(figsize=(10, 4))
    for i, r, n in obs:
        mark(ax, oof[idx[i]], r + (rng.random() - 0.5) * 0.02, info[i]["subcategory"], s=8 + 6 * n, alpha=0.85)
    ax.set_xlabel("predicted attention (RankNet score for an image the model never trained on)", fontsize=8)
    ax.set_ylabel("observed: share of times kept", fontsize=8)
    ax.set_title(f"C · images the model never saw · Spearman ρ = {rho:.2f} over {len(obs)} images shown at least twice", fontsize=9, loc="left")
    for s in SUBS:
        mark(ax, [], [], s, label=LABEL[s])
    ax.legend(fontsize=7.5, loc="upper left")
    save(fig, "27_ranknet_predicted_vs_observed.png")

    # ---- 28: the cloud, observed vs predicted
    layout = json.loads((ROOT / "public/cloud/layout.json").read_text(encoding="utf-8"))
    fig, ax = plt.subplots(figsize=(10, 10))
    pz = np.array([pred[it["id"]] for it in layout["items"]])
    pr_rank = {it["id"]: (pz < pred[it["id"]]).mean() for it in layout["items"]}
    for it in layout["items"]:
        i = it["id"]; s = 4 + 70 * pr_rank[i] ** 2
        if shown_n[i] == 0:
            ax.scatter(it["x"], -it["y"], s=s, color=FG(0.25), edgecolors="none")
        elif kept_n[i]:
            ax.scatter(it["x"], -it["y"], s=s, color=FG(1), edgecolors=FG(1))
        else:
            ax.scatter(it["x"], -it["y"], s=s, facecolor="white", edgecolors=FG(1), linewidths=0.8)
    pos = {it["id"]: (it["x"], -it["y"]) for it in layout["items"]}
    for n, i in enumerate(missed, 1):
        x, y = pos[i]
        ax.annotate(f"M{n}", (x, y), xytext=(6, 6), textcoords="offset points", fontsize=8, weight="bold")
    for n, i in enumerate(surprises[:6], 1):
        x, y = pos[i]
        ax.annotate(f"S{n}", (x, y), xytext=(6, -10), textcoords="offset points", fontsize=8, style="italic")
    for c in layout["clusters"]:
        ax.text(c["cx"], -c["cy"], c["label"].split(" · ")[0].upper(), fontsize=6.5, color=FG(0.55), ha="center")
    ax.scatter([], [], s=30, color=FG(1), label="shown and kept")
    ax.scatter([], [], s=30, facecolor="white", edgecolors="black", linewidths=1, label="shown, never kept")
    ax.scatter([], [], s=30, color=FG(0.25), label="never shown")
    ax.legend(fontsize=8, loc="lower left", title="size = predicted attention", title_fontsize=8)
    ax.set_xticks([]); ax.set_yticks([])
    for sp in ax.spines.values():
        sp.set_visible(False)
    ax.set_title("observed vs predicted attention on the CLIP map · M = missed (predicted high, never shown) · S = surprise (kept, predicted low)", fontsize=8.5, loc="left")
    save(fig, "28_ranknet_cloud.png")

    # ---- 29: thumbnails
    T, G = 150, 10
    rows = [("MISSED: NEVER SHOWN, PREDICTED HIGHEST (GRID)", missed, "M"), ("NEVER SHOWN TO ANYONE: THE FOUND POOL'S TOP 8", found_top, ""), ("SURPRISES: KEPT AT LEAST HALF THE TIME, PREDICTED LOWEST", surprises, "S")]
    sheet = Image.new("RGB", (8 * (T + G), len(rows) * (T + 40)), "white")
    from PIL import ImageDraw, ImageFont
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("consola.ttf", 14)
    except OSError:
        font = ImageFont.load_default()
    for r, (title, lst, tag) in enumerate(rows):
        y = r * (T + 40)
        d.text((0, y + 4), title, fill=(22, 21, 20), font=font)
        for j, i in enumerate(lst):
            sheet.paste(thumb(info, i, T), (j * (T + G), y + 24))
            if tag:
                d.text((j * (T + G) + 4, y + 26), f"{tag}{j + 1}", fill=(255, 255, 255), font=font, stroke_width=2, stroke_fill=(22, 21, 20))
    sheet.save(FIG / "29_ranknet_missed_surprises.png")
    print("  wrote 29_ranknet_missed_surprises.png")


if __name__ == "__main__":
    main()
