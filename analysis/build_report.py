"""REPORT.md → REPORT.pdf (A4), with the figures embedded. Uses markdown-it + PyMuPDF.

    uv run --project "C:\\Harvard GSD Hard Drive Copy\\VSCode Quant" python analysis/build_report.py
"""
import re
from pathlib import Path

import pymupdf
from markdown_it import MarkdownIt

HERE = Path(__file__).resolve().parent

CSS = """
* { font-family: sans-serif; }
body { font-size: 9.5pt; line-height: 1.45; color: #111; }
h1 { font-size: 17pt; font-weight: bold; margin: 0 0 4pt 0; }
h2 { font-size: 12.5pt; font-weight: bold; margin: 16pt 0 4pt 0; }
h3 { font-size: 10.5pt; font-weight: bold; margin: 10pt 0 3pt 0; }
p, li { margin: 0 0 5pt 0; }
code { font-family: monospace; font-size: 8.5pt; }
pre { font-family: monospace; font-size: 8pt; }
img { width: 100%; }
em { color: #555; }
table { border-collapse: collapse; margin: 4pt 0 8pt 0; }
th, td { border: 0.5pt solid #bbb; padding: 2pt 4pt; font-size: 8.5pt; text-align: left; vertical-align: top; }
th { font-weight: bold; }
blockquote { color: #555; margin: 4pt 0 6pt 10pt; }
"""


IMG = re.compile(r"!\[[^\]]*\]\([^)]+\)")
PAGE = pymupdf.paper_rect("a4")
WHERE = PAGE + (48, 48, -48, -56)


FIG_MAX = 1600   # px: figures are embedded at most this wide, as JPEG, to keep the PDF small


def figures(md):
    """The figures, scaled down and as JPEG, in an archive; and the text pointing at them."""
    arch = pymupdf.Archive()
    for name in sorted(set(re.findall(r"\]\((figures/[^)]+)\.png\)", md))):
        pix = pymupdf.Pixmap(str(HERE / f"{name}.png"))
        if pix.colorspace.n != 3:
            pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
        if pix.width > FIG_MAX:
            pix = pymupdf.Pixmap(pix, FIG_MAX, round(pix.height * FIG_MAX / pix.width), None)
        if pix.alpha:
            pix = pymupdf.Pixmap(pix, 0)   # drop the alpha channel
        arch.add((pix.tobytes("jpg", jpg_quality=88), f"{name}.jpg"))
    return arch, re.sub(r"\]\((figures/[^)]+)\.png\)", r"](\1.jpg)", md)


def render(md, out, arch):
    """Write the PDF. "<!-- pagebreak -->" on its own line starts a new page. Returns the pages."""
    writer = pymupdf.DocumentWriter(str(out))
    for part in md.split("<!-- pagebreak -->"):
        html = MarkdownIt("commonmark", {"html": True}).enable("table").render(part)
        story = pymupdf.Story(html=html, user_css=CSS, archive=arch)
        more = 1
        while more:
            dev = writer.begin_page(PAGE)
            more, _ = story.place(WHERE)
            story.draw(dev)
            writer.end_page()
    writer.close()
    return pymupdf.open(out)


def widths(doc):
    """Width of every image, in document order."""
    return [i["bbox"][2] - i["bbox"][0] for pg in doc
            for i in sorted(pg.get_image_info(), key=lambda i: i["bbox"][1])]


def main():
    arch, md = figures((HERE / "REPORT.md").read_text(encoding="utf-8"))
    out = HERE / "REPORT.pdf"
    # A figure that lands at the foot of a page is shrunk to fit what is left of it. Find the first
    # shrunk figure, start a new page before it, and render again, until none is shrunk.
    spans = [m.start() for m in IMG.finditer(md)]
    breaks = set()
    for _ in range(60):
        text = md
        for k in sorted(breaks, reverse=True):
            text = text[:spans[k]] + "<!-- pagebreak -->\n" + text[spans[k]:]
        doc = render(text, out, arch)
        w = widths(doc)
        if len(w) != len(spans):
            break   # images and figures don't line up: leave the layout as it is
        full = max(w)
        small = [k for k, x in enumerate(w) if x < 0.9 * full and k not in breaks]
        if not small:
            break
        breaks.add(small[0])
        doc.close()
    for i, pg in enumerate(doc):
        pg.insert_text((48, PAGE.height - 28), f"Attention Is What We Design · final report · {i + 1}/{len(doc)}", fontsize=7, color=(0.45, 0.45, 0.45))
    # one copy of each font and image (every part embeds its own), compressed
    tmp = out.with_suffix(".tmp.pdf")
    doc.save(str(tmp), garbage=4, deflate=True, deflate_images=True, deflate_fonts=True)
    doc.close()
    tmp.replace(out)
    doc = pymupdf.open(out)
    print(f"wrote {out.name} ({len(doc)} pages, {len(breaks)} figures moved to a new page, {out.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
