"""Data for the image cloud page (/cloud): a 2-D map of the grid images by CLIP similarity.

Reads  public/embeddings/{ids.json, vectors.bin}, public/tiles/manifest.json
Writes public/cloud/layout.json   {"atlas": {...}, "clusters": [...], "items": [{"id", "x", "y", "c", "a"}]}
         x, y in 0–1 (t-SNE, cosine), c = cluster index (k-means), a = atlas cell
       public/cloud/atlas.webp    every tile as a small thumbnail in one sprite sheet

Clusters are named automatically: the words from a fixed vocabulary whose CLIP text vectors are
closest to the cluster's centre. They are descriptions of what CLIP sees, not our categories.

    python scripts/embeddings/cloud.py [--k 12] [--thumb 64]
"""
from __future__ import annotations

import argparse
import json
import math
import sys

import numpy as np
from PIL import Image

from clipcore import PUBLIC, dequantize, load_model, read_bin, write_json

VOCAB = [
    "portrait", "face", "crowd of people", "nude figure", "religious scene", "angels", "landscape", "seascape", "trees",
    "flowers", "animals", "horse", "city street", "building", "interior", "still life", "food", "drink", "car",
    "jewellery", "watch", "clothing", "shoes", "cosmetics", "phone", "laptop", "headline", "newspaper page", "website",
    "advertisement", "logo", "price", "sale", "text", "map", "pattern", "ornament", "textile", "ceramic vase",
    "sculpture", "coin", "furniture", "abstract shapes", "geometric forms", "bright colours", "black and white",
    "sketch", "engraving", "photograph", "watercolour", "oil painting", "poster", "cartoon", "sport", "politics",
    "war", "child", "woman", "man", "night", "sky", "water", "gold", "blue", "red", "green", "pink", "dark",
]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--k", type=int, default=12)
    ap.add_argument("--thumb", type=int, default=64)
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()

    meta = json.loads((PUBLIC / "embeddings" / "ids.json").read_text(encoding="utf-8"))
    q = read_bin(PUBLIC / "embeddings" / "vectors.bin", meta["count"], meta["dim"])
    V = dequantize(q, meta["scale"])
    rows = {it["id"]: i for i, it in enumerate(meta["items"])}
    tiles = [t for t in json.loads((PUBLIC / "tiles" / "manifest.json").read_text(encoding="utf-8")) if t["id"] in rows]
    X = V[[rows[t["id"]] for t in tiles]]

    from sklearn.cluster import KMeans
    from sklearn.manifold import TSNE
    Y = TSNE(n_components=2, perplexity=30, init="pca", random_state=args.seed, metric="cosine").fit_transform(X)
    Y = (Y - Y.min(0)) / (Y.max(0) - Y.min(0))
    km = KMeans(n_clusters=args.k, n_init=10, random_state=args.seed).fit(X)

    import open_clip
    model, _, torch = load_model()
    tok = open_clip.get_tokenizer("ViT-B-32")
    with torch.no_grad():
        T = model.encode_text(tok([f"a picture of {w}" for w in VOCAB]).to(next(model.parameters()).device)).float()
        T = (T / T.norm(dim=-1, keepdim=True)).cpu().numpy()
    C = km.cluster_centers_ / np.linalg.norm(km.cluster_centers_, axis=1, keepdims=True)
    # Words most specific to each cluster: similarity to this centre minus the average over all centres
    S = C @ T.T
    S = S - S.mean(0, keepdims=True)

    clusters, used = [], set()
    for c in range(args.k):
        idx = np.where(km.labels_ == c)[0]
        order = [VOCAB[j] for j in np.argsort(-S[c])]
        words, nxt = order[:3], 3
        while " · ".join(words) in used and nxt < len(order):  # two clusters with the same words: use the next-best word
            words, nxt = words[:2] + [order[nxt]], nxt + 1
        used.add(" · ".join(words))
        subs = {}
        for i in idx:
            subs[tiles[i]["subcategory"]] = subs.get(tiles[i]["subcategory"], 0) + 1
        clusters.append({"id": c, "label": " · ".join(words), "n": int(len(idx)),
                         "cx": round(float(Y[idx, 0].mean()), 4), "cy": round(float(Y[idx, 1].mean()), 4),
                         "mix": {k: round(v / len(idx), 3) for k, v in sorted(subs.items())}})

    # Thumbnail atlas
    S_ = args.thumb
    per_row = math.ceil(math.sqrt(len(tiles)))
    atlas = Image.new("RGB", (per_row * S_, math.ceil(len(tiles) / per_row) * S_), "white")
    for k, t in enumerate(tiles):
        im = Image.open(PUBLIC / "tiles" / t["file"]).convert("RGB").resize((S_, S_), Image.LANCZOS)
        atlas.paste(im, ((k % per_row) * S_, (k // per_row) * S_))
    out = PUBLIC / "cloud"
    out.mkdir(parents=True, exist_ok=True)
    atlas.save(out / "atlas.webp", "WEBP", quality=78, method=6)
    write_json(out / "layout.json", {
        "model": meta["model"], "method": "t-SNE (cosine, perplexity 30) + k-means", "k": args.k,
        "atlas": {"file": "atlas.webp", "thumb": S_, "per_row": per_row},
        "clusters": clusters,
        "items": [{"id": t["id"], "x": round(float(Y[k, 0]), 4), "y": round(float(Y[k, 1]), 4), "c": int(km.labels_[k]), "a": k}
                  for k, t in enumerate(tiles)],
    })
    print(f"wrote public/cloud/layout.json ({len(tiles)} images, {args.k} clusters) and atlas.webp ({(out / 'atlas.webp').stat().st_size / 1e6:.2f} MB)")
    for c in clusters:
        print(f"  {c['id']:2d} n={c['n']:3d}  {c['label']:45s} {c['mix']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
