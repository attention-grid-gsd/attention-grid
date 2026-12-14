"""What kind of image each grid image is, within its category, for "what catches attention within news,
within modern art, …" (summaries on the site and the report). Writes public/cloud/kinds.json:
  {"version": 1, "kinds": {id: kind}, "labels": {sub: [kinds]}}
  ads           the ad's product category (MAdVerse metadata), e.g. food, electronics
  modern art    the WikiArt style, e.g. Expressionism
  historic art  the medium (Art Institute of Chicago metadata), e.g. print, photograph
  news          the subject of the front page, by CLIP zero-shot against a short list of subjects
                (the stored image vectors against "a newspaper front page about …"). Plain matching
                against fixed words: nothing is generated.
Run:  python scripts/embeddings/kinds.py"""
import json
import numpy as np
from clipcore import PUBLIC, load_model, read_bin

NEWS = {
    "politics": "politicians, an election or government",
    "war and conflict": "war, soldiers or a conflict",
    "disaster": "a fire, flood, storm or disaster",
    "crime and courts": "crime, police or a trial",
    "sports": "sports, athletes or a game",
    "business and money": "business, the economy or money",
    "health and science": "health, medicine or science",
    "holidays and community": "a holiday, a celebration or local community life",
    "a portrait": "one person, a large portrait photograph",
    "weather and nature": "the weather, snow or nature",
}

def tidy(s):
    return str(s).replace("_", " ").strip().lower()

def main():
    tiles = json.loads((PUBLIC / "tiles" / "manifest.json").read_text(encoding="utf-8"))
    meta = json.loads((PUBLIC / "embeddings" / "ids.json").read_text(encoding="utf-8"))
    V = read_bin(PUBLIC / "embeddings" / "vectors.bin", meta["count"]).astype(np.float32)
    V /= np.linalg.norm(V, axis=1, keepdims=True)
    row = {it["id"]: i for i, it in enumerate(meta["items"])}
    model, _, torch = load_model()
    import open_clip
    tok = open_clip.get_tokenizer("ViT-B-32")
    names = list(NEWS)
    with torch.no_grad():
        T = model.encode_text(tok([f"a newspaper front page about {NEWS[k]}" for k in names]).to(next(model.parameters()).device)).float()
    T = (T / T.norm(dim=-1, keepdim=True)).cpu().numpy()
    kinds = {}
    for t in tiles:
        s = t["subcategory"]
        if s == "ads": k = tidy(t.get("ad_category") or "other")
        elif s == "art_modern": k = tidy(t.get("style") or "other")
        elif s == "art_historic": k = tidy(t.get("medium") or "other")
        elif s == "news" and t["id"] in row: k = names[int(np.argmax(T @ V[row[t["id"]]]))]
        else: k = "other"
        kinds[t["id"]] = k
    labels = {}
    for t in tiles: labels.setdefault(t["subcategory"], {}).setdefault(kinds[t["id"]], 0); labels[t["subcategory"]][kinds[t["id"]]] += 1
    out = {"version": 1, "kinds": kinds, "counts": labels}
    (PUBLIC / "cloud" / "kinds.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    for s, c in labels.items(): print(s, dict(sorted(c.items(), key=lambda x: -x[1])))

if __name__ == "__main__":
    main()
