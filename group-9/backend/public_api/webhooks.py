"""Sending webhooks (Aerrand API document, section 7e).

Each event is POSTed to every enabled endpoint of the business that wants it, signed with

    Aerrand-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the endpoint's secret>

Every try is saved as a WebhookAttempt. A failed try is retried after 1 min, 5 min, 30 min, 2 h,
12 h and 24 h. Due retries are sent by retry_due_webhooks(), which runs at most once a minute
when API requests come in (maybe_retry_soon), or on a schedule with
`python manage.py send_webhook_retries`.
"""

import base64
import hashlib
import hmac
import ipaddress
import json
import secrets
import socket
import string
import time
from datetime import timedelta
from urllib.parse import urlparse

import requests
from cryptography.fernet import Fernet
from django.conf import settings
from django.core.cache import cache
from django.utils import timezone

from .background import run_in_background
from .models import WebhookAttempt, WebhookEndpoint

RETRY_DELAYS = [timedelta(minutes=1), timedelta(minutes=5), timedelta(minutes=30), timedelta(hours=2), timedelta(hours=12), timedelta(hours=24)]
TIMEOUT_SECONDS = 10
MAX_ENDPOINTS = 5
ALPHABET = string.ascii_letters + string.digits


# ---------------------------------------------------------------------------
# Secrets
# ---------------------------------------------------------------------------


def fernet():
    """Encrypts endpoint secrets. Uses WEBHOOK_SECRET_ENCRYPTION_KEY, or a key made from SECRET_KEY if that's empty."""
    key = settings.WEBHOOK_SECRET_ENCRYPTION_KEY
    if not key:
        key = base64.urlsafe_b64encode(hashlib.sha256(settings.SECRET_KEY.encode()).digest()).decode()
    return Fernet(key.encode())


def new_secret():
    return "aer_whsec_" + "".join(secrets.choice(ALPHABET) for _ in range(40))


def encrypt(secret):
    return fernet().encrypt(secret.encode()).decode()


def decrypt(secret_encrypted):
    return fernet().decrypt(secret_encrypted.encode()).decode()


def sign(secret, timestamp, body):
    """The Aerrand-Signature header value. body is the exact bytes we send."""
    digest = hmac.new(secret.encode(), f"{timestamp}.".encode() + body, hashlib.sha256).hexdigest()
    return f"t={timestamp},v1={digest}"


def signature_is_valid(secret, header, body, tolerance_seconds=300):
    """What a receiver does: check the signature and that it's recent. Used by the showcase's test receiver."""
    try:
        parts = dict(part.split("=", 1) for part in header.split(","))
        timestamp = int(parts["t"])
    except (ValueError, KeyError):
        return False
    if abs(time.time() - timestamp) > tolerance_seconds:
        return False
    return hmac.compare_digest(sign(secret, timestamp, body), header)


# ---------------------------------------------------------------------------
# Which URLs we send to
# ---------------------------------------------------------------------------


def url_problem(url):
    """Why we won't send to this URL, or None if it's fine.

    Must be https and point at a public internet address (not our own servers or a private
    network). With DEBUG on, http and localhost are allowed for local testing.
    """
    parsed = urlparse(url)
    if not parsed.hostname or parsed.scheme not in ("http", "https"):
        return "Enter a full URL, like https://example.com/aerrand/webhook"
    if settings.DEBUG:
        return None
    if parsed.scheme != "https":
        return "Webhook URLs must start with https://"
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(parsed.hostname, None)}
    except socket.gaierror:
        return "We couldn't find that web address."
    for address in addresses:
        ip = ipaddress.ip_address(address)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return "Webhook URLs must point at a public internet address."
    return None


def wants(endpoint, event_type):
    return endpoint.enabled and ("*" in endpoint.events or event_type in endpoint.events)


# ---------------------------------------------------------------------------
# Sending
# ---------------------------------------------------------------------------


def send_event(business, event, test_mode):
    """Send an event to each endpoint of this business that wants it, without making the caller wait."""
    for endpoint in WebhookEndpoint.objects.filter(business=business, enabled=True):
        if wants(endpoint, event["type"]):
            run_in_background(send_now, endpoint.pk, event, test_mode, 1)


def send_now(endpoint_pk, event, test_mode, attempt_number):
    """POST the event to one endpoint, save the attempt, and schedule a retry if it failed."""
    endpoint = WebhookEndpoint.objects.get(pk=endpoint_pk)
    body = json.dumps(event, separators=(",", ":")).encode()
    timestamp = int(time.time())
    headers = {
        "Content-Type": "application/json",
        "Aerrand-Signature": sign(decrypt(endpoint.secret_encrypted), timestamp, body),
        "Aerrand-Event-Id": event["id"],
        "Aerrand-Event-Type": event["type"],
        "User-Agent": "Aerrand-Webhooks/1.0",
    }

    status_code, error = None, ""
    started = time.monotonic()
    problem = url_problem(endpoint.url)
    if problem:
        error = problem
    else:
        try:
            response = requests.post(endpoint.url, data=body, headers=headers, timeout=TIMEOUT_SECONDS, allow_redirects=False)
            status_code = response.status_code
        except requests.RequestException as exc:
            error = type(exc).__name__  # e.g. ConnectTimeout, ConnectionError
    latency_ms = round((time.monotonic() - started) * 1000)

    succeeded = status_code is not None and 200 <= status_code < 300
    retry_at = None
    if not succeeded and attempt_number <= len(RETRY_DELAYS):
        retry_at = timezone.now() + RETRY_DELAYS[attempt_number - 1]

    if not succeeded:
        from emails import sender

        sender.to_business(
            "webhook_failing",
            endpoint.business,
            {"url": endpoint.url, "event": event["type"], "problem": f"Answered {status_code}" if status_code else (error or "No answer")},
            dedupe_key=str(endpoint.pk),
            once_per=sender.ONE_DAY,
        )
    return WebhookAttempt.objects.create(
        endpoint=endpoint,
        business_id=endpoint.business_id,
        event_id=event["id"],
        event_type=event["type"],
        payload=event,
        test_mode=test_mode,
        attempt=attempt_number,
        status_code=status_code,
        latency_ms=latency_ms,
        error=error[:300],
        succeeded=succeeded,
        next_retry_at=retry_at,
    )


def resend(attempt):
    """Send the same event again now (the dashboard's Resend button). Cancels any scheduled retry."""
    WebhookAttempt.objects.filter(endpoint=attempt.endpoint, event_id=attempt.event_id).update(next_retry_at=None)
    latest = WebhookAttempt.objects.filter(endpoint=attempt.endpoint, event_id=attempt.event_id).order_by("-attempt").first()
    return send_now(attempt.endpoint_id, attempt.payload, attempt.test_mode, latest.attempt + 1)


# ---------------------------------------------------------------------------
# Retries
# ---------------------------------------------------------------------------


def retry_due_webhooks():
    """Send every retry that is due. Returns how many were sent."""
    sent = 0
    for attempt in WebhookAttempt.objects.filter(next_retry_at__lte=timezone.now()):
        # Claim it first, so two checks running at once don't both send it.
        if not WebhookAttempt.objects.filter(pk=attempt.pk, next_retry_at__isnull=False).update(next_retry_at=None):
            continue
        if attempt.endpoint.enabled:
            send_now(attempt.endpoint_id, attempt.payload, attempt.test_mode, attempt.attempt + 1)
            sent += 1
    return sent


def maybe_retry_soon():
    """Check for due retries, at most once a minute (called when API requests come in)."""
    if cache.add("webhook-retry-check", True, timeout=60):
        run_in_background(retry_due_webhooks)
