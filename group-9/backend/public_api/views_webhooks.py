"""Business dashboard: webhook endpoints and their send history (dashboard login).

    GET    /v1/dashboard/webhooks/                        list endpoints
    POST   /v1/dashboard/webhooks/                        add one {url, description, events}; returns the secret once
    PATCH  /v1/dashboard/webhooks/<id>/                   {enabled: true|false}
    DELETE /v1/dashboard/webhooks/<id>/
    POST   /v1/dashboard/webhooks/<id>/test/              send a test event now
    GET    /v1/dashboard/webhooks/<id>/deliveries/        send history (newest first)
    POST   /v1/dashboard/webhooks/attempts/<id>/resend/   send that event again now
"""

import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone
from rest_framework import exceptions, status
from rest_framework.response import Response

from developer.views import DashboardView

from . import webhooks
from .events import EVENT_TYPES
from .models import WebhookAttempt, WebhookEndpoint
from .shapes import iso


def endpoint_row(endpoint):
    last = endpoint.attempts.order_by("-created_at").first()
    return {
        "id": str(endpoint.pk),
        "url": endpoint.url,
        "description": endpoint.description,
        "events": endpoint.events,
        "enabled": endpoint.enabled,
        "disabledReason": None if endpoint.enabled else "disabled_by_user",
        "lastDelivery": {"at": iso(last.created_at), "status": last.status_code} if last else None,
        "createdAt": iso(endpoint.created_at),
    }


def attempt_row(attempt):
    return {
        "id": str(attempt.pk),
        "eventId": attempt.event_id,
        "type": attempt.event_type,
        "status": attempt.status_code,
        "error": attempt.error or None,
        "latencyMs": attempt.latency_ms,
        "attempt": attempt.attempt,
        "at": iso(attempt.created_at),
        "nextRetryAt": iso(attempt.next_retry_at),
        "testMode": attempt.test_mode,
    }


def own(model, request, pk, **extra):
    try:
        return model.objects.get(pk=pk, business=request.user, **extra)
    except (model.DoesNotExist, DjangoValidationError, ValueError, TypeError):
        raise exceptions.NotFound("That webhook no longer exists.")


def bad_request(message):
    return Response({"detail": message}, status=status.HTTP_400_BAD_REQUEST)


class WebhookListView(DashboardView):
    def get(self, request):
        endpoints = WebhookEndpoint.objects.filter(business=request.user).order_by("created_at")
        return Response([endpoint_row(e) for e in endpoints])

    def post(self, request):
        url = str(request.data.get("url", "")).strip()
        description = str(request.data.get("description", "")).strip()[:255]
        events = request.data.get("events") or ["*"]

        problem = webhooks.url_problem(url) if len(url) <= 2048 else "That URL is too long."
        if problem:
            return bad_request(problem)
        if not isinstance(events, list) or not all(e == "*" or e in EVENT_TYPES for e in events):
            return bad_request("Pick events from the list, or all events.")
        if WebhookEndpoint.objects.filter(business=request.user).count() >= webhooks.MAX_ENDPOINTS:
            return bad_request(f"You can add up to {webhooks.MAX_ENDPOINTS} endpoints. Delete one first.")

        secret = webhooks.new_secret()
        endpoint = WebhookEndpoint.objects.create(
            business=request.user,
            url=url,
            description=description,
            events=["*"] if "*" in events else events,
            secret_encrypted=webhooks.encrypt(secret),
        )
        # The only time the secret leaves the server.
        return Response({"endpoint": endpoint_row(endpoint), "secret": secret}, status=status.HTTP_201_CREATED)


class WebhookDetailView(DashboardView):
    def patch(self, request, endpoint_id):
        endpoint = own(WebhookEndpoint, request, endpoint_id)
        if "enabled" in request.data:
            endpoint.enabled = bool(request.data["enabled"])
            endpoint.save()
        return Response(endpoint_row(endpoint))

    def delete(self, request, endpoint_id):
        own(WebhookEndpoint, request, endpoint_id).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class WebhookTestView(DashboardView):
    """Send a made-up event now and show what happened."""

    def post(self, request, endpoint_id):
        endpoint = own(WebhookEndpoint, request, endpoint_id)
        now = iso(timezone.now())
        event = {
            "id": f"evt_test_{uuid.uuid4().hex[:8]}",
            "type": "webhook.test",
            "created_at": now,
            "test_mode": True,
            "data": {"message": "This is a test event from the Aerrand dashboard.", "occurred_at": now},
        }
        attempt = webhooks.send_now(endpoint.pk, event, test_mode=True, attempt_number=1)
        attempt.next_retry_at = None  # don't retry a test event
        attempt.save()
        return Response(attempt_row(attempt))


class WebhookDeliveriesView(DashboardView):
    def get(self, request, endpoint_id):
        endpoint = own(WebhookEndpoint, request, endpoint_id)
        return Response([attempt_row(a) for a in endpoint.attempts.order_by("-created_at")[:50]])


class WebhookResendView(DashboardView):
    def post(self, request, attempt_id):
        attempt = own(WebhookAttempt, request, attempt_id)
        return Response(attempt_row(webhooks.resend(attempt)))
