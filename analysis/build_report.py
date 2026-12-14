"""REPORT.md → REPORT.pdf (A4), with the figures embedded. Uses markdown-it + PyMuPDF.

    uv run --project "C:\\Harvard GSD Hard Drive Copy\\VSCode Quant" python analysis/build_report.py
"""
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


def main():
    md = (HERE / "REPORT.md").read_text(encoding="utf-8")
    html = MarkdownIt("commonmark", {"html": True}).enable("table").render(md)
    story = pymupdf.Story(html=html, user_css=CSS, archive=pymupdf.Archive(str(HERE)))
    out = HERE / "REPORT.pdf"
    writer = pymupdf.DocumentWriter(str(out))
    page = pymupdf.paper_rect("a4")
    where = page + (48, 48, -48, -56)
    more, n = 1, 0
    while more:
        dev = writer.begin_page(page)
        more, _ = story.place(where)
        story.draw(dev)
        writer.end_page()
        n += 1
    writer.close()
    # page numbers
    doc = pymupdf.open(out)
    for i, pg in enumerate(doc):
        pg.insert_text((48, page.height - 28), f"Art Is All You Need · build report · {i + 1}/{len(doc)}", fontsize=7, color=(0.45, 0.45, 0.45))
    doc.saveIncr()
    print(f"wrote {out.name} ({n} pages)")


if __name__ == "__main__":
    main()
