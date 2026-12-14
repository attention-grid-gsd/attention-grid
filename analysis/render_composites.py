"""Renders the simulated visitors' composites with the site's own renderer (src/composite.js), so the
report figures look exactly like the site. Needs the dev server (npx vite --port 5199) and Playwright.

    uv run -q --with playwright python analysis/render_composites.py [http://localhost:5199]

Writes analysis/out/composites/<key>.png; make_figures.py uses them for figures 15-16.
"""
import base64
import hashlib
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "analysis" / "out" / "composites"
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5199"


def recipe_key(recipe):
    items = ",".join(f"{i['fragment_id']}:{i['x']}:{i['y']}:{i['scale']}:{i['z']}" for i in recipe["items"])
    return hashlib.sha1(items.encode()).hexdigest()[:16]


def main():
    sim = json.loads((ROOT / "analysis" / "out" / "simulated_mosts.json").read_text(encoding="utf-8"))
    recipes = [p["result"]["most_composite"] for p in sim["personas"] if p.get("result") and p["result"].get("most_composite")]
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page()
        pg.goto(f"{BASE}/cloud")
        for r in recipes:
            url = pg.evaluate("""async (recipe) => {
                const { drawComposite } = await import('/src/composite.js');
                const { loadFragments } = await import('/src/embeddings.js');
                const { loadManifest, tileUrl } = await import('/src/images.js');
                const fr = await loadFragments(recipe.fragments_version);
                const byId = Object.fromEntries((await loadManifest()).map((i) => [i.id, i]));
                const c = document.createElement('canvas');
                await drawComposite(c, recipe, fr.items, (id) => tileUrl(byId[id] || { file: '' }));
                return c.toDataURL('image/png');
            }""", r)
            (OUT / f"{recipe_key(r)}.png").write_bytes(base64.b64decode(url.split(",")[1]))
        b.close()
    print(f"rendered {len(recipes)} composites to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
