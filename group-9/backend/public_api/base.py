"""Things every public API view shares: the key check, errors, errand lookup and idempotency."""

import uuid
from datetime import timedelta

from django.db import IntegrityError
from django.utils import timezone
from rest_framework import exceptions
from rest_framework.response import Response
from rest_framework.views import APIView

from developer.request_log import RequestLogMixin

from .auth import check_api_key
from .drivers import check_jobs
from .errors import ApiError, error_response, validation_failed
from .models import Errand, IdempotencyRecord
from .scopes import ENDPOINT_SCOPES
from .webhooks import maybe_retry_soon

IDEMPOTENCY_HOURS = 24


class PublicView(RequestLogMixin, APIView):
    """Base for every /v1 public endpoint. Set `endpoint` to its key in scopes.ENDPOINT_SCOPES."""

    endpoint = None
    authentication_classes = []  # we check the API key ourselves, in auth.py
    permission_classes = []

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        maybe_retry_soon()  # send any webhook retries that are due (at most once a minute)
        check_jobs()  # release scheduled deliveries, carry on jobs a restart stopped (at most once a minute)
        if ENDPOINT_SCOPES[self.endpoint] is not None:
            check_api_key(request, self.endpoint)

    def handle_exception(self, exc):
        # Turn every error into the shape from the Aerrand API document.
        if isinstance(exc, ApiError):
            return error_response(exc.status, exc.code, exc.message, exc.details, exc.headers)
        if isinstance(exc, (exceptions.ParseError, exceptions.UnsupportedMediaType)):
            return error_response(400, "validation_failed", "Send the request body as JSON.")
        if isinstance(exc, exceptions.MethodNotAllowed):
            return error_response(405, "method_not_allowed", f"{exc.detail}")
        return super().handle_exception(exc)


def get_body(request):
    """The JSON body as a dict."""
    if not isinstance(request.data, dict):
        raise validation_failed({"body": ["Send a JSON object."]})
    return request.data


def errand_not_found():
    return ApiError(404, "errand_not_found", "No errand with this id was found for your API key.")


def get_own_errand(request, errand_id):
    """The errand, but only if it belongs to this business and matches the key's test/live mode.

    Anything else returns 404, so we never reveal that another business's errand exists.
    """
    try:
        errand_uuid = uuid.UUID(str(errand_id))
    except ValueError:
        raise errand_not_found()
    errand = Errand.objects.filter(
        errand_id=errand_uuid, business=request.business, test_mode=request.environment == "test"
    ).first()
    if errand is None:
        raise errand_not_found()
    return errand


def idempotency_key(request):
    key = request.headers.get("Idempotency-Key", "").strip()
    if len(key) > 255:
        raise validation_failed({"Idempotency-Key": ["Use at most 255 characters."]})
    return key


def saved_response(request, path):
    """If this Idempotency-Key was already used for this request, the saved response. Otherwise None."""
    key = idempotency_key(request)
    if not key:
        return None
    # Forget anything older than 24 hours.
    IdempotencyRecord.objects.filter(created_at__lt=timezone.now() - timedelta(hours=IDEMPOTENCY_HOURS)).delete()
    record = IdempotencyRecord.objects.filter(
        business=request.business, environment=request.environment, key=key, path=path
    ).first()
    if record is None:
        return None
    return Response(record.response_body, status=record.response_status, headers={"Idempotent-Replayed": "true"})


def save_response(request, path, response):
    """Remember a successful response under the request's Idempotency-Key (if it sent one)."""
    key = idempotency_key(request)
    if not key or not 200 <= response.status_code < 300:
        return
    try:
        IdempotencyRecord.objects.create(
            business=request.business,
            environment=request.environment,
            key=key,
            path=path,
            response_status=response.status_code,
            response_body=response.data,
        )
    except IntegrityError:
        pass  # another request with the same key finished first; its response is already saved
