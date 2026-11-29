"""Wallet statements as PDF: every top-up, charge, refund and adjustment in a week or a month.

    statement_pdf(business, "live", "month", date(2026, 11, 1))  ->  PDF bytes

Weeks run Monday to Sunday, in Windsor time (like everything the admin and dashboard show as "today").
Drawn with ReportLab (pure Python, no browser needed).
"""

from datetime import date, datetime, time, timedelta
from io import BytesIO
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from .models import WalletTransaction
from .wallet import KIND_TEXT

LOCAL_TIME = ZoneInfo("America/Toronto")
PURPLE = colors.HexColor("#6a3df0")
PURPLE_DARK = colors.HexColor("#4b2bd6")
INK = colors.HexColor("#1d1640")
MUTED = colors.HexColor("#625c86")
LINE = colors.HexColor("#e2ddf6")
SOFT = colors.HexColor("#f6f3ff")
GOOD = colors.HexColor("#137a52")
WIDTH, HEIGHT = A4
MARGIN = 18 * mm


def period_range(period, start):
    """(first day, day after the last) for the week or month that contains `start`."""
    if period == "week":
        first = start - timedelta(days=start.weekday())
        return first, first + timedelta(days=7)
    first = start.replace(day=1)
    following = (first + timedelta(days=32)).replace(day=1)
    return first, following


def local_midnight(day):
    return datetime.combine(day, time.min, tzinfo=LOCAL_TIME)


def money(cents, sign=False):
    text = f"${abs(cents) / 100:,.2f}"
    if cents < 0:
        return "-" + text
    return ("+" + text) if sign and cents > 0 else text


def statement_data(business, environment, period, start):
    first, end = period_range(period, start)
    since, until = local_midnight(first), local_midnight(end)
    mine = WalletTransaction.objects.filter(business=business, environment=environment)
    before = mine.filter(created_at__lt=since).order_by("-created_at").first()
    rows = list(mine.filter(created_at__gte=since, created_at__lt=until).order_by("created_at"))
    opening = before.balance_after_cents if before else 0
    return {
        "first": first,
        "last": end - timedelta(days=1),
        "opening": opening,
        "closing": rows[-1].balance_after_cents if rows else opening,
        "money_in": sum(t.amount_cents for t in rows if t.amount_cents > 0),
        "money_out": sum(t.amount_cents for t in rows if t.amount_cents < 0),
        "rows": rows,
    }


def statement_filename(business_name, environment, period, start):
    first, _ = period_range(period, start)
    safe = "".join(c if c.isalnum() else "-" for c in business_name.lower()).strip("-")[:40] or "business"
    return f"aerrand-{environment}-wallet-{period}-{first.isoformat()}-{safe}.pdf"


def statement_pdf(business, business_name, environment, period, start):
    data = statement_data(business, environment, period, start)
    buffer = BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=A4)
    pdf.setTitle(f"Aerrand wallet statement · {business_name}")
    pdf.setAuthor("Aerrand Developer API")
    title = f"{'Weekly' if period == 'week' else 'Monthly'} wallet statement"
    span = f"{data['first'].strftime('%b')} {data['first'].day}, {data['first'].year} – {data['last'].strftime('%b')} {data['last'].day}, {data['last'].year}"
    page = 1

    def header():
        pdf.setFillColor(PURPLE)
        pdf.rect(0, HEIGHT - 46 * mm, WIDTH, 46 * mm, stroke=0, fill=1)
        pdf.setFillColor(colors.white)
        pdf.setFont("Helvetica-Bold", 20)
        pdf.drawString(MARGIN, HEIGHT - 17 * mm, "aerrand")
        pdf.setFont("Helvetica", 9)
        pdf.drawString(MARGIN + 31 * mm, HEIGHT - 17 * mm, "developers")
        pdf.setFont("Helvetica-Bold", 16)
        pdf.drawString(MARGIN, HEIGHT - 30 * mm, title)
        pdf.setFont("Helvetica", 10)
        pdf.drawString(MARGIN, HEIGHT - 37 * mm, f"{business_name}  ·  {environment.capitalize()} wallet  ·  {span}")
        if environment == "test":
            pdf.setFont("Helvetica-Bold", 8.5)
            pdf.drawRightString(WIDTH - MARGIN, HEIGHT - 17 * mm, "TEST MONEY · NOT A REAL CHARGE")

    def footer():
        pdf.setFillColor(MUTED)
        pdf.setFont("Helvetica", 8)
        made = datetime.now(LOCAL_TIME)
        pdf.drawString(MARGIN, 10 * mm, f"Made {made.strftime('%b')} {made.day}, {made.year} at {made.strftime('%H:%M')} (Windsor time) · Amounts in CAD")
        pdf.drawRightString(WIDTH - MARGIN, 10 * mm, f"Page {page}")

    header()
    # Summary boxes
    boxes = [
        ("Opening balance", money(data["opening"]), INK),
        ("Money in", money(data["money_in"], sign=True), GOOD),
        ("Money out", money(data["money_out"]), INK),
        ("Closing balance", money(data["closing"]), PURPLE_DARK),
    ]
    box_w = (WIDTH - 2 * MARGIN - 3 * 4 * mm) / 4
    top = HEIGHT - 56 * mm
    for i, (label, value, color) in enumerate(boxes):
        x = MARGIN + i * (box_w + 4 * mm)
        pdf.setFillColor(SOFT)
        pdf.setStrokeColor(LINE)
        pdf.roundRect(x, top - 20 * mm, box_w, 20 * mm, 3 * mm, stroke=1, fill=1)
        pdf.setFillColor(MUTED)
        pdf.setFont("Helvetica", 8.5)
        pdf.drawString(x + 4 * mm, top - 7 * mm, label)
        pdf.setFillColor(color)
        pdf.setFont("Helvetica-Bold", 14)
        pdf.drawString(x + 4 * mm, top - 15 * mm, value)

    # Table
    columns = [("Date", 0), ("Type", 30 * mm), ("Reference", 62 * mm), ("Details", 92 * mm), ("Amount", 150 * mm), ("Balance", 174 * mm)]
    right_aligned = {"Amount", "Balance"}

    def table_head(y):
        pdf.setFillColor(INK)
        pdf.setFont("Helvetica-Bold", 8.5)
        for name, x in columns:
            if name in right_aligned:
                pdf.drawRightString(MARGIN + x, y, name)
            else:
                pdf.drawString(MARGIN + x, y, name)
        pdf.setStrokeColor(PURPLE)
        pdf.setLineWidth(0.8)
        pdf.line(MARGIN, y - 2.5 * mm, WIDTH - MARGIN, y - 2.5 * mm)
        return y - 8 * mm

    y = table_head(top - 32 * mm)
    if not data["rows"]:
        pdf.setFillColor(MUTED)
        pdf.setFont("Helvetica", 10)
        pdf.drawString(MARGIN, y - 2 * mm, "No wallet activity in this period.")
    for index, t in enumerate(data["rows"]):
        if y < 22 * mm:
            footer()
            pdf.showPage()
            page += 1
            header()
            y = table_head(HEIGHT - 58 * mm)
        if index % 2 == 0:
            pdf.setFillColor(SOFT)
            pdf.rect(MARGIN - 2 * mm, y - 2.2 * mm, WIDTH - 2 * MARGIN + 4 * mm, 6.6 * mm, stroke=0, fill=1)
        when = t.created_at.astimezone(LOCAL_TIME)
        pdf.setFillColor(INK)
        pdf.setFont("Helvetica", 8.5)
        pdf.drawString(MARGIN, y, f"{when.strftime('%b')} {when.day}, {when.strftime('%H:%M')}")
        pdf.drawString(MARGIN + 30 * mm, y, KIND_TEXT.get(t.kind, t.kind))
        pdf.drawString(MARGIN + 62 * mm, y, (t.reference or "—")[:16])
        pdf.setFillColor(MUTED)
        pdf.drawString(MARGIN + 92 * mm, y, (t.description or "")[:34])
        pdf.setFillColor(GOOD if t.amount_cents > 0 else INK)
        pdf.setFont("Helvetica-Bold", 8.5)
        pdf.drawRightString(MARGIN + 150 * mm, y, money(t.amount_cents, sign=True))
        pdf.setFillColor(INK)
        pdf.setFont("Helvetica", 8.5)
        pdf.drawRightString(MARGIN + 174 * mm, y, money(t.balance_after_cents))
        y -= 6.6 * mm
    footer()
    pdf.save()
    return buffer.getvalue()
