"""REPORT.md -> REPORT.docx (Word), with the figures embedded.

    uv run --with pypandoc_binary --with python-docx python analysis/build_docx.py
"""
import re
import sys
import tempfile
from pathlib import Path

import pypandoc
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor, Inches

HERE = Path(__file__).resolve().parent
md = (HERE / "REPORT.md").read_text(encoding="utf-8")
missing = re.findall(r"^[A-Z_]{8,}$", md, re.M)
if missing:
    print("warning: unfilled placeholders:", missing, file=sys.stderr)
# Figures at the full text width
md = md.replace("<!-- pagebreak -->", "")
md = re.sub(r"!\[([^\]]*)\]\(([^)]+\.png)\)(?!\{)", r"![\1](\2){width=6.5in}", md)

out = HERE / "REPORT.docx"
with tempfile.TemporaryDirectory() as tmp:
    src = Path(tmp) / "report.md"
    src.write_text(md, encoding="utf-8")
    pypandoc.convert_file(str(src), "docx", format="markdown+pipe_tables-implicit_figures",
                          outputfile=str(out), extra_args=[f"--resource-path={HERE}"])

# House style: black text, one sans-serif face, A4-friendly margins, plain tables.
doc = Document(out)
for sec in doc.sections:
    sec.left_margin = sec.right_margin = Inches(0.9)
    sec.top_margin = sec.bottom_margin = Inches(0.9)
FONT = "Arial"
sizes = {"Normal": 10.5, "Body Text": 10.5, "First Paragraph": 10.5, "Compact": 10.5, "Title": 22,
         "Heading 1": 16, "Heading 2": 13, "Heading 3": 11.5, "Image Caption": 9, "Caption": 9}
for st in doc.styles:
    if st.type != 1:  # paragraph styles only
        continue
    f = st.font
    f.name = FONT
    f.color.rgb = RGBColor(0, 0, 0)
    rpr = st.element.get_or_add_rPr()
    fonts = rpr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts"); rpr.append(fonts)
    for a in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        fonts.set(qn(a), FONT)
    for a in ("w:asciiTheme", "w:hAnsiTheme", "w:cstheme", "w:eastAsiaTheme"):
        fonts.attrib.pop(qn(a), None)
    if st.name in sizes:
        f.size = Pt(sizes[st.name])
    if st.name.startswith("Heading") or st.name == "Title":
        f.bold = True
        f.italic = False
        st.paragraph_format.space_before = Pt(14 if st.name == "Heading 1" else 10)
        st.paragraph_format.space_after = Pt(4)
        st.paragraph_format.keep_with_next = True

for t in doc.tables:
    t.alignment = WD_TABLE_ALIGNMENT.LEFT
    t.style = doc.styles["Table Grid"] if "Table Grid" in [s.name for s in doc.styles] else t.style
    tblPr = t._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        e = OxmlElement(f"w:{edge}")
        e.set(qn("w:val"), "single"); e.set(qn("w:sz"), "4"); e.set(qn("w:color"), "000000")
        borders.append(e)
    tblPr.append(borders)
    for cell in t.rows[0].cells:
        for p in cell.paragraphs:
            for r in p.runs:
                r.bold = True
    for row in t.rows:
        for cell in row.cells:
            for p in cell.paragraphs:
                for r in p.runs:
                    r.font.size = Pt(9.5)

# Keep a figure on the same page as its caption (the italic paragraph after it)
for p in doc.paragraphs:
    if p._p.xpath(".//pic:pic"):
        p.paragraph_format.keep_with_next = True

doc.save(out)
print("wrote", out)
