"""CLIP embeddings for every image the site knows about.

Reads  public/tiles/manifest.json  (pool "grid")
       public/found/manifest.json  (pool "found", only if it exists)
Writes public/embeddings/ids.json    {"model", "dim", "dtype", "scale", "count", "items": [{"id", "pool", "sha1"}]}
       public/embeddings/vectors.bin (count × 512 int8, row i belongs to items[i])

Re-runnable: images whose file bytes haven't changed (same sha1) reuse their previous vector.
Use --force to embed everything again.

    python scripts/embeddings/embed.py [--force]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time

import numpy as np
from PIL import Image

from clipcore import DIM, MODEL_TAG, PUBLIC, dequantize, embed_pil, quantize, read_bin, write_json

OUT = PUBLIC / "embeddings"
POOLS = [("grid", PUBLIC / "tiles"), ("found", PUBLIC / "found")]


def sha1(path) -> str:
    return hashlib.sha1(path.read_bytes()).hexdigest()[:16]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--force", action="store_true", help="re-embed every image")
    args = ap.parse_args()

    entries = []  # (id, pool, path)
    seen = set()
    for pool, folder in POOLS:
        mf = folder / "manifest.json"
        if not mf.exists():
            print(f"[{pool}] no manifest at {mf}, skipped")
            continue
        items = json.loads(mf.read_text(encoding="utf-8"))
        n_missing = 0
        for it in items:
            if not it or not it.get("id") or not it.get("file"):
                continue
            path = folder / it["file"]
            if not path.exists():
                n_missing += 1
                continue
            if it["id"] in seen:
                print(f"  duplicate id {it['id']} in {pool}, skipped")
                continue
            seen.add(it["id"])
            entries.append((it["id"], pool, path))
        print(f"[{pool}] {len(items)} manifest entries, {n_missing} missing files")

    # Previous run, for reuse
    old = {}
    ids_path, bin_path = OUT / "ids.json", OUT / "vectors.bin"
    if not args.force and ids_path.exists():
        prev = json.loads(ids_path.read_text(encoding="utf-8"))
        q = read_bin(bin_path, prev.get("count", -1), prev.get("dim", DIM))
        if q is not None and prev.get("model") == MODEL_TAG:
            vecs = dequantize(q, prev["scale"])
            old = {(it["id"], it["sha1"]): vecs[i] for i, it in enumerate(prev["items"])}

    hashes = [sha1(p) for _, _, p in entries]
    todo = [i for i, (e, h) in enumerate(zip(entries, hashes)) if (e[0], h) not in old]
    print(f"{len(entries)} images, {len(entries) - len(todo)} unchanged, {len(todo)} to embed")

    vectors = np.zeros((len(entries), DIM), np.float32)
    for i, (e, h) in enumerate(zip(entries, hashes)):
        if (e[0], h) in old:
            vectors[i] = old[(e[0], h)]

    t0 = time.time()
    chunk = 256
    for s in range(0, len(todo), chunk):
        idx = todo[s:s + chunk]
        ims = [Image.open(entries[i][2]) for i in idx]
        vectors[idx] = embed_pil(ims)
        for im in ims:
            im.close()
        print(f"  {min(s + chunk, len(todo))}/{len(todo)}  ({time.time() - t0:.0f} s)")

    q, scale = quantize(vectors)
    OUT.mkdir(parents=True, exist_ok=True)
    q.tofile(bin_path)
    write_json(ids_path, {
        "model": MODEL_TAG, "dim": DIM, "dtype": "int8", "scale": scale, "count": len(entries),
        "items": [{"id": e[0], "pool": e[1], "sha1": h} for e, h in zip(entries, hashes)],
    })
    by_pool = {p: sum(1 for e in entries if e[1] == p) for p, _ in POOLS}
    print(f"wrote {ids_path.relative_to(PUBLIC.parent)} and vectors.bin ({bin_path.stat().st_size / 1e6:.2f} MB): {by_pool}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
