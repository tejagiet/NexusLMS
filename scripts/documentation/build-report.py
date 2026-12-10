from pathlib import Path
import json

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Mm, Pt, RGBColor
from PIL import Image
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Image as PdfImage, PageBreak, Paragraph, SimpleDocTemplate, Spacer
from xml.sax.saxutils import escape

ROOT = Path.cwd()
DOCS = ROOT / "docs"
OUT = DOCS / "documentation"
OUT.mkdir(parents=True, exist_ok=True)
PAGES = json.loads((ROOT / "scripts/documentation/report.json").read_text(encoding="utf-8"))
assert len(PAGES) == 37
FONT = "Times New Roman"
FONTS = Path("C:/Windows/Fonts")
pdfmetrics.registerFont(TTFont(FONT, str(FONTS / "times.ttf")))
pdfmetrics.registerFont(TTFont(FONT + " Bold", str(FONTS / "timesbd.ttf")))
ACCENT = "#17423E"

def configure(document):
    section = document.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.left_margin = section.right_margin = section.top_margin = section.bottom_margin = Inches(1)
    for name, size in [("Normal", 12), ("Heading 1", 16), ("Heading 2", 14)]:
        style = document.styles[name]
        style.font.name = FONT
        style.font.size = Pt(size)
        style.font.color.rgb = RGBColor.from_string("182B31")
        style.paragraph_format.line_spacing = 1.5
        style.paragraph_format.space_after = Pt(10)
    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.style = document.styles["Normal"]
    field = OxmlElement("w:fldSimple")
    field.set(qn("w:instr"), "PAGE")
    footer._p.append(field)

def figure_path(token):
    return DOCS / ("screenshots/" + token if token.endswith(".png") else ".render/figures/" + token + ".png")

def footer_pdf(canvas, document):
    canvas.setFont(FONT, 12)
    canvas.drawCentredString(A4[0] / 2, 40, str(document.page))

def build():
    document = Document()
    configure(document)
    document.core_properties.title = "NEXUS LMS"
    document.core_properties.subject = "Institutional Learning and Course Management System"
    heading = ParagraphStyle("Heading", fontName=FONT + " Bold", fontSize=16, leading=24, textColor=colors.HexColor(ACCENT), spaceAfter=16)
    body = ParagraphStyle("Body", fontName=FONT, fontSize=12, leading=18, textColor=colors.HexColor("#182B31"), spaceAfter=10)
    cover = ParagraphStyle("Cover", parent=heading, alignment=TA_CENTER)
    middle = ParagraphStyle("Middle", parent=body, alignment=TA_CENTER)
    caption = ParagraphStyle("Caption", parent=middle, fontSize=11, leading=16, spaceBefore=8)
    story = []
    figure = 0
    for index, (title, *items) in enumerate(PAGES):
        if index:
            document.add_page_break()
            story.append(PageBreak())
        if index == 0:
            top = document.add_heading(title, level=1)
            top.alignment = WD_ALIGN_PARAGRAPH.CENTER
            top.paragraph_format.space_before = Pt(135)
            story.extend([Spacer(1, 135), Paragraph(escape(title), cover)])
            values = items
            for value in values:
                para = document.add_paragraph(value)
                para.alignment = WD_ALIGN_PARAGRAPH.CENTER
                story.append(Paragraph(escape(value), middle))
            continue
        document.add_heading(title, level=1)
        story.append(Paragraph(escape(title), heading))
        for value in items:
            if value.startswith("#"):
                token = value[1:]
                figure += 1
                image = figure_path(token)
                description = token.removesuffix(".png").split("-", 1)[1] if token[:2].isdigit() else token.removesuffix(".png")
                legend = f"Figure {figure}. {description.replace('-', ' ').capitalize()}"
                if image.exists():
                    with Image.open(image) as original:
                        width, height = original.size
                    scale = min(440 / width, 278 / height)
                    block = document.add_paragraph()
                    block.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    block.add_run().add_picture(str(image), width=Pt(width * scale), height=Pt(height * scale))
                    story.append(PdfImage(str(image), width=width * scale, height=height * scale))
                else:
                    document.add_paragraph("Capture unavailable in this report build.")
                    story.append(Paragraph("Capture unavailable in this report build.", body))
                doc_caption = document.add_paragraph(legend)
                doc_caption.alignment = WD_ALIGN_PARAGRAPH.CENTER
                story.append(Paragraph(escape(legend), caption))
            else:
                document.add_paragraph(value)
                story.append(Paragraph(escape(value), body))
    document.save(OUT / "NEXUS_LMS_Report.docx")
    target = SimpleDocTemplate(str(OUT / "NEXUS_LMS_Report.pdf"), pagesize=A4, leftMargin=72, rightMargin=72, topMargin=72, bottomMargin=72, title="NEXUS LMS")
    target.build(story, onFirstPage=footer_pdf, onLaterPages=footer_pdf)

def logbook():
    document = Document()
    configure(document)
    document.add_heading("Industrial training logbook", level=1)
    for value in ["Trainee name", "Registration number", "Institution", "Training organization", "Training period", "Institutional mentor", "Industry supervisor"]:
        document.add_paragraph(value + " ____________________________________")
    document.add_paragraph("Use one page per week. Enter only completed activities and verified evidence. Leave the supervisor sign-off blank until review.")
    for week in range(1, 27):
        document.add_page_break()
        document.add_heading(f"Training week {week}", level=1)
        document.add_paragraph("Dates _____________________   Work location _____________________")
        table = document.add_table(rows=1, cols=3)
        table.style = "Table Grid"
        for cell, text in zip(table.rows[0].cells, ["Day and date", "Activity and evidence", "Hours"]):
            cell.text = text
        for day in ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]:
            row = table.add_row()
            row.cells[0].text = day
            for cell in row.cells:
                cell.add_paragraph("")
        document.add_paragraph("Weekly learning and questions")
        document.add_paragraph("________________________________________________________________")
        document.add_paragraph("Supervisor comments")
        document.add_paragraph("________________________________________________________________")
        sign = document.add_paragraph("Supervisor name, signature and date ____________________________")
        sign.paragraph_format.space_before = Inches(0.6)
    document.save(DOCS / "learning/Industrial_Training_Logbook.docx")

if __name__ == "__main__":
    build()
    logbook()
