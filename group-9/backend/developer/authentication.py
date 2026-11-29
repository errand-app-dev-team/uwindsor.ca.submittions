"""Checks API keys on public API requests (step 8).

    Authorization: Bearer aer_test_...      (or)      X-Api-Key: aer_test_...

Any problem with the key -> 401. Dashboard login tokens are not accepted here.
"""

from datetime import timedelta

from django.utils import timezone
from rest_framework import authentication, exceptions

from .keys import hash_key
from .models import ApiKey
from .rate_limit import seconds_until_allowed


def read_key_from_request(request):
    header = authentication.get_authorization_header(request).decode()
    if header.lower().startswith("bearer "):
        return header[7:].strip()
    return request.headers.get("X-Api-Key", "").strip()


class ApiKeyAuthentication(authentication.BaseAuthentication):
    def authenticate(self, request):
        key = read_key_from_request(request)
        if not key:
            return None  # no key sent; the view's IsAuthenticated turns this into a 401

        if not key.startswith(("aer_test_", "aer_live_")):
            raise exceptions.AuthenticationFailed("Invalid API key.")

        # Look the key up by its hash. We never compare against stored plain keys.
        try:
            api_key = ApiKey.objects.select_related("owner").get(key_hash=hash_key(key))
        except ApiKey.DoesNotExist:
            raise exceptions.AuthenticationFailed("Invalid API key.")
        request.logged_key = api_key  # so this request shows in the business's API logs

        if api_key.status == "revoked":
            raise exceptions.AuthenticationFailed("This API key has been revoked.")
        if api_key.is_expired():
            raise exceptions.AuthenticationFailed("This API key has expired.")
        if not api_key.owner.is_active:
            raise exceptions.AuthenticationFailed("Invalid API key.")

        wait = seconds_until_allowed(api_key)
        if wait is not None:
            raise exceptions.Throttled(wait, f"Too many requests. Try again in {wait} seconds.")

        # Remember when the key was last used (at most once a minute, to avoid a write per request).
        now = timezone.now()
        if api_key.last_used_at is None or now - api_key.last_used_at > timedelta(minutes=1):
            api_key.last_used_at = now
            api_key.save(update_fields=["last_used_at"])

        # request.user = the business owner, request.auth = the ApiKey
        return (api_key.owner, api_key)

    def authenticate_header(self, request):
        # Makes DRF answer 401 (not 403) when the key is missing or wrong.
        return "Bearer"
