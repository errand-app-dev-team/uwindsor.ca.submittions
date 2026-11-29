"""Saves one row per API-key request for the dashboard's API logs page.

Add RequestLogMixin to any view that API keys call. The key check must set
`request.logged_key` to the ApiKey it found (even a revoked one), so the row
belongs to the right business.
"""

import logging
import secrets
import time

from .models import ApiRequestLog

logger = logging.getLogger(__name__)


def new_request_id():
    return "req_" + secrets.token_hex(8)


def error_code_of(response):
    """The error code from our error shape {"error": {"code": ...}}, or ""."""
    data = getattr(response, "data", None)
    if isinstance(data, dict) and isinstance(data.get("error"), dict):
        return str(data["error"].get("code", ""))[:60]
    return ""


def record_request(request, response, started, request_id):
    api_key = getattr(request, "logged_key", None)
    if api_key is None:
        return  # no key we recognise, so there's no business to show it to
    try:
        ApiRequestLog.objects.create(
            business_id=api_key.owner_id,
            request_id=request_id,
            key_prefix=api_key.prefix,
            environment=api_key.environment,
            method=request.method,
            path=request.path[:255],
            status_code=response.status_code,
            error_code=error_code_of(response),
            duration_ms=round((time.monotonic() - started) * 1000),
        )
    except Exception:
        # A failed log write must never break the API call itself.
        logger.exception("Could not save API request log")


class RequestLogMixin:
    """Times the request, gives it a request id, and logs it after the response is ready."""

    def dispatch(self, request, *args, **kwargs):
        started = time.monotonic()
        request_id = new_request_id()
        response = super().dispatch(request, *args, **kwargs)
        response["X-Request-Id"] = request_id
        record_request(self.request, response, started, request_id)
        return response
