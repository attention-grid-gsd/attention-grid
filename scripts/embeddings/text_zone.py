"""Labels every image as text-heavy or visual, for the grid's zones (settings.zoneLayout).

CLIP zero-shot on the vectors in public/embeddings/: each image is compared with a few
"text" descriptions (a newspaper front page, a page of printed text, …) and a few "visual" ones
(a painting, a photograph, a product ad with a large photo, …). text_score = the probability
of the text group. News is always "text"; other images are "text" when text_score >= --threshold.

Writes "zone" ("text" | "visual") and "text_score" into public/tiles/manifest.json
(and public/found/manifest.json if present). Other fields and the order are untouched.
Re-run after embed.py whenever images change. Then /admin → Sync image catalog.

    python scripts/embeddings/text_zone.py [--threshold 0.5]
"""
from __future__ import annotations

import argparse
import json
import sys

import numpy as np

from clipcore import PUBLIC, dequantize, load_model, read_bin

TEXT = ["a newspaper front page", "a page of printed text", "a screenshot of a news website on a phone",
        "an advertisement that is mostly text", "a document with columns of text", "a magazine cover with headlines"]
VISUAL = ["a painting", "a photograph", "a drawing", "a sculpture", "a product advertisement with a large photo",
          "an illustration", "a decorative object", "an abstract artwork"]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--threshold", type=float, default=0.5)
    args = ap.parse_args()

    meta = json.loads((PUBLIC / "embeddings" / "ids.json").read_text(encoding="utf-8"))
    q = read_bin(PUBLIC / "embeddings" / "vectors.bin", meta["count"], meta["dim"])
    if q is None:
        print("run embed.py first")
        return 1
    V = dequantize(q, meta["scale"])
    row = {it["id"]: i for i, it in enumerate(meta["items"])}

    import open_clip
    model, _, torch = load_model()
    tok = open_clip.get_tokenizer("ViT-B-32")
    dev = next(model.parameters()).device
    with torch.no_grad():
        T = model.encode_text(tok([f"{p}" for p in TEXT + VISUAL]).to(dev)).float()
        T = (T / T.norm(dim=-1, keepdim=True)).cpu().numpy()
    logits = 100.0 * V @ T.T                               # CLIP's logit scale
    p = np.exp(logits - logits.max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    text_score = p[:, :len(TEXT)].sum(1)

    for folder in ("tiles", "found"):
        mf = PUBLIC / folder / "manifest.json"
        if not mf.exists():
            continue
        items = json.loads(mf.read_text(encoding="utf-8"))
        counts = {}
        for it in items:
            i = row.get(it.get("id"))
            if i is None:
                continue
            s = float(text_score[i])
            zone = "text" if it.get("subcategory") == "news" or s >= args.threshold else "visual"
            it["text_score"] = round(s, 3)
            it["zone"] = zone
            counts.setdefault(it.get("subcategory"), {}).setdefault(zone, 0)
            counts[it.get("subcategory")][zone] += 1
        mf.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[{folder}] " + " · ".join(f"{k}: {v.get('text', 0)} text / {v.get('visual', 0)} visual" for k, v in sorted(counts.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
