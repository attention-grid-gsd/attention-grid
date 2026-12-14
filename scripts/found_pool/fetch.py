"""Builds the "found pool": real images that are never shown in the grid, used only as
candidates for each visitor's found most (so it is an image they have never seen).

Equal shares from the grid's four sources, excluding anything already in public/tiles/:
  art_historic  Art Institute of Chicago API, public domain, date_start <= 1886
  art_modern    WikiArt (huggan/wikiart on Hugging Face), post-Impressionist styles, read shard by shard
  ads           MAdVerse (Zenodo record 10657763), English ads, single files pulled from the remote zips
                with HTTP range requests (remotezip); the archives are never downloaded whole
  news          Freedom Forum "Today's Front Pages", today's print front pages

Each image: square crop (centre for art and ads, top-anchored for news) → 400×400 WebP, quality 75,
into public/found/<subcategory>/<id>.webp, listed in public/found/manifest.json (tiles schema + "pool": "found").
Art and ads keep the grid's aspect-ratio rule (0.75–1.33) before cropping.

Polite: about 1 request per second per source, a descriptive User-Agent, no paywall workarounds.
Resumable: images already in public/found/ are kept; run it again to top up. If a source fails,
the others continue and the failure is reported at the end.

    python scripts/found_pool/fetch.py --count 1000
    python scripts/found_pool/fetch.py --count 1000 --only news
Then re-run:  python scripts/embeddings/embed.py
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import random
import re
import sys
import time
import traceback
from datetime import date, timedelta
from pathlib import Path

import requests
from PIL import Image

REPO = Path(__file__).resolve().parents[2]
TILES = REPO / "public" / "tiles"
OUT = REPO / "public" / "found"
UA = "AttentionGrid-ClassProject/0.2 (Harvard course project, non-commercial research; found-pool builder)"
SIZE, QUALITY = 400, 75
ASPECT = (0.75, 1.33)
SEED = 20261213

session = requests.Session()
session.headers["User-Agent"] = UA


class Polite:
    """At most one request per `gap` seconds."""

    def __init__(self, gap: float = 1.0):
        self.gap, self.last = gap, 0.0

    def wait(self):
        d = time.time() - self.last
        if d < self.gap:
            time.sleep(self.gap - d)
        self.last = time.time()


def get(url, polite: Polite, **kw):
    for attempt in range(3):
        polite.wait()
        try:
            r = session.get(url, timeout=60, **kw)
            if r.status_code == 200:
                return r
            if r.status_code in (404, 403):
                return None
        except requests.RequestException:
            pass
        time.sleep(2 * (attempt + 1))
    return None


def square(im: Image.Image, top: bool) -> Image.Image:
    im = im.convert("RGB")
    w, h = im.size
    s = min(w, h)
    x = (w - s) // 2
    y = 0 if top else (h - s) // 2
    return im.crop((x, y, x + s, y + s)).resize((SIZE, SIZE), Image.LANCZOS)


def save(entry: dict, im: Image.Image, top: bool = False) -> dict:
    path = OUT / entry["file"]
    path.parent.mkdir(parents=True, exist_ok=True)
    square(im, top).save(path, "WEBP", quality=QUALITY, method=6)
    entry["pool"] = "found"
    return entry


def base(**kw) -> dict:
    keys = ["id", "file", "category", "subcategory", "source", "title", "creator", "date", "style", "medium", "place",
            "outlet", "brand", "ad_category", "source_url", "image_url", "credit", "license", "width", "height"]
    return {k: kw.get(k) for k in keys}


# ------------------------------------------------------------------ sources

def aic(n: int, exclude: set, have: set):
    polite = Polite(1.0)
    hdr = {"AIC-User-Agent": UA}
    fields = "id,title,artist_title,date_display,date_start,place_of_origin,artwork_type_title,classification_title,medium_display,style_title,image_id,thumbnail"
    out, page, seed = [], 0, SEED
    while len(out) < n and page < 60:
        polite.wait()
        body = {
            "query": {"function_score": {
                "query": {"bool": {"filter": [
                    {"term": {"is_public_domain": True}},
                    {"range": {"date_start": {"lte": 1886}}},
                    {"exists": {"field": "image_id"}},
                ]}},
                "random_score": {"seed": seed, "field": "id"}, "boost_mode": "replace",
            }},
            "fields": fields.split(","), "limit": 100, "from": page * 100,
        }
        r = session.post("https://api.artic.edu/api/v1/artworks/search", json=body, headers=hdr, timeout=60)
        r.raise_for_status()
        rows = r.json().get("data", [])
        if not rows:
            break
        page += 1
        for a in rows:
            iid = f"aic_{a['id']}"
            if iid in exclude or iid in have or not a.get("image_id"):
                continue
            th = a.get("thumbnail") or {}
            w, h = th.get("width"), th.get("height")
            if not w or not h or not (ASPECT[0] <= w / h <= ASPECT[1]):
                continue
            url = f"https://www.artic.edu/iiif/2/{a['image_id']}/full/843,/0/default.jpg"
            res = get(url, polite, headers=hdr)
            if res is None:
                continue
            try:
                im = Image.open(io.BytesIO(res.content))
            except Exception:
                continue
            title, creator, d = a.get("title"), a.get("artist_title"), a.get("date_display")
            e = base(id=iid, file=f"art_historic/{iid}.webp", category="art", subcategory="art_historic",
                     source="Art Institute of Chicago", title=title, creator=creator, date=d,
                     style=a.get("style_title"), medium=a.get("artwork_type_title"), place=a.get("place_of_origin"),
                     source_url=f"https://www.artic.edu/artworks/{a['id']}", image_url=url, license="CC0",
                     credit=", ".join(x for x in [creator, title, d, "Art Institute of Chicago"] if x),
                     width=w, height=h)
            out.append(save(e, im))
            have.add(iid)
            if len(out) % 25 == 0:
                print(f"  aic {len(out)}/{n}", flush=True)
            if len(out) >= n:
                break
    return out


WIKIART_STYLES = {"Post_Impressionism", "Pointillism", "Fauvism", "Expressionism", "Cubism", "Analytical_Cubism",
                  "Synthetic_Cubism", "Art_Nouveau", "Naive_Art_Primitivism", "Abstract_Expressionism", "Action_painting",
                  "Color_Field_Painting", "Minimalism", "Pop_Art", "New_Realism", "Contemporary_Realism"}


def wikiart(n: int, exclude: set, have: set, existing=(), artist_cap: int | None = None, max_shards: int = 8):
    # No per-artist or per-style cap by default, so the found pool gets its full 250 (pass artist_cap to spread it out)
    import pyarrow.parquet as pq
    from huggingface_hub import HfFileSystem
    info = get("https://datasets-server.huggingface.co/info?dataset=huggan/wikiart", Polite(1.0)).json()
    feats = list(info["dataset_info"].values())[0]["features"]
    names = {k: feats[k]["names"] for k in ("artist", "style", "genre")}
    used_shards = {e.split("_")[1] for e in exclude if e.startswith("wikiart_")}
    shards = [f"{i:02d}" for i in range(72) if f"{i:02d}" not in used_shards]
    random.Random(SEED).shuffle(shards)
    fs = HfFileSystem()
    out, per_artist, per_style = [], {}, {}
    for e in existing:  # count what earlier runs already took
        per_artist[e.get("creator") or "Unknown Artist"] = per_artist.get(e.get("creator") or "Unknown Artist", 0) + 1
        per_style[e.get("style")] = per_style.get(e.get("style"), 0) + 1
    style_cap = max(4, (n + len(existing)) // 8)
    for k, sh in enumerate(shards):
        if len(out) >= n:
            break
        if k >= max_shards:  # each shard is ~500 MB; don't stream the whole dataset for a few more images
            print(f"  wikiart: stopping after {max_shards} shards", flush=True)
            break
        path = f"datasets/huggan/wikiart/data/train-000{sh}-of-00072.parquet"
        print(f"  wikiart: reading shard {sh} (~500 MB)…", flush=True)
        t = pq.read_table(fs.open(path, block_size=8 * 2**20))
        rows = list(range(t.num_rows))
        random.Random(SEED + int(sh)).shuffle(rows)
        cols = {c: t.column(c) for c in ("artist", "style", "genre", "image")}
        for r in rows:
            iid = f"wikiart_{sh}_{r}"
            style = names["style"][cols["style"][r].as_py()]
            artist = names["artist"][cols["artist"][r].as_py()]
            if style not in WIKIART_STYLES or iid in exclude or iid in have:
                continue
            if artist_cap and (per_artist.get(artist, 0) >= artist_cap or per_style.get(style, 0) >= style_cap):
                continue
            img = cols["image"][r].as_py()
            try:
                im = Image.open(io.BytesIO(img["bytes"]))
            except Exception:
                continue
            w, h = im.size
            if not (ASPECT[0] <= w / h <= ASPECT[1]):
                continue
            creator = None if artist == "Unknown Artist" else artist
            e = base(id=iid, file=f"art_modern/{iid}.webp", category="art", subcategory="art_modern", source="WikiArt",
                     creator=creator, style=style, medium=names["genre"][cols["genre"][r].as_py()],
                     source_url="https://huggingface.co/datasets/huggan/wikiart",
                     license="WikiArt - non-commercial research only",
                     credit=", ".join(x for x in [creator, "WikiArt"] if x), width=w, height=h)
            out.append(save(e, im))
            have.add(iid)
            per_artist[artist] = per_artist.get(artist, 0) + 1
            per_style[style] = per_style.get(style, 0) + 1
            if len(out) >= n:
                break
        print(f"  wikiart {len(out)}/{n}", flush=True)
        del t, cols
    return out


def madverse(n: int, exclude_paths: set, have: set):
    from remotezip import RemoteZip
    polite = Polite(1.0)
    api = "https://zenodo.org/api/records/10657763/files/{}/content"
    # (zip, annotation file, share): online ads and newspaper ads, in the same ratio as the grid (~3:1)
    plan = [("OnlineAds.zip", "web_annot_j.json", 0.75), ("Advert_Gallery.zip", "adgal_annot_j.json", 0.25)]
    out = []
    rng = random.Random(SEED)
    for zname, aname, share in plan:
        want = round(n * share) if zname == "OnlineAds.zip" else n - len(out)
        ann = get(api.format(aname), polite).json()
        english = {}
        for a in ann:
            p = a["img_path"].replace("\\", "/").lstrip("./")
            if a.get("language") == "english":
                english[p] = a
        polite.wait()
        z = RemoteZip(api.format(zname), headers={"User-Agent": UA})
        files = [i for i in z.infolist() if not i.is_dir() and i.filename in english]
        print(f"  madverse {zname}: {len(files)} English files listed", flush=True)
        # Spread across categories: round-robin over leaf categories, at most 3 per brand
        by_cat = {}
        for f in files:
            if f.filename in exclude_paths:
                continue
            by_cat.setdefault(english[f.filename]["hier_annot"][0], []).append(f)
        for v in by_cat.values():
            rng.shuffle(v)
        per_brand, got = {}, 0
        cats = sorted(by_cat)
        while got < want and any(by_cat.values()):
            for c in cats:
                if got >= want or not by_cat[c]:
                    continue
                f = by_cat[c].pop()
                a = english[f.filename]
                brand = a["hier_annot"][-1]
                iid = "madverse_f_" + hashlib.sha1(f.filename.encode()).hexdigest()[:10]
                if per_brand.get(brand, 0) >= 3 or iid in have:
                    continue
                polite.wait()
                try:
                    im = Image.open(io.BytesIO(z.read(f.filename)))
                    im.load()
                except Exception:
                    continue
                w, h = im.size
                if not (ASPECT[0] <= w / h <= ASPECT[1]):
                    continue
                hier = a["hier_annot"]
                e = base(id=iid, file=f"ads/{iid}.webp", category="non_art", subcategory="ads", source="MAdVerse",
                         creator=brand, brand=brand, ad_category=hier[0], style=hier[1] if len(hier) > 2 else None,
                         medium="internet" if a.get("source") == "internet" else "newspaper",
                         source_url="https://zenodo.org/records/10657763", license="Rights reserved by respective owners",
                         credit=f"{brand}, MAdVerse", width=w, height=h)
                e["archive_path"] = f.filename
                out.append(save(e, im))
                have.add(iid)
                per_brand[brand] = per_brand.get(brand, 0) + 1
                got += 1
                if len(out) % 25 == 0:
                    print(f"  madverse {len(out)}/{n}", flush=True)
        z.close()
    return out


def freedom_forum(n: int, exclude: set, have: set):
    polite = Polite(1.0)
    sm = get("https://frontpages.freedomforum.org/sitemap.xml", polite).text
    papers = {}
    for code, slug in re.findall(r"newspapers/([a-z]{2,4}_[a-z0-9]+)-([^<\"\s]+)", sm):
        papers[code] = slug.replace("_", " ")
    used = {e[len("news_"):] for e in exclude if e.startswith("news_")}
    fresh = [c for c in sorted(papers) if c not in used]
    seen_before = [c for c in sorted(papers) if c in used]
    rng = random.Random(SEED)
    rng.shuffle(fresh)
    rng.shuffle(seen_before)
    print(f"  freedom forum: {len(papers)} papers, {len(fresh)} not in the grid", flush=True)
    out = []
    today = date.today()
    for code in fresh + seen_before:  # papers new to the grid first
        if len(out) >= n:
            break
        for d in (today, today - timedelta(days=1)):
            iid = f"ff_{code}_{d.isoformat()}"
            if iid in have:
                break
            url = f"https://d2dr22b2lm4tvw.cloudfront.net/{code}/{d.isoformat()}/front-page-large.jpg"
            res = get(url, polite)
            if res is None:
                continue
            try:
                im = Image.open(io.BytesIO(res.content))
                im.load()
            except Exception:
                continue
            w, h = im.size
            outlet = papers[code]
            e = base(id=iid, file=f"news/{iid}.webp", category="non_art", subcategory="news", source="Freedom Forum",
                     creator=outlet, outlet=outlet, medium="print", date=d.isoformat(),
                     source_url=f"https://frontpages.freedomforum.org/newspapers/{code}-{outlet.replace(' ', '_')}",
                     image_url=url, license="Publisher copyright",
                     credit=f"{outlet}, {d.isoformat()}, Freedom Forum", width=w, height=h)
            out.append(save(e, im, top=True))
            have.add(iid)
            if len(out) % 25 == 0:
                print(f"  news {len(out)}/{n}", flush=True)
            break
    return out


# ------------------------------------------------------------------ main

SOURCES = {"art_historic": aic, "art_modern": wikiart, "ads": madverse, "news": freedom_forum}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--count", type=int, default=1000, help="total images, split equally over the four sources")
    ap.add_argument("--only", choices=list(SOURCES), action="append", help="run only these sources (repeatable)")
    args = ap.parse_args()

    tiles = json.loads((TILES / "manifest.json").read_text(encoding="utf-8"))
    exclude = {t["id"] for t in tiles}
    exclude_paths = {t["archive_path"] for t in tiles if t.get("archive_path")}

    OUT.mkdir(parents=True, exist_ok=True)
    mf = OUT / "manifest.json"
    manifest = json.loads(mf.read_text(encoding="utf-8")) if mf.exists() else []
    manifest = [e for e in manifest if (OUT / e["file"]).exists() and e["id"] not in exclude]
    have = {e["id"] for e in manifest}

    per = args.count // 4
    report = {}
    for sub, fn in SOURCES.items():
        if args.only and sub not in args.only:
            continue
        already = sum(1 for e in manifest if e["subcategory"] == sub)
        need = per - already
        print(f"[{sub}] have {already}, fetching {max(need, 0)}", flush=True)
        if need <= 0:
            report[sub] = f"ok ({already})"
            continue
        try:
            if sub == "art_modern":
                got = fn(need, exclude, have, existing=[e for e in manifest if e["subcategory"] == sub])
            else:
                got = fn(need, exclude_paths if sub == "ads" else exclude, have)
            report[sub] = f"ok (+{len(got)}, total {already + len(got)})" if len(got) >= need else f"short (+{len(got)} of {need})"
        except Exception as ex:  # keep going with the other sources
            traceback.print_exc()
            got = []
            report[sub] = f"FAILED: {type(ex).__name__}: {ex}"
        manifest += got
        mf.write_text(json.dumps(manifest, ensure_ascii=False, indent=0), encoding="utf-8")

    print("\nfound pool:", len(manifest), "images")
    for k, v in report.items():
        print(f"  {k:13s} {v}")
    print("next: python scripts/embeddings/embed.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
