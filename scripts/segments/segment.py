"""Cuts every grid tile into up to 8 meaningful fragments and embeds each one with CLIP.

No cut-out image files are saved. Each fragment is stored as a simplified polygon in
normalized 0–1 tile coordinates; the browser draws it by clipping the original tile.

Reads  public/tiles/manifest.json + the tiles
Writes public/segments/fragments.json   metadata + polygons (see FORMAT below)
       public/segments/vectors.bin      count × 512 int8 CLIP vectors (same format as public/embeddings/)
       scripts/segments/preview.html    contact sheet for a few tiles, to judge quality

Methods
  sam        (default) Segment Anything ViT-B, automatic mask generation. ~1–2 s per tile on an
             NVIDIA GPU, far too slow on CPU (~30–60 s per tile).
  mobilesam  not bundled; see README.
  rembg-slic CPU fallback: rembg (U²-Net) foreground cut-out + SLIC superpixel regions. ~1–2 s per tile on CPU.

Re-runnable: tiles already in fragments.json with unchanged file bytes keep their fragments
(so fragment ids, which saved composites refer to, stay valid). New or changed tiles are added.
--force re-segments everything and REQUIRES a new --version (e.g. seg-v2): the old files are
moved to public/segments/archive/<old version>/ so composites saved with them still render.

    python scripts/segments/segment.py                 # all tiles, SAM on GPU
    python scripts/segments/segment.py --limit 10      # quick timing test (writes nothing to public/)
    python scripts/segments/segment.py --method rembg-slic

FORMAT of fragments.json
  {"version": "seg-v1", "method": "sam_vit_b", "model": "open_clip ViT-B-32 openai", "dim": 512,
   "dtype": "int8", "scale": <float>, "count": N,
   "images": {"<image id>": "<sha1>"},
   "items": [{"id": "<image id>#<k>", "image": "<image id>", "area": 0.123,
              "bbox": [x, y, w, h], "poly": [[x0, y0, x1, y1, ...], ...], "q": 0.97}]}
  poly is a list of rings (outer outlines only), coordinates flattened, 3 decimals, 0–1.
  Row i of vectors.bin is items[i].
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import time
import urllib.request
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "embeddings"))
from clipcore import DIM, MODEL_TAG, PUBLIC, embed_pil, quantize, read_bin, write_json  # noqa: E402

HERE = Path(__file__).resolve().parent
TILES = PUBLIC / "tiles"
OUT = PUBLIC / "segments"
CKPT_DIR = HERE / "checkpoints"
SAM_URL = "https://dl.fbaipublicfiles.com/segment_anything/sam_vit_b_01ec64.pth"

MAX_FRAGMENTS = 8
MIN_AREA = 0.02      # drop fragments under 2% of the tile
MAX_AREA = 0.85      # drop "the whole tile" masks
DUP_IOU = 0.70       # near-duplicate: IoU above this…
DUP_CONTAIN = 0.90   # …or one mostly inside the other with similar size
WORK_PX = 512        # tiles are segmented at this size (polygons are normalized anyway)
MAX_POINTS = 48      # per ring after simplification
MAX_RINGS = 4
GREY = (128, 128, 128)
MIN_TEXTURE = 14     # drop near-uniform regions (blank paper, flat colour bands): mean per-channel std below this
MAX_ELONGATION = 7   # drop slivers whose bounding box is more than 7× longer than wide


def sha1(path: Path) -> str:
    return hashlib.sha1(path.read_bytes()).hexdigest()[:16]


# ---------------------------------------------------------------- mask generators

class SamMasks:
    name = "sam_vit_b"

    def __init__(self, points_per_side: int, iou: float, stab: float):
        import torch
        from segment_anything import SamAutomaticMaskGenerator, sam_model_registry
        CKPT_DIR.mkdir(exist_ok=True)
        ckpt = CKPT_DIR / Path(SAM_URL).name
        if not ckpt.exists():
            print(f"downloading SAM ViT-B checkpoint (375 MB) to {ckpt} …")
            urllib.request.urlretrieve(SAM_URL, ckpt)
        dev = "cuda" if torch.cuda.is_available() else "cpu"
        if dev == "cpu":
            print("WARNING: no GPU found. SAM on CPU takes ~30–60 s per tile; consider --method rembg-slic.")
        sam = sam_model_registry["vit_b"](checkpoint=str(ckpt)).to(dev)
        self.gen = SamAutomaticMaskGenerator(
            sam, points_per_side=points_per_side, pred_iou_thresh=iou, stability_score_thresh=stab,
            min_mask_region_area=int(WORK_PX * WORK_PX * 0.005), output_mode="binary_mask",
        )

    def __call__(self, rgb: np.ndarray):
        out = []
        for m in self.gen.generate(rgb):
            out.append((m["segmentation"].astype(bool), float(m["predicted_iou"]) * float(m["stability_score"])))
        return out


class RembgSlicMasks:
    name = "rembg_slic"

    def __init__(self):
        from rembg import new_session
        self.session = new_session("u2net")

    def __call__(self, rgb: np.ndarray):
        from rembg import remove
        from skimage.segmentation import slic
        out = []
        alpha = np.array(remove(Image.fromarray(rgb), session=self.session, only_mask=True))
        fg = alpha > 127
        if MIN_AREA <= fg.mean() <= MAX_AREA:
            out.append((fg, 1.0))
        labels = slic(rgb, n_segments=14, compactness=12, start_label=0)
        for lab in np.unique(labels):
            m = labels == lab
            # superpixels that sit mostly on the foreground are parts of it; others are background regions
            out.append((m, 0.6 + 0.3 * float(fg[m].mean())))
        return out


# ---------------------------------------------------------------- fragment helpers

def boring(rgb: np.ndarray, m: np.ndarray) -> bool:
    """Flat regions and thin slivers are rarely 'things'."""
    if rgb[m].std(axis=0).mean() < MIN_TEXTURE:
        return True
    ys, xs = np.where(m)
    h, w = ys.max() - ys.min() + 1, xs.max() - xs.min() + 1
    return max(h, w) / max(min(h, w), 1) > MAX_ELONGATION


def select(masks, rgb: np.ndarray):
    """Area filter, drop flat regions and slivers, then greedy de-duplication by quality."""
    total = None
    cands = []
    for m, q in masks:
        total = total or m.size
        a = m.sum() / total
        if MIN_AREA <= a <= MAX_AREA and not boring(rgb, m):
            cands.append((m, q, a))
    # Mostly confidence, with a gentle preference for bigger pieces.
    cands.sort(key=lambda c: c[1] * (c[2] ** 0.15), reverse=True)
    kept = []
    for m, q, a in cands:
        dup = False
        for km, _, ka in kept:
            inter = np.logical_and(m, km).sum()
            iou = inter / max(np.logical_or(m, km).sum(), 1)
            contain = inter / max(min(m.sum(), km.sum()), 1)
            if iou > DUP_IOU or (contain > DUP_CONTAIN and min(a, ka) / max(a, ka) > 0.5):
                dup = True
                break
        if not dup:
            kept.append((m, q, a))
        if len(kept) >= MAX_FRAGMENTS:
            break
    return kept


def polygon(mask: np.ndarray):
    h, w = mask.shape
    cs, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cs = sorted(cs, key=cv2.contourArea, reverse=True)
    if not cs:
        return []
    biggest = cv2.contourArea(cs[0])
    rings = []
    for c in cs[:MAX_RINGS]:
        if cv2.contourArea(c) < max(biggest * 0.08, 30):
            break
        eps = 0.002 * cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, eps, True)
        while len(approx) > MAX_POINTS:
            eps *= 1.4
            approx = cv2.approxPolyDP(c, eps, True)
        if len(approx) < 3:
            continue
        flat = []
        for p in approx[:, 0, :]:
            flat += [round(float(p[0]) / w, 3), round(float(p[1]) / h, 3)]
        rings.append(flat)
    return rings


def fragment_image(img: Image.Image, mask: np.ndarray) -> Image.Image:
    """Crop to the bounding box, grey out the background, pad to a square (what CLIP sees)."""
    ys, xs = np.where(mask)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    rgb = np.array(img)[y0:y1, x0:x1].copy()
    rgb[~mask[y0:y1, x0:x1]] = GREY
    h, w = rgb.shape[:2]
    s = max(h, w)
    canvas = np.full((s, s, 3), GREY, np.uint8)
    canvas[(s - h) // 2:(s - h) // 2 + h, (s - w) // 2:(s - w) // 2 + w] = rgb
    return Image.fromarray(canvas)


def bbox(mask: np.ndarray):
    h, w = mask.shape
    ys, xs = np.where(mask)
    return [round(xs.min() / w, 4), round(ys.min() / h, 4), round((xs.max() + 1 - xs.min()) / w, 4), round((ys.max() + 1 - ys.min()) / h, 4)]


# ---------------------------------------------------------------- preview

def write_preview(items, tiles_by_id, n_per_sub=4):
    by_img = {}
    for it in items:
        by_img.setdefault(it["image"], []).append(it)
    subs = {}
    for iid in by_img:  # evenly spaced tiles per subcategory, deterministic
        subs.setdefault(tiles_by_id[iid]["subcategory"], []).append(iid)
    chosen = []
    for sub in sorted(subs):
        ids = sorted(subs[sub])
        chosen += ids[::max(1, len(ids) // n_per_sub)][:n_per_sub]
    data = [{"id": iid, "src": "../../public/tiles/" + tiles_by_id[iid]["file"], "sub": tiles_by_id[iid]["subcategory"],
             "frags": [{"id": f["id"], "poly": f["poly"], "bbox": f["bbox"], "area": f["area"]} for f in by_img[iid]]}
            for iid in chosen]
    html = PREVIEW_HTML.replace("__DATA__", json.dumps(data))
    (HERE / "preview.html").write_text(html, encoding="utf-8")
    print(f"wrote scripts/segments/preview.html ({len(chosen)} tiles)")


PREVIEW_HTML = """<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fragment preview</title>
<style>body{font:13px system-ui,sans-serif;margin:16px;color:#111}h1{font-weight:600;font-size:18px}
.row{display:flex;gap:4px;align-items:flex-start;margin:0 0 12px;flex-wrap:wrap}.row>div{text-align:center;color:#777;font-size:11px}
canvas{display:block;background:#fff;border:1px solid #eee}p{color:#777}</style></head><body>
<h1>Fragment preview</h1><p>Left: the tile with every fragment outlined. Then each fragment, clipped from the tile exactly as the site draws it, with its share of the tile area.
Open this file directly, or via <code>npm run dev</code> at /scripts/segments/preview.html.</p><div id="out"></div>
<script>
const data = __DATA__;
const out = document.getElementById('out');
const colors = ['#e6194b','#3cb44b','#4363d8','#f58231','#911eb4','#42d4f4','#f032e6','#bfef45'];
function path(g, poly, W, H, ox=0, oy=0, s=1){ g.beginPath(); for (const r of poly){ for (let i=0;i<r.length;i+=2){ const x=(r[i]*W-ox)*s, y=(r[i+1]*H-oy)*s; i?g.lineTo(x,y):g.moveTo(x,y);} g.closePath(); } }
for (const t of data){
  const row=document.createElement('div'); row.className='row'; out.append(row);
  const img=new Image(); img.src=t.src;
  img.onload=()=>{
    const W=img.naturalWidth,H=img.naturalHeight,S=200;
    const c=document.createElement('canvas'); c.width=c.height=S; const g=c.getContext('2d');
    g.drawImage(img,0,0,S,S); g.lineWidth=2;
    t.frags.forEach((f,i)=>{ g.strokeStyle=colors[i%8]; path(g,f.poly,S,S); g.stroke(); });
    const d=document.createElement('div'); d.append(c, t.id+' · '+t.sub); row.append(d);
    t.frags.forEach((f,i)=>{
      const [bx,by,bw,bh]=f.bbox, s=S/Math.max(bw*W,bh*H);
      const k=document.createElement('canvas'); k.width=k.height=S; const q=k.getContext('2d');
      const ox=bx*W-(S/s-bw*W)/2, oy=by*H-(S/s-bh*H)/2;
      q.save(); path(q,f.poly,W,H,ox,oy,s); q.clip(); q.drawImage(img,-ox*s,-oy*s,W*s,H*s); q.restore();
      const e=document.createElement('div'); e.style.color=colors[i%8]; e.append(k, Math.round(f.area*100)+'%'); row.append(e);
    });
  };
}
</script></body></html>"""


# ---------------------------------------------------------------- main

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--method", choices=["sam", "rembg-slic"], default="sam")
    ap.add_argument("--points", type=int, default=32, help="SAM points per side (lower = faster, fewer masks)")
    ap.add_argument("--iou", type=float, default=0.80, help="SAM predicted-IoU threshold")
    ap.add_argument("--stability", type=float, default=0.88, help="SAM stability-score threshold")
    ap.add_argument("--force", action="store_true", help="re-segment everything (needs a new --version)")
    ap.add_argument("--version", default=None, help="fragment-set version tag, e.g. seg-v2 (default: keep current, or seg-v1)")
    ap.add_argument("--limit", type=int, default=0, help="only N evenly spaced tiles; timing test, writes nothing to public/")
    ap.add_argument("--dump", default=None, help=argparse.SUPPRESS)  # debugging: pickle the test run
    args = ap.parse_args()

    tiles = [t for t in json.loads((TILES / "manifest.json").read_text(encoding="utf-8")) if t and t.get("id") and t.get("file")]
    tiles = [t for t in tiles if (TILES / t["file"]).exists()]
    tiles_by_id = {t["id"]: t for t in tiles}

    prev = None
    fj, fb = OUT / "fragments.json", OUT / "vectors.bin"
    if fj.exists():
        prev = json.loads(fj.read_text(encoding="utf-8"))
    cur_version = prev["version"] if prev else None
    version = args.version or cur_version or "seg-v1"
    if args.force and prev and version == cur_version:
        print(f"--force needs a new --version (current is {cur_version}); saved composites refer to fragment ids.")
        return 2

    reuse_items, reuse_vecs = {}, {}
    if prev and not args.force and args.limit == 0:
        q = read_bin(fb, prev["count"], prev.get("dim", DIM))
        if q is not None:
            for i, it in enumerate(prev["items"]):
                reuse_items.setdefault(it["image"], []).append(it)
                reuse_vecs[it["id"]] = q[i]
        if args.version and args.version != cur_version:
            print("note: --version changed without --force; existing fragments are kept under the new tag")

    hashes = {t["id"]: sha1(TILES / t["file"]) for t in tiles}
    prev_hashes = (prev or {}).get("images", {})
    todo = [t for t in tiles if not (t["id"] in reuse_items and prev_hashes.get(t["id"]) == hashes[t["id"]])
            or args.force]
    if args.limit:  # evenly spaced, so every category is in the test
        todo = todo[::max(1, len(todo) // args.limit)][:args.limit]
    print(f"{len(tiles)} tiles · {len(tiles) - len(todo) if not args.limit else 0} kept from the previous run · {len(todo)} to segment ({args.method})")

    gen = SamMasks(args.points, args.iou, args.stability) if args.method == "sam" else RembgSlicMasks()

    new_items, new_crops = {}, {}
    t0 = time.time()
    for n, t in enumerate(todo, 1):
        img = Image.open(TILES / t["file"]).convert("RGB").resize((WORK_PX, WORK_PX), Image.BICUBIC)
        rgb = np.array(img)
        frags = select(gen(rgb), rgb)
        items, crops = [], []
        for k, (m, q, a) in enumerate(frags):
            poly = polygon(m)
            if not poly:
                continue
            items.append({"id": f"{t['id']}#{k}", "image": t["id"], "area": round(float(a), 4), "bbox": bbox(m),
                          "poly": poly, "q": round(q, 3)})
            crops.append(fragment_image(img, m))
        new_items[t["id"]] = items
        new_crops[t["id"]] = crops
        if n % 25 == 0 or n == len(todo):
            el = time.time() - t0
            print(f"  {n}/{len(todo)} tiles · {el:.0f} s · {el / n:.2f} s/tile · ~{el / n * (len(todo) - n) / 60:.1f} min left", flush=True)

    # Embed the new fragments
    flat = [(iid, i) for iid in new_items for i in range(len(new_items[iid]))]
    crops = [new_crops[iid][i] for iid, i in flat]
    t1 = time.time()
    vecs = embed_pil(crops) if crops else np.zeros((0, DIM), np.float32)
    print(f"embedded {len(crops)} fragments in {time.time() - t1:.0f} s")
    new_vecs = {new_items[iid][i]["id"]: vecs[j] for j, (iid, i) in enumerate(flat)}

    if args.limit:
        counts = [len(v) for v in new_items.values()]
        print(f"timing test only: {np.mean(counts):.1f} fragments per tile; nothing written to public/")
        write_preview([it for v in new_items.values() for it in v], tiles_by_id, n_per_sub=99)
        if args.dump:
            import pickle
            Path(args.dump).write_bytes(pickle.dumps({"items": new_items, "crops": new_crops}))
        return 0

    # Assemble in manifest order
    items, vectors = [], []
    prev_scale = prev["scale"] if prev else 1.0
    for t in tiles:
        if t["id"] in new_items:
            for it in new_items[t["id"]]:
                items.append(it)
                vectors.append(new_vecs[it["id"]])
        else:
            for it in reuse_items.get(t["id"], []):
                items.append(it)
                vectors.append(reuse_vecs[it["id"]].astype(np.float32) / prev_scale)
    V = np.stack(vectors) if vectors else np.zeros((0, DIM), np.float32)
    V = V / np.maximum(np.linalg.norm(V, axis=1, keepdims=True), 1e-9)
    q, scale = quantize(V)

    if args.force and prev:
        arch = OUT / "archive" / cur_version
        arch.mkdir(parents=True, exist_ok=True)
        shutil.copy2(fj, arch / "fragments.json")
        shutil.copy2(fb, arch / "vectors.bin")
        print(f"archived {cur_version} to {arch.relative_to(PUBLIC.parent)}")

    OUT.mkdir(parents=True, exist_ok=True)
    q.tofile(fb)
    write_json(fj, {
        "version": version, "method": gen.name, "model": MODEL_TAG, "dim": DIM, "dtype": "int8", "scale": scale,
        "count": len(items), "images": {t["id"]: hashes[t["id"]] for t in tiles if t["id"] in new_items or t["id"] in reuse_items},
        "items": items,
    })
    per = len(items) / max(len(tiles), 1)
    print(f"wrote {len(items)} fragments ({per:.1f} per tile), fragments.json {fj.stat().st_size / 1e6:.2f} MB, vectors.bin {fb.stat().st_size / 1e6:.2f} MB")
    write_preview(items, tiles_by_id, n_per_sub=5)
    return 0


if __name__ == "__main__":
    sys.exit(main())
