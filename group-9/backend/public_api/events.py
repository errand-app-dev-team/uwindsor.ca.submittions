"""Webhook events (Aerrand API document, section 7e).

emit_event() builds the event, adds the business's dashboard notification, and sends the webhook
to every endpoint the business registered (webhooks.py signs, sends and retries).
"""

import uuid

from django.utils import timezone

from .notifications import notify_for_event
from .shapes import iso
from .webhooks import send_event

EVENT_TYPES = [
    "errand.payment_confirmed",
    "errand.accepted",
    "errand.arrived_pickup",
    "errand.in_transit",
    "errand.arrived_dropoff",
    "errand.delivered",
    "errand.cancelled",
    "errand.dropoff_updated",
]


def emit_event(errand, event_type):
    """Build the webhook event for this errand, tell the business's dashboard, and send the webhook."""
    notify_for_event(errand, event_type)
    now = timezone.now()
    driver = None
    if errand.driver:
        driver = {"name": errand.driver.get("name"), "vehicle_type": errand.driver.get("vehicle_type")}
    event = {
        "id": f"evt_{uuid.uuid4().hex[:10]}",
        "type": event_type,
        "created_at": iso(now),
        "test_mode": errand.test_mode,
        "data": {
            "errand_id": str(errand.errand_id),
            "batch_id": str(errand.batch_id) if errand.batch_id else None,
            "reference": errand.reference or None,
            "status": errand.status,
            "driver": driver,
            "occurred_at": iso(now),
        },
    }
    send_event(errand.business, event, errand.test_mode)
    return event
