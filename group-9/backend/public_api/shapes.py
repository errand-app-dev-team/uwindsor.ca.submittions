"""Turns errands into the JSON shapes from the Aerrand API document (sections 2, 3 and 7).

Field names are copied exactly from the document, including where they differ between
sections (for example `stop_count` here and `stopCount` in quotes).
"""

from django.conf import settings

from .models import Errand

# Statuses where an Aerrander has been assigned.
DRIVER_STATUSES = ["accepted", "arrived", "picked_up", "in_transit", "arrived_dropoff", "delivered"]


def iso(value):
    return value.strftime("%Y-%m-%dT%H:%M:%SZ") if value else None


def money_number(amount_cents):
    return round(amount_cents / 100, 2)


def money_text(amount_cents):
    return f"{amount_cents / 100:.2f}"


def place(stored, with_contact=True):
    """A stored pickup/drop-off without our internal id."""
    result = {"label": stored.get("label"), "lat": stored.get("lat"), "lng": stored.get("lng")}
    if with_contact:
        result["contact"] = stored.get("contact", {})
    return result


def pricing(errand):
    return {
        "currency": "CAD",
        "route_price": money_number(errand.route_price_cents),
        "hst": money_number(errand.hst_cents),
        "charge_total": money_number(errand.charge_total_cents),
        "amount_cents": errand.charge_total_cents,
    }


def payment_state(errand):
    return "paid" if errand.payment_status else "unpaid"


def checkout_url(request, errand):
    """Link to the test payment page, while a checkout_link booking is still unpaid."""
    if errand.payment_status or not errand.checkout_token or errand.status == "cancelled":
        return None
    return request.build_absolute_uri(f"/v1/test-payments/{errand.checkout_token}/")


def tracking_links(request, errand):
    business_site = settings.TRACKING_PAGE_BASE_URL.rstrip("/")  # our customer tracking page (frontend /track/<id>)
    return {
        "self": request.build_absolute_uri(f"/v1/errands/{errand.errand_id}/tracking"),
        "public_url": f"{business_site}/track/{errand.errand_id}",
    }


def single_errand(request, errand):
    """Response for creating a single drop-off (section 2)."""
    return {
        "errand_id": str(errand.errand_id),
        "delivery_id": str(errand.pk),
        "status": errand.status,
        "reference": errand.reference or None,
        "vehicle_type": errand.vehicle_type or None,
        "created_at": iso(errand.created_at),
        "scheduled_at": iso(errand.scheduled_at),
        "delivery_code": errand.delivery_code,
        "pricing": pricing(errand),
        "payment": {
            "status": payment_state(errand),
            "method": errand.payment_method,
            "checkout_url": checkout_url(request, errand),
            "reference": errand.payment_reference or None,
        },
        "pickup": place(errand.pickup),
        "dropoff": place(errand.dropoff),
        "tracking": tracking_links(request, errand),
        "metadata": errand.metadata,
    }


def route_stop(errand):
    return {
        "errand_id": str(errand.errand_id),
        "index": errand.batch_index,
        "reference": errand.reference or None,
        "label": errand.dropoff.get("label"),
        "lat": errand.dropoff.get("lat"),
        "lng": errand.dropoff.get("lng"),
        "receiver_name": errand.dropoff.get("contact", {}).get("name"),
        "status": errand.status,
        "price": money_text(errand.price_cents),
        "payment_status": errand.payment_status,
        "delivery_code": errand.delivery_code,
    }


def route(request, errands):
    """Response for creating a multi-stop route (section 3)."""
    first = errands[0]
    return {
        "batch_id": str(first.batch_id),
        "status": first.status,
        "stop_count": len(errands),
        "vehicle_type": first.vehicle_type or None,
        "created_at": iso(first.created_at),
        "pricing": pricing(first),
        "payment": {
            "status": payment_state(first),
            "method": first.payment_method,
            "total": money_text(first.charge_total_cents),
            "checkout_url": checkout_url(request, first),
            "covers": [str(e.errand_id) for e in errands],
        },
        "stops": [route_stop(e) for e in errands],
    }


def tracking(errand):
    """The live view (section 7a)."""
    has_driver = errand.status in DRIVER_STATUSES
    batch = None
    if errand.batch_id:
        batch = {"id": str(errand.batch_id), "index": errand.batch_index, "size": errand.batch_size}
    return {
        "errand_id": str(errand.errand_id),
        "delivery_id": str(errand.pk),
        "status": errand.status,
        "workflow_phase": errand.status if has_driver else None,
        "is_accepted": has_driver,
        "driver": errand.driver,
        "driver_location": errand.driver_location,
        "delivery_code": errand.delivery_code,
        "accepted_at": iso(errand.accepted_at),
        "started_at": iso(errand.started_at),
        "completed_at": iso(errand.completed_at),
        "updated_at": iso(errand.updated_at),
        "timeline": errand.timeline,
        "proof_of_delivery": errand.proof_of_delivery,
        "batch": batch,
    }


def full_errand(request, errand):
    """Everything from create, plus tracking, plus the extra fields in section 7c."""
    record = single_errand(request, errand)
    record.update(tracking(errand))
    record["payment_status"] = errand.payment_status
    record["distance_km"] = errand.distance_km or None
    record["cancellation"] = errand.cancellation
    record["batch"] = None
    if errand.batch_id:
        stops = Errand.objects.filter(batch_id=errand.batch_id, business=errand.business).order_by("batch_index")
        record["batch"] = {
            "id": str(errand.batch_id),
            "index": errand.batch_index,
            "size": errand.batch_size,
            "total": money_text(errand.charge_total_cents),
            "paid_total": money_text(sum(s.price_cents for s in stops if s.payment_status)),
            "stops": [
                {
                    "errand_id": str(s.errand_id),
                    "index": s.batch_index,
                    "label": s.dropoff.get("label"),
                    "receiver_name": s.dropoff.get("contact", {}).get("name"),
                    "status": s.status,
                    "price": money_text(s.price_cents),
                    "payment_status": s.payment_status,
                }
                for s in stops
            ],
        }
    return record


def public(errand):
    """The safe subset for the customer's tracking page (section 7d).

    Never add delivery_code, prices, contact phone numbers or account data here.
    """
    driver = None
    if errand.driver:
        driver = {key: errand.driver.get(key) for key in ["name", "image", "vehicle_model", "vehicle_type", "plate_number"]}
    location = errand.driver_location or {}
    return {
        "errand_id": str(errand.errand_id),
        "status": errand.status,
        "pickup": place(errand.pickup, with_contact=False),
        "dropoff": place(errand.dropoff, with_contact=False),
        "driver": driver,
        "driver_lat": str(location["lat"]) if location.get("lat") is not None else None,
        "driver_lng": str(location["lng"]) if location.get("lng") is not None else None,
        "timeline": errand.timeline,
        "created_at": iso(errand.created_at),
        # Our additions (not in Aerrand's document), for drawing the map on the tracking page:
        "route_line": errand.route_line or [],  # the road to this stop, [[lat, lng], ...]
        "scheduled_at": iso(errand.scheduled_at),
        "delivered_at": iso(errand.completed_at),
    }
