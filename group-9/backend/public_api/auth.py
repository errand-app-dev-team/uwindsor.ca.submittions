"""Checks the API key on every public API request.

Order (stop at the first failure):
  1. read the key            -> 401 invalid_api_key
  2. find the key            -> 401 invalid_api_key (unknown, revoked or expired)
     ...and count it          -> 429 rate_limited (over settings.API_RATE_LIMIT_PER_MINUTE)
  3. business approved?      -> 412 business_not_approved
  4. key has the permission? -> 403 insufficient_scope
  5. record the use, and attach request.api_key and request.business
"""

import hmac
import re
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from developer.keys import hash_key
from developer.models import ApiKey
from developer.permissions import approval_status
from developer.rate_limit import seconds_until_allowed

from .errors import ApiError
from .scopes import ENDPOINT_SCOPES, SCOPE_LABELS

# Keys made in the dashboard: aer_test_ or aer_live_ followed by 40 letters/digits.
KEY_FORMAT = re.compile(r"^aer_(test|live)_[A-Za-z0-9]{40}$")


def invalid_key():
    return ApiError(401, "invalid_api_key", "The API key is missing, wrong, revoked or expired.")


def read_key(request):
    """The key from 'Authorization: Bearer aer_...', or '' if there isn't one."""
    header = request.headers.get("Authorization", "")
    if not header.lower().startswith("bearer "):
        return ""
    return header[7:].strip()


def check_api_key(request, endpoint):
    # 1. Read the key.
    raw_key = read_key(request)
    if not KEY_FORMAT.match(raw_key):
        raise invalid_key()

    # 2. Find it by its hash. Rotated keys keep working until their 24-hour grace ends (expires_at).
    key_hash = hash_key(raw_key)
    api_key = ApiKey.objects.select_related("owner").filter(key_hash=key_hash).first()
    if api_key is None or not hmac.compare_digest(api_key.key_hash, key_hash):
        raise invalid_key()
    request.logged_key = api_key  # so this request shows in the business's API logs, even if it fails below
    if api_key.owner.username == settings.SHOWCASE_EMAIL and not settings.DEMO_MODE:
        raise invalid_key()  # the showcase's demo key only works while demo mode is on
    if api_key.status == "revoked" or api_key.is_expired() or not api_key.owner.is_active:
        raise invalid_key()

    # Each key may make a limited number of requests per minute.
    wait = seconds_until_allowed(api_key)
    if wait is not None:
        raise ApiError(
            429,
            "rate_limited",
            f"Too many requests. Try again in {wait} seconds.",
            {"retry_after_seconds": wait},
            headers={"Retry-After": str(wait)},
        )

    # 3. The business must be approved by an Aerrand admin.
    status = approval_status(api_key.owner)
    if status != "approved":
        message = "Your business is still under review. You can use the API once Aerrand approves it."
        if status == "suspended":
            message = "Aerrand has suspended API access for your business. Contact Aerrand to turn it back on."
        raise ApiError(412, "business_not_approved", message, {"approval_status": status})

    # 4. The key must have the permission this endpoint needs.
    needed = ENDPOINT_SCOPES[endpoint]
    if needed not in api_key.scopes:
        label = SCOPE_LABELS[needed]
        raise ApiError(
            403,
            "insufficient_scope",
            f"This key doesn't have the '{label}' permission. Edit the key in your dashboard to add it.",
            {"required_scope": needed},
        )

    # 5. Record the use (at most once a minute, to avoid a database write on every request).
    now = timezone.now()
    if api_key.last_used_at is None or now - api_key.last_used_at > timedelta(minutes=1):
        api_key.last_used_at = now
        api_key.save(update_fields=["last_used_at"])

    request.api_key = api_key
    request.business = api_key.owner
    request.environment = api_key.environment  # "test" or "live"
