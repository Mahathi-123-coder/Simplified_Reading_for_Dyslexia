import io

from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, ListFlowable, ListItem

# Generous margins, larger body text, and wide line spacing — a readable,
# uncluttered layout in the spirit of the extension's dyslexia-friendly
# formatting (we can't embed the OpenDyslexic font itself without shipping
# the font file, so this leans on spacing/size/contrast instead).

TITLE_STYLE = ParagraphStyle(
    name="Title",
    fontName="Helvetica-Bold",
    fontSize=20,
    leading=26,
    spaceAfter=18,
)

HEADING_STYLE = ParagraphStyle(
    name="Heading",
    fontName="Helvetica-Bold",
    fontSize=15,
    leading=20,
    spaceBefore=16,
    spaceAfter=8,
)

BODY_STYLE = ParagraphStyle(
    name="Body",
    fontName="Helvetica",
    fontSize=13,
    leading=22,
    spaceAfter=6,
)


def build_summary_pdf(sections, title: str = "Page Summary") -> bytes:
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=LETTER,
        topMargin=0.9 * inch,
        bottomMargin=0.9 * inch,
        leftMargin=0.9 * inch,
        rightMargin=0.9 * inch,
    )

    story = [Paragraph(title, TITLE_STYLE)]

    for section in sections:
        heading = str(section.get("heading", "")).strip()
        points = section.get("points", [])
        if heading:
            story.append(Paragraph(heading, HEADING_STYLE))
        if points:
            story.append(ListFlowable(
                [ListItem(Paragraph(str(p), BODY_STYLE)) for p in points],
                bulletType="bullet",
                leftIndent=18,
            ))
        story.append(Spacer(1, 4))

    doc.build(story)
    return buffer.getvalue()
