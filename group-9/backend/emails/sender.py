"""Sends the emails in catalog.py through Resend (https://resend.com).

    send("topup_receipt", user.email, {...facts...}, business=user)

- Optional emails (wallet, deliveries, webhooks) are skipped if the business switched them off.
- `once_per` skips an email if the same one (same kind and dedupe_key) went out recently.
- While EMAIL_TEST_INBOX is set, every email goes there instead, with a note saying who it was for.
- Sending happens in the background: a page never waits for an email, and a failed email never
  breaks the action that triggered it. Every attempt is written to EmailLog.
"""

import logging
from datetime import timedelta
from zoneinfo import ZoneInfo

import requests
from django.conf import settings
from django.template.loader import render_to_string
from django.utils import timezone

from public_api.background import run_in_background

from .catalog import CATALOG, link
from .models import EmailLog, EmailPreferences

logger = logging.getLogger(__name__)
RESEND_URL = "https://api.resend.com/emails"
WINDSOR = ZoneInfo("America/Toronto")
OPTIONAL = ("wallet", "deliveries", "webhooks")


def render(kind, data, redirected_from=""):
    """(subject, html, text) for one email."""
    builder = CATALOG[kind][0]
    content = builder(data)
    category = CATALOG[kind][1]
    content.setdefault("settings_url", link("/dashboard/settings") if category in OPTIONAL else "")
    content["redirected_from"] = redirected_from
    html = render_to_string("emails/base.html", content)
    return content["subject"], html, plain_text(content)


def plain_text(c):
    """The same email as plain text, for email apps that don't show HTML."""
    lines = [c["headline"], ""]
    for paragraph in c.get("paragraphs", []):
        lines += [paragraph, ""]
    if c.get("quote"):
        lines += [f"  “{c['quote']}”", ""]
    for label, value in c.get("details") or []:
        lines.append(f"{label}: {value}")
    if c.get("details"):
        lines.append("")
    if c.get("button_url"):
        lines += [f"{c['button_label']}: {c['button_url']}", ""]
    if c.get("note"):
        lines += [c["note"], ""]
    lines += ["—", c["reason"], "Aerrand Developer API · Windsor, ON"]
    return "\n".join(lines)


def wants(business, category):
    if business is None or category not in OPTIONAL:
        return True
    prefs = EmailPreferences.objects.filter(business=business).first()
    return getattr(prefs, category, True) if prefs else True


def send(kind, to, data, business=None, dedupe_key="", once_per=None):
    """Queue one email. Returns the EmailLog row (or None if there was nobody to send to)."""
    if not to:
        return None
    category = CATALOG[kind][1]
    log = EmailLog(business=business, kind=kind, category=category, to_address=to, dedupe_key=dedupe_key)

    if not wants(business, category):
        log.status, log.detail, log.subject = "skipped", "Switched off in the business's email settings", kind
        log.save()
        return log
    if once_per:
        recent = EmailLog.objects.filter(
            kind=kind, dedupe_key=dedupe_key, business=business, status__in=["queued", "sent"], created_at__gte=timezone.now() - once_per
        )
        if recent.exists():
            log.status, log.detail, log.subject = "skipped", "Sent recently, not repeated", kind
            log.save()
            return log

    test_inbox = settings.EMAIL_TEST_INBOX
    sent_to = test_inbox or to
    subject, html, text = render(kind, data, redirected_from=to if test_inbox and test_inbox.lower() != to.lower() else "")
    log.subject, log.sent_to = subject[:255], sent_to
    if not settings.EMAILS_SEND:
        log.status, log.detail = "not_sent", "Email sending is off (no Resend key, or running tests)"
        log.save()
        return log
    log.save()
    run_in_background(deliver, log.pk, sent_to, subject, html, text)
    return log


def deliver(log_pk, to, subject, html, text):
    try:
        response = requests.post(
            RESEND_URL,
            headers={"Authorization": f"Bearer {settings.RESEND_API_KEY}", "Content-Type": "application/json"},
            json={"from": settings.EMAIL_FROM, "to": [to], "subject": subject, "html": html, "text": text},
            timeout=15,
        )
        body = response.json() if response.content else {}
        if response.status_code < 300:
            EmailLog.objects.filter(pk=log_pk).update(status="sent", provider_id=str(body.get("id", ""))[:80])
        else:
            EmailLog.objects.filter(pk=log_pk).update(status="failed", detail=str(body.get("message", response.status_code))[:300])
    except requests.RequestException as exc:
        logger.warning("Email %s could not be sent: %s", log_pk, type(exc).__name__)
        EmailLog.objects.filter(pk=log_pk).update(status="failed", detail=type(exc).__name__)


# Shorthands used across the app -----------------------------------------------------------


def to_business(kind, business, data, **kwargs):
    """Send to a business owner's email address."""
    return send(kind, getattr(business, "email", ""), data, business=business, **kwargs)


def to_team(kind, data, **kwargs):
    return send(kind, settings.AERRAND_TEAM_EMAIL, data, **kwargs)


def business_name(user):
    profile = getattr(user, "aerrand_user", None)
    return (profile.business_name if profile else "") or "your business"


def first_name(user):
    profile = getattr(user, "aerrand_user", None)
    full = profile.full_name if profile else ""
    return (full or user.first_name or "there").split()[0]


def when(value=None):
    """A date and time in Windsor, e.g. "Nov 19, 2026, 2:14 PM"."""
    local = (value or timezone.now()).astimezone(WINDSOR)
    hour = local.hour % 12 or 12
    return f"{local.strftime('%b')} {local.day}, {local.year}, {hour}:{local.minute:02d} {'AM' if local.hour < 12 else 'PM'}"


ONE_HOUR = timedelta(hours=1)
ONE_DAY = timedelta(days=1)
