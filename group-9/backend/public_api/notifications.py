"""Messages for the business dashboard's bell (Notification model)."""

from datetime import timedelta

from django.utils import timezone

from .models import Notification

# Webhook events that also tell the business something worth a pop-up.
EVENT_TO_KIND = {
    "errand.accepted": "driver_assigned",
    "errand.delivered": "delivered",
    "errand.cancelled": "cancelled",
}


def where(errand):
    return errand.reference or errand.dropoff.get("label") or "A delivery"


def message(errand, kind, stop_count=1):
    """(title, body) for a notification."""
    if kind == "booked":
        stops = f" ({stop_count} stops)" if stop_count > 1 else ""
        return "New delivery booked", f"{where(errand)}{stops} to {errand.dropoff.get('label')}"
    if kind == "driver_assigned":
        driver = errand.driver or {}
        return (
            f"Driver {driver.get('name', '')} assigned ({driver.get('vehicle_type', '')}, {driver.get('plate_number', '')})",
            where(errand),
        )
    if kind == "delivered":
        return "Delivered", f"{where(errand)} was delivered to {errand.dropoff.get('label')}"
    reason = (errand.cancellation or {}).get("reason")
    return "Cancelled", f"{where(errand)} was cancelled" + (f": {reason}" if reason else "")


def notify(errand, kind, stop_count=1):
    title, body = message(errand, kind, stop_count)
    notify_business(errand.business, kind, title, body, errand.test_mode, errand_id=str(errand.errand_id))


def notify_business(business, kind, title, body, test_mode, errand_id=""):
    """Any message for the bell, e.g. wallet messages that aren't about one delivery."""
    Notification.objects.create(
        business=business,
        kind=kind,
        title=title[:120],
        body=body[:300],
        errand_id=errand_id,
        test_mode=test_mode,
    )


def recently_notified(business, kind, test_mode, minutes):
    since = timezone.now() - timedelta(minutes=minutes)
    return Notification.objects.filter(business=business, kind=kind, test_mode=test_mode, created_at__gte=since).exists()


def notify_for_event(errand, event_type):
    if event_type in EVENT_TO_KIND:
        notify(errand, EVENT_TO_KIND[event_type])
