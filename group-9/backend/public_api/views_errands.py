"""Create and change errands (Aerrand API document, sections 2-6 and 8)."""

import secrets
import uuid
from decimal import Decimal

from django.utils import timezone
from rest_framework.response import Response

from . import lifecycle, pricing, wallet
from .base import PublicView, get_body, get_own_errand, save_response, saved_response
from .errors import ApiError, validation_failed
from .events import emit_event
from .notifications import notify
from .models import Errand, Quote
from .pricing import haversine_km
from .service_areas import check_service_area
from .shapes import full_errand, iso, route, single_errand
from .vehicles import CARGO_UNITS, fits, recommended_vehicle, too_big_for_every_vehicle, why_not
from .validation import (
    DROPOFF_PREFERENCES,
    PAYMENT_METHODS,
    PICKUP_PREFERENCES,
    TAGS,
    VEHICLE_TYPES,
    add,
    choice,
    date_time,
    location,
    metadata,
    number,
    parcel_counts,
    parcel_size,
    string_list,
    text,
)

CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I, so codes are easy to read out
QUOTE_MATCH_KM = 0.1  # an address may be this far from the quoted point
EDIT_WINDOW_KM = 1.0  # once the Aerrander is this close, only instructions can change
CANNOT_CANCEL = ["arrived_dropoff", "delivered", "cancelled"]
FINISHED = ["delivered", "cancelled"]


def new_delivery_code():
    return "".join(secrets.choice(CODE_LETTERS) for _ in range(6))


def with_id(place):
    """Give a pickup/drop-off its own id (returned by the instruction update endpoints)."""
    return {"id": str(uuid.uuid4()), **place}


def split_price(total_cents, stop_count):
    """Equal shares; the last stop takes the leftover cents so the shares add up exactly."""
    share = total_cents // stop_count
    shares = [share] * stop_count
    shares[-1] += total_cents - share * stop_count
    return shares


# ---------------------------------------------------------------------------
# POST /v1/errands
# ---------------------------------------------------------------------------


def check_create_body(body):
    """Validate the whole create request. Returns cleaned data or raises 400 validation_failed."""
    errors = {}
    data = {
        "quote_id": text(errors, "quote_id", body.get("quote_id"), required=True),
        "reference": text(errors, "reference", body.get("reference")),
        "vehicle_type": choice(errors, "vehicle_type", body.get("vehicle_type"), VEHICLE_TYPES),
        "scheduled_at": date_time(errors, "scheduled_at", body.get("scheduled_at")),
        "delivery_note": text(errors, "delivery_note", body.get("delivery_note"), max_length=1000),
        "metadata": metadata(errors, body.get("metadata")),
        "pickup": location(errors, "pickup", body.get("pickup"), "pickup"),
        "parcel": None,
        "stops": [],
    }

    payment = body.get("payment") or {}
    if not isinstance(payment, dict):
        add(errors, "payment", "Use an object like {\"method\": \"invoice\"}.")
        payment = {}
    # No method = pay from the prepaid wallet.
    data["payment_method"] = choice(errors, "payment.method", payment.get("method"), PAYMENT_METHODS) or "wallet"
    data["payment_email"] = text(errors, "payment.email", payment.get("email"))

    has_single, has_many = body.get("dropoff") is not None, body.get("dropoffs") is not None
    if has_single == has_many:
        add(errors, "dropoff", "Send either dropoff (one stop) or dropoffs (a route of 1-5 stops).")
    elif has_single:
        stop = location(errors, "dropoff", body.get("dropoff"), "dropoff")
        data["parcel"] = check_parcel(errors, body.get("parcel"))
        if stop:
            stop["reference"] = data["reference"]
            stop["parcels"] = None
            data["stops"] = [stop]
    else:
        raw_stops = body.get("dropoffs")
        cap = pricing.stop_cap()  # 5 at launch; an admin can lower it (Admin > Pricing)
        if not isinstance(raw_stops, list) or not 1 <= len(raw_stops) <= cap:
            add(errors, "dropoffs", f"Send 1 to {cap} stops.")
            raw_stops = []
        for i, raw in enumerate(raw_stops):
            stop = location(errors, f"dropoffs[{i}]", raw, "dropoff")
            if stop:
                stop["reference"] = text(errors, f"dropoffs[{i}].reference", raw.get("reference"))
                stop["parcels"] = parcel_counts(errors, f"dropoffs[{i}].parcels", raw.get("parcels"), False)
                data["stops"].append(stop)

    if errors:
        raise validation_failed(errors)
    return data


def check_parcel(errors, value):
    """The optional `parcel` object of a single drop-off."""
    if value is None:
        return None
    if not isinstance(value, dict):
        add(errors, "parcel", "Use an object with size, quantity, description.")
        return None
    parcel = {
        "size": parcel_size(errors, "parcel.size", value.get("size")),
        "quantity": value.get("quantity"),
        "description": text(errors, "parcel.description", value.get("description")),
        "declared_value": value.get("declared_value"),
    }
    quantity = parcel["quantity"]
    if quantity is not None and (not isinstance(quantity, int) or isinstance(quantity, bool) or quantity < 1):
        add(errors, "parcel.quantity", "Must be a whole number, 1 or more.")
    declared = parcel["declared_value"]
    if declared is not None and (number(declared) is None or number(declared) < 0):
        add(errors, "parcel.declared_value", "Must be a number, 0 or more.")
    return parcel


def needs_curbside(stop, parcel):
    """xl parcels are always handed over at the curb."""
    if parcel and parcel.get("size") == "xl":
        return True
    return bool(stop.get("parcels") and stop["parcels"].get("xl"))


def load_quote(request, quote_id):
    """The quote, checked: it's ours, same test/live mode, not expired, not used."""
    quote = Quote.objects.filter(quote_id=quote_id, business=request.business, environment=request.environment).first()
    if quote is None:
        raise validation_failed({"quote_id": ["No quote with this id was found for your API key. Get a new quote."]})
    if quote.used_at is not None:
        raise validation_failed({"quote_id": ["This quote was already used for a booking. Get a new quote."]})
    if quote.expires_at <= timezone.now():
        raise ApiError(409, "quote_expired", "This quote has expired. Request a new quote.")
    return quote


def check_matches_quote(quote, data):
    """The addresses must be the ones that were priced."""
    quoted_stops = quote.locations["stops"]
    if len(quoted_stops) != len(data["stops"]):
        raise validation_failed({"quote_id": [f"The quote is for {len(quoted_stops)} stop(s), but you sent {len(data['stops'])}."]})
    pairs = [("pickup", quote.locations["pickup"], data["pickup"])]
    pairs += [(f"stop {i + 1}", q, s) for i, (q, s) in enumerate(zip(quoted_stops, data["stops"]))]
    for name, quoted, sent in pairs:
        if haversine_km(quoted["lat"], quoted["lng"], sent["lat"], sent["lng"]) > QUOTE_MATCH_KM:
            raise validation_failed({"quote_id": [f"The {name} address doesn't match the quote. Get a new quote."]})


def booked_load(quote, data):
    """(cargo units, needs a cargo vehicle) for the booked parcels, worked out from the quote (see vehicles.py)."""
    if quote.kind == "route":
        return Decimal(str(quote.response["totalCargoUnits"])), bool(quote.response.get("requiresCargoVehicle"))
    # A parcel quote prices one parcel size; the booking may say how many there are.
    quantity = (data["parcel"] or {}).get("quantity") or 1
    size = quote.response["size_category"]
    bulky = quantity if size in pricing.BULKY_SIZES else 0
    return CARGO_UNITS[size] * quantity, bulky >= pricing.settings_values()["bulky_vehicle_threshold"]


def choose_vehicle(requested, units, needs_cargo):
    """The vehicle the business asked for, if it can take the load. With none asked for, the recommended one."""
    if not requested:
        return recommended_vehicle(units, needs_cargo)
    if not fits(requested, units, needs_cargo):
        raise validation_failed({"vehicle_type": [why_not(requested, units, needs_cargo)]})
    return requested


def payout_cents(quote):
    """The Aerrander's pay for this route (pricing spec section 6), from the quote's numbers."""
    r = quote.response
    if quote.kind == "route":
        price, stops, km = r["routePrice"], r["stopCount"], r["routeKm"]
    else:
        price, stops, km = r["deliveryFee"], 1, r["distanceKm"]  # Aerrand Guard isn't delivery work
    return pricing.cents(pricing.aerrander_payout(price, stops, km, pricing.settings_values()))


def booking_timeline(paid_now):
    """The first timeline rows of a new errand."""
    at = iso(timezone.now())
    timeline = [{"at": at, "state": "CREATED", "status": "pending_payment"}]
    if paid_now:
        timeline.append({"at": at, "state": "PAYMENT_CONFIRMED", "status": "pending"})
    return timeline


class CreateErrandView(PublicView):
    endpoint = "POST /v1/errands"

    def post(self, request):
        path = "POST /v1/errands"
        replay = saved_response(request, path)
        if replay:
            return replay

        data = check_create_body(get_body(request))
        quote = load_quote(request, data["quote_id"])
        if len(data["stops"]) > 1 and quote.kind != "route":
            raise validation_failed({"quote_id": ["A route with several drop-offs needs a route quote (stops)."]})
        check_matches_quote(quote, data)
        units, needs_cargo = booked_load(quote, data)
        if too_big_for_every_vehicle(units):
            raise ApiError(400, "route_over_capacity", "This load is more than our biggest vehicle can carry. Split it into two bookings.")
        data["vehicle_type"] = choose_vehicle(data["vehicle_type"], units, needs_cargo)
        check_service_area(data)

        paying_by_wallet = data["payment_method"] == "wallet"
        if paying_by_wallet and wallet.balance_cents(request.business, request.environment) < quote.charge_total_cents:
            raise wallet.insufficient_funds(wallet.get_wallet(request.business, request.environment), quote.charge_total_cents)

        # Mark the quote used. The filter makes sure two requests can't both use it.
        if not Quote.objects.filter(pk=quote.pk, used_at__isnull=True).update(used_at=timezone.now()):
            raise validation_failed({"quote_id": ["This quote was already used for a booking. Get a new quote."]})

        charged = None
        if paying_by_wallet:
            try:
                charged = wallet.charge(request.business, request.environment, quote.charge_total_cents, data["reference"])
            except ApiError:
                # Another booking spent the money a moment ago. Give the quote back so it can be used after a top-up.
                Quote.objects.filter(pk=quote.pk).update(used_at=None)
                raise
        try:
            errands = self.create_errands(request, data, quote, charged)
        except Exception:
            if charged:
                wallet.charge_failed_after_all(charged)
            raise
        if charged:
            charged.errand_ids = [str(e.errand_id) for e in errands]
            charged.save()

        notify(errands[0], "booked", stop_count=len(errands))
        if errands[0].payment_status:
            lifecycle.broadcast(errands)  # paid: look for a driver

        body = single_errand(request, errands[0]) if len(errands) == 1 else route(request, errands)
        response = Response(body, status=201)
        save_response(request, path, response)
        return response

    def create_errands(self, request, data, quote, charged=None):
        test_mode = request.environment == "test"
        # Wallet: already paid (charged above). Invoice with a test key: treated as paid, so tests don't
        # wait for an admin. Checkout link: paid later on the test payment page.
        paid_now = charged is not None or (test_mode and data["payment_method"] == "invoice")
        payment_reference = charged.transaction_id if charged else ("test" if paid_now else "")
        checkout_token = secrets.token_urlsafe(24) if data["payment_method"] == "checkout_link" else ""
        stop_count = len(data["stops"])
        batch_id = uuid.uuid4() if stop_count > 1 else None
        prices = split_price(quote.charge_total_cents, stop_count)
        payout = payout_cents(quote)
        pickup = with_id(data["pickup"])
        distance = quote.response.get("routeKm", quote.response.get("distanceKm"))

        errands = []
        for index, stop in enumerate(data["stops"]):
            dropoff = {key: stop[key] for key in ["label", "lat", "lng", "contact"]}
            if needs_curbside(stop, data["parcel"]):
                dropoff["contact"] = {**dropoff["contact"], "preference": "meet_at_curb"}
            errands.append(
                Errand.objects.create(
                    business=request.business,
                    test_mode=test_mode,
                    quote_id=quote.quote_id,
                    api_key_prefix=request.api_key.prefix,
                    reference=stop["reference"] or data["reference"],
                    status="pending" if paid_now else "pending_payment",
                    payment_status=paid_now,
                    payment_reference=payment_reference,
                    checkout_token=checkout_token,
                    timeline=booking_timeline(paid_now),
                    delivery_code=new_delivery_code(),
                    batch_id=batch_id,
                    batch_index=index if batch_id else None,
                    batch_size=stop_count if batch_id else None,
                    pickup=pickup,
                    dropoff=with_id(dropoff),
                    vehicle_type=data["vehicle_type"],
                    scheduled_at=data["scheduled_at"],
                    parcel=data["parcel"],
                    parcels=stop["parcels"],
                    delivery_note=data["delivery_note"],
                    metadata=data["metadata"],
                    distance_km=str(distance) if distance is not None else "",
                    route_price_cents=quote.route_price_cents,
                    hst_cents=quote.hst_cents,
                    charge_total_cents=quote.charge_total_cents,
                    price_cents=prices[index],
                    aerrander_payout_cents=payout,
                    payment_method=data["payment_method"],
                    payment_email=data["payment_email"],
                )
            )
        return errands


# ---------------------------------------------------------------------------
# PUT /v1/errands/{id}/dropoff  and  /pickup
# ---------------------------------------------------------------------------


def check_instruction_update(body, kind):
    """Only the fields that were sent (partial update). kind is "pickup" or "dropoff"."""
    errors = {}
    changes = {}
    for field in ["name", "phone_number", "instructions"] + (["email"] if kind == "pickup" else []):
        if field in body:
            changes[field] = text(errors, field, body[field], required=field in ["name", "phone_number"])
    if "preference" in body:
        options = PICKUP_PREFERENCES if kind == "pickup" else DROPOFF_PREFERENCES
        changes["preference"] = choice(errors, "preference", body["preference"], options, required=True)
    if not changes and not errors:
        add(errors, "body", "Send at least one field to change.")
    if errors:
        raise validation_failed(errors)
    return changes


def check_edit_window(errand, place, changes):
    """Finished errands can't change. Once the Aerrander is within 1 km, only instructions can."""
    if errand.status in FINISHED:
        raise ApiError(409, "edit_window_closed", f"This errand is {errand.status}, so it can't be changed.")
    location = errand.driver_location
    if not location:
        return
    close = haversine_km(location["lat"], location["lng"], place["lat"], place["lng"]) <= EDIT_WINDOW_KM
    locked = [field for field in changes if field != "instructions"]
    if close and locked:
        raise ApiError(
            409,
            "edit_window_closed",
            "The Aerrander is less than 1 km away, so only instructions can change now.",
            {"locked_fields": locked},
        )


def instruction_data(place):
    contact = place.get("contact", {})
    data = {"id": place.get("id")}
    for field in ["name", "phone_number", "email", "instructions", "preference"]:
        if field in contact:
            data[field] = contact[field]
    return data


class UpdateDropoffView(PublicView):
    endpoint = "PUT /v1/errands/{id}/dropoff"

    def put(self, request, errand_id):
        errand = get_own_errand(request, errand_id)
        changes = check_instruction_update(get_body(request), "dropoff")
        check_edit_window(errand, errand.dropoff, changes)

        contact = {**errand.dropoff.get("contact", {}), **changes}
        if needs_curbside({"parcels": errand.parcels}, errand.parcel):
            contact["preference"] = "meet_at_curb"  # xl parcels are always curbside
        errand.dropoff = {**errand.dropoff, "contact": contact}
        errand.save()
        emit_event(errand, "errand.dropoff_updated")
        return Response({"status": True, "message": "Dropoff instruction updated", "data": instruction_data(errand.dropoff)})


class UpdatePickupView(PublicView):
    endpoint = "PUT /v1/errands/{id}/pickup"

    def put(self, request, errand_id):
        errand = get_own_errand(request, errand_id)
        changes = check_instruction_update(get_body(request), "pickup")
        check_edit_window(errand, errand.pickup, changes)

        # Every stop of a route shares one pickup, so update them all.
        stops = [errand]
        if errand.batch_id:
            stops = list(Errand.objects.filter(batch_id=errand.batch_id, business=errand.business))
        for stop in stops:
            stop.pickup = {**stop.pickup, "contact": {**stop.pickup.get("contact", {}), **changes}}
            stop.save()
            if stop.pk == errand.pk:
                errand = stop
        return Response({"status": True, "message": "Pickup instruction updated", "data": instruction_data(errand.pickup)})


# ---------------------------------------------------------------------------
# POST /v1/errands/{id}/cancel
# ---------------------------------------------------------------------------


class CancelErrandView(PublicView):
    endpoint = "POST /v1/errands/{id}/cancel"

    def post(self, request, errand_id):
        path = f"POST /v1/errands/{errand_id}/cancel"
        replay = saved_response(request, path)
        if replay:
            return replay

        errand = get_own_errand(request, errand_id)
        if errand.status in CANNOT_CANCEL:
            raise ApiError(409, "cancel_not_allowed", f"This errand can't be cancelled because it is {errand.status}.")

        body = request.data if isinstance(request.data, dict) else {}
        errors = {}
        reason = text(errors, "reason", body.get("reason"))
        if errors:
            raise validation_failed(errors)

        lifecycle.cancel(errand, reason, cancelled_by="business")

        response = Response(full_errand(request, errand))
        save_response(request, path, response)
        return response


# ---------------------------------------------------------------------------
# Checklists and tags (section 6)
# ---------------------------------------------------------------------------


class GenerateChecklistView(PublicView):
    endpoint = "POST /v1/checklists/generate"

    def post(self, request):
        errors = {}
        text(errors, "description", get_body(request).get("description"), required=True, max_length=1000)
        if errors:
            raise validation_failed(errors)
        # No AI model yet. The document says to answer like this when the model is unavailable.
        return Response({"checklist": [], "suggested_size": None, "suggested_tags": []})


def attach(existing, titles):
    """Add titles that aren't there yet. Returns (all items, the items for the titles sent)."""
    items = list(existing)
    for title in titles:
        if not any(item["title"] == title for item in items):
            items.append({"id": str(uuid.uuid4()), "title": title})
    sent = [item for title in titles for item in items if item["title"] == title]
    return items, sent


class AttachChecklistView(PublicView):
    endpoint = "POST /v1/errands/{id}/checklist"

    def post(self, request, errand_id):
        errand = get_own_errand(request, errand_id)
        errors = {}
        titles = string_list(errors, "checklists", get_body(request).get("checklists"))
        if errors:
            raise validation_failed(errors)
        errand.checklists, sent = attach(errand.checklists, titles)
        errand.save()
        return Response({"status": True, "message": "Checklists added successfully", "data": sent})


class AttachTagsView(PublicView):
    endpoint = "POST /v1/errands/{id}/tags"

    def post(self, request, errand_id):
        errand = get_own_errand(request, errand_id)
        errors = {}
        tags = string_list(errors, "tags", get_body(request).get("tags"))
        for tag in tags:
            if tag not in TAGS:
                add(errors, "tags", f"'{tag}' isn't an allowed tag. Use: {', '.join(TAGS)}.")
        if errors:
            raise validation_failed(errors)
        errand.tags, sent = attach(errand.tags, tags)
        errand.save()
        return Response({"status": True, "message": "Tags added successfully", "data": sent})
