"""Before / after embedding maps, drawn by the site's own code (src/atlasStage.js) in a browser:
the CLIP map of all 1,000 grid images as the t-SNE mosaic, then the same images reshuffled into a grid for three simulated visitors
(the one who kept the most historic art, the most news, the most ads) and for the room.
Needs the dev server (npx vite --port 5199).

    uv run -q --with playwright --with pillow python analysis/render_maps.py [http://localhost:5199]

Writes analysis/figures/25_maps_before_after.png.
"""
import base64
import io
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5199"

JS = """async () => {
  const S = await import('/src/atlasStage.js');
  const { loadImageEmbeddings } = await import('/src/embeddings.js');
  const { splitSession, splitRoom, computeRoomMost } = await import('/src/most.js');
  const { loadMostContext } = await import('/src/mostView.js');
  const A = await S.loadAtlas();
  const emb = await loadImageEmbeddings();
  const demo = await fetch('/demo/visitors.json').then((r) => r.json());
  const rows = demo.v_most_exposures;
  // v_mosts has no session key; a simulated visitor's start time identifies it
  const startOf = new Map(rows.map((r) => [r.session_key, r.started_at]));
  const mostByStart = new Map(demo.v_mosts.map((m) => [m.started_at, m]));
  const mosts = { get: (k) => mostByStart.get(startOf.get(k)) };
  const bySession = new Map();
  for (const r of rows) { if (!bySession.has(r.session_key)) bySession.set(r.session_key, []); bySession.get(r.session_key).push(r); }
  const sub = new Map(A.items.map((it) => [it.id, it]));
  const subOf = new Map(rows.map((r) => [r.image_id, r.subcategory]));
  // the visitor who kept the largest share of each category (by dwell)
  const pickFor = (cat) => {
    let best = null, bestShare = -1;
    for (const [k, rs] of bySession) {
      const kept = rs.filter((r) => r.attended);
      const tot = kept.reduce((a, r) => a + Number(r.total_dwell_ms), 0) || 1;
      const share = kept.filter((r) => subOf.get(r.image_id) === cat).reduce((a, r) => a + Number(r.total_dwell_ms), 0) / tot;
      if (share > bestShare && mosts.get(k)?.most_image_id) { best = k; bestShare = share; }
    }
    return best;
  };
  const c = document.createElement('canvas');
  const stage = new S.Stage(c, A, { srcFor: () => '' });
  stage.stop();
  const draw = (pose) => {
    c.width = c.height = 900;
    stage.draw({ list: [...pose.sprites].map(([key, s]) => ({ key, ...s })), bg: 0, caption: '' }, c.getContext('2d'), 900, 900, 1);
    return c.toDataURL('image/png');
  };
  const ctx = await loadMostContext({ withFragments: false });
  const out = { before: draw(S.mapPose(A, '')), after: [] };
  for (const [cat, label] of [['art_historic', 'a visitor who kept historic art'], ['news', 'a visitor who kept news'], ['ads', 'a visitor who kept ads']]) {
    const k = pickFor(cat);
    const rs = bySession.get(k).map((r) => ({ ...r, outcome: r.attended ? 'kept' : 'faded' }));
    const sp = splitSession(rs, 300, { zoneOf: ctx.zoneOf });
    const vec = emb.vectors.get(mosts.get(k).most_image_id);
    out.after.push({ label, png: draw(S.shufflePose(A, { vec, vectors: emb.vectors, kept: new Map(sp.kept.map((x) => [x.id, x.w])), letGo: new Set(sp.letGo), shown: sp.shown, caption: '' })) });
  }
  const room = computeRoomMost(rows, ctx, {});
  const sr = splitRoom(rows, { zoneOf: ctx.zoneOf });
  const kept = new Map(sr.kept.map((x) => [x.id, x.w]));
  out.after.push({ label: `the room (${bySession.size} visitors)`, png: draw(S.shufflePose(A, { vec: ctx.imageVectors.get(room.most_image_id), vectors: ctx.imageVectors, kept, letGo: new Set(sr.letGo.filter((id) => !kept.has(id))), caption: '' })) });
  return out;
}"""


def img(data_url):
    return Image.open(io.BytesIO(base64.b64decode(data_url.split(",")[1]))).convert("RGB")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page()
        pg.goto(f"{BASE}/cloud")
        out = pg.evaluate(JS)
        b.close()
    P, G, T = 520, 16, 34
    panels = [("before: the CLIP mosaic", img(out["before"]))] + [("after: " + a["label"], img(a["png"])) for a in out["after"]]
    W = len(panels) * P + (len(panels) - 1) * G
    sheet = Image.new("RGB", (W, P + T), "white")
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("consola.ttf", 16)
    except OSError:
        font = ImageFont.load_default()
    for i, (label, im) in enumerate(panels):
        x = i * (P + G)
        sheet.paste(im.resize((P, P), Image.LANCZOS), (x, T))
        d.text((x + 6, 8), label.upper(), fill=(22, 21, 20), font=font)
        if i == 0:
            d.line([(x + P + G // 2, T), (x + P + G // 2, T + P)], fill=(22, 21, 20), width=2)
    dst = ROOT / "analysis" / "figures" / "25_maps_before_after.png"
    sheet.save(dst)
    print("wrote", dst.relative_to(ROOT))


if __name__ == "__main__":
    main()
