import io
import os

from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, ListFlowable, ListItem

# The real OpenDyslexic font, embedded directly in the PDF — not a
# lookalike. reportlab's TTFont loader only accepts TrueType (glyf-outline)
# fonts; OpenDyslexic's official release only ships CFF-outline .otf/.woff,
# so fonts/*.ttf here are that same .otf converted to .ttf via otf2ttf
# (lossless outline conversion, not a different font).
FONTS_DIR = os.path.join(os.path.dirname(__file__), "fonts")
REGULAR_FONT = "OpenDyslexic"
BOLD_FONT = "OpenDyslexic-Bold"

_fonts_registered = False


def _ensure_fonts_registered():
    global _fonts_registered
    if _fonts_registered:
        return
    pdfmetrics.registerFont(TTFont(REGULAR_FONT, os.path.join(FONTS_DIR, "OpenDyslexic-Regular.ttf")))
    pdfmetrics.registerFont(TTFont(BOLD_FONT, os.path.join(FONTS_DIR, "OpenDyslexic-Bold.ttf")))
    _fonts_registered = True


_ensure_fonts_registered()

# Generous margins, larger body text, and wide line spacing on top of the
# real dyslexia-friendly typeface — matches the extension's own reading
# formatting instead of approximating it with a generic font.

TITLE_STYLE = ParagraphStyle(
    name="Title",
    fontName=BOLD_FONT,
    fontSize=20,
    leading=28,
    spaceAfter=18,
)

HEADING_STYLE = ParagraphStyle(
    name="Heading",
    fontName=BOLD_FONT,
    fontSize=15,
    leading=22,
    spaceBefore=16,
    spaceAfter=8,
)

BODY_STYLE = ParagraphStyle(
    name="Body",
    fontName=REGULAR_FONT,
    fontSize=13,
    leading=24,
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
