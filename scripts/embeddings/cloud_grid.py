"""Adds the t-SNE mosaic to public/cloud/layout.json: every image gets a cell (gx, gy) on a square grid,
as close as possible to its place on the CLIP map (linear assignment, as in figure 07).
Run after cloud.py:  python scripts/embeddings/cloud_grid.py"""
import json, math
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment

P = Path(__file__).resolve().parents[2] / "public" / "cloud" / "layout.json"
L = json.loads(P.read_text(encoding="utf-8"))
items = L["items"]
Y = np.array([[it["x"], it["y"]] for it in items], dtype=float)
Y = (Y - Y.min(0)) / (Y.max(0) - Y.min(0) + 1e-9)
n = math.ceil(math.sqrt(len(items)))
gx, gy = np.meshgrid(np.arange(n), np.arange(n))
cells = np.c_[gx.ravel(), gy.ravel()]
cost = ((Y[:, None, :] - cells[None, :, :] / (n - 1)) ** 2).sum(-1)
rows, cols = linear_sum_assignment(cost)
for r, c in zip(rows, cols):
    items[r]["gx"], items[r]["gy"] = int(cells[c][0]), int(cells[c][1])
L["grid"] = {"side": n}
P.write_text(json.dumps(L, separators=(",", ":")), encoding="utf-8")
print(f"{len(items)} images on a {n}x{n} grid")
