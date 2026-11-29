"""Business reporting — a quick operational summary of a business's deliveries.

Aggregates the business's own errands: how many there are, a breakdown by status, how
many were delivered today, total spend, and the current wallet balance. Scoped to the
owning business (tenant isolation).
"""
import csv
import io
from collections import Counter
from datetime import datetime, timezone

from . import db, wallet


def summary(owner):
    errs = list(db.errands().find({"business_owner_id": owner}))
    by_status = Counter(e.get("status", "unknown") for e in errs)

    today = datetime.now(timezone.utc).date()
    delivered_today = sum(
        1 for e in errs
        if e.get("status") == "delivered"
        and e.get("created_at") and _as_date(e["created_at"]) == today
    )

    total_spend = sum(
        e.get("price", 0) for e in errs
        if (e.get("payment") or {}).get("status") == "paid"
    )

    return {
        "total_errands": len(errs),
        "by_status": dict(by_status),
        "delivered_today": delivered_today,
        "total_spend_cad": round(total_spend, 2),
        "wallet_balance_cad": round(wallet.get_balance(owner) / 100, 2),
    }


def _as_date(value):
    """created_at is a datetime; be tolerant of a string if one slips in."""
    if hasattr(value, "date"):
        return value.date()
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()


def _fmt_dt(value):
    """Return a readable 'YYYY-MM-DD HH:MM:SS' timestamp (or '')."""
    if not value:
        return ""
    if hasattr(value, "isoformat"):
        value = value.isoformat()
    return str(value).replace("T", " ")[:19]


def _delivered_at(doc):
    for ev in (doc.get("timeline") or []):
        if ev.get("status") == "delivered":
            return _fmt_dt(ev.get("at"))
    return ""


def errands_csv(owner):
    """A detailed, human-readable CSV of every delivery for this business: what it was,
    who it was for, who delivered it, who received it (proof of delivery), the full price
    breakdown and the key timestamps. Scoped to the owning business."""
    rows = list(db.errands().find({"business_owner_id": owner}).sort("created_at", -1))
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([
        "Delivery code", "Status", "Test mode", "Vehicle",
        "Pickup (lat, lng)", "Drop-off (lat, lng)",
        "Recipient", "Recipient phone",
        "Driver (delivered by)", "Received by (proof)", "Proof note", "Received at",
        "Route price (CAD)", "HST (CAD)", "Total charged (CAD)", "Payment",
        "Scheduled", "Created", "Delivered",
    ])
    for d in rows:
        pu = d.get("pickup") or {}
        do = d.get("dropoff") or {}
        contact = do.get("contact") or {}
        driver = d.get("driver") or {}
        proof = d.get("proof_of_delivery") or {}
        pr = d.get("pricing") or {}
        pay = d.get("payment") or {}
        w.writerow([
            d.get("delivery_code", ""), d.get("status", ""),
            "yes" if d.get("test_mode") else "no", d.get("vehicle_type", ""),
            f"{pu.get('lat', '')}, {pu.get('lng', '')}",
            f"{do.get('lat', '')}, {do.get('lng', '')}",
            contact.get("name", ""), contact.get("phone_number", ""),
            driver.get("name", ""), proof.get("recipient_name", ""),
            proof.get("note", ""), _fmt_dt(proof.get("confirmed_at")),
            pr.get("routePrice", ""), pr.get("hst", ""), pr.get("chargeTotal", ""),
            pay.get("status", ""),
            _fmt_dt(d.get("scheduled_at")), _fmt_dt(d.get("created_at")), _delivered_at(d),
        ])
    return buf.getvalue()
