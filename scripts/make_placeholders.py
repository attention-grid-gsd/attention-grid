"""Generates placeholder tiles + manifest.json so the app runs before real images arrive.
Usage: python3 scripts/make_placeholders.py   (overwrites public/tiles/)"""
import json, random, colorsys, shutil
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "public" / "tiles"
CATS = {  # subcategory: (category, label, base hue)
    "art_historic": ("art", "Historic art", 0.08),
    "art_modern": ("art", "Modern art", 0.80),
    "news": ("non_art", "News", 0.58),
    "ads": ("non_art", "Ad", 0.0),
}
random.seed(7)
shutil.rmtree(OUT, ignore_errors=True)
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 34)
    small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 22)
except OSError:
    font = small = ImageFont.load_default()
manifest = []
for sub, (cat, label, hue) in CATS.items():
    (OUT / sub).mkdir(parents=True, exist_ok=True)
    for i in range(1, 31):
        h = (hue + random.uniform(-0.06, 0.06)) % 1
        r, g, b = [int(x * 255) for x in colorsys.hls_to_rgb(h, random.uniform(0.45, 0.75), random.uniform(0.35, 0.8))]
        im = Image.new("RGB", (400, 400), (r, g, b))
        d = ImageDraw.Draw(im)
        for _ in range(random.randint(2, 6)):
            x0, y0 = random.randint(0, 300), random.randint(0, 300)
            d.ellipse([x0, y0, x0 + random.randint(40, 160), y0 + random.randint(40, 160)],
                      fill=tuple(min(255, c + random.randint(-60, 60)) for c in (r, g, b)))
        d.rectangle([0, 330, 400, 400], fill=(255, 255, 255))
        d.text((16, 338), f"{label} {i:02d}", fill=(0, 0, 0), font=font)
        d.text((16, 16), "placeholder", fill=(255, 255, 255), font=small)
        iid = f"ph_{sub}_{i:02d}"
        im.save(OUT / sub / f"{iid}.webp", "WEBP", quality=70)
        manifest.append({"id": iid, "file": f"{sub}/{iid}.webp", "category": cat, "subcategory": sub,
                         "source": "placeholder", "title": f"{label} {i:02d}", "creator": None, "date": None,
                         "style": None, "medium": None, "place": None, "outlet": None, "brand": None,
                         "ad_category": None, "source_url": None, "credit": "Placeholder tile", "license": "CC0"})
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
print(len(manifest), "placeholder tiles written to", OUT)
