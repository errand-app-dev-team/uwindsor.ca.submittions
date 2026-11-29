"""GET /v1/service-areas and POST /v1/quotes (Aerrand API document, sections 1 and 11)."""

import secrets
from datetime import timedelta
from decimal import Decimal

from django.utils import timezone
from rest_framework.response import Response

from . import pricing, vehicles
from .base import PublicView, get_body
from .errors import validation_failed
from .models import Quote
from .service_areas import SERVICE_AREAS, SERVICE_AREAS_UPDATED_AT, check_service_area
from .shapes import iso
from .validation import add, choice, coordinates, date_time, number, parcel_counts, parcel_size

QUOTE_MINUTES = 15
# A quote can be used to book a delivery for 15 minutes. After that it expires.

ID_LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
# Characters used in quote IDs. I, L, O and U are left out so they can't be mixed up with 1 and 0.
    # Makes a random ID like "qt_7KQ2M9XB4D1HTR0P". secrets makes it impossible to guess.



def new_quote_id():
    return "qt_" + "".join(secrets.choice(ID_LETTERS) for _ in range(16))

        # Sends back the list of areas where Aerrand delivers.

class ServiceAreasView(PublicView):
    endpoint = "GET /v1/service-areas"

    def get(self, request):
        return Response({"serviceAreas": SERVICE_AREAS, "updatedAt": SERVICE_AREAS_UPDATED_AT})

        # Two kinds of quote: "stops" means a route with one or more drop-offs,
        # "dropoff" means a single parcel going to one place.

class QuotesView(PublicView):
    endpoint = "POST /v1/quotes"

    def post(self, request):
        body = get_body(request)
        if "stops" in body:
            return self.route_quote(request, body)
        if "dropoff" in body:
            return self.parcel_quote(request, body)
        raise validation_failed({"stops": ["Send stops (a route quote) or dropoff (a parcel quote)."]})

    def point(self, errors, field, value):
        """A {lat, lng} point. Quotes accept numbers or numeric strings."""
        if not isinstance(value, dict):
            add(errors, field, "Send an object with lat and lng.")
            return None
                # Stops must be a list with at least 1 stop and no more than the maximum allowed.

        lat, lng = coordinates(errors, field, value, strings_only=False)
        return None if lat is None else {"lat": lat, "lng": lng}

    def route_quote(self, request, body):
        errors = {}
        pickup = self.point(errors, "pickup", body.get("pickup"))
        stops = []
        raw_stops = body.get("stops")
                # Collect every mistake first, then send them all back together so the developer can fix them in one go.
        # Aerrand always works out the price itself. The business can never send its own price.

        cap = pricing.stop_cap()  # 5 at launch; an admin can lower it (Admin > Pricing)
        if not isinstance(raw_stops, list) or not 1 <= len(raw_stops) <= cap:
            add(errors, "stops", f"Send 1 to {cap} stops.")
            raw_stops = []
        for i, raw in enumerate(raw_stops):
            stop = self.point(errors, f"stops[{i}]", raw)
            counts = parcel_counts(errors, f"stops[{i}].parcels", raw.get("parcels") if isinstance(raw, dict) else None, True)
            if stop:
                stop["parcels"] = counts
                stops.append(stop)
        vehicle = choice(errors, "vehicle_type", body.get("vehicle_type"), vehicles.VEHICLE_TYPES)
        if errors:
            raise validation_failed(errors)

        # Addresses outside the service area are refused, never priced (pricing spec section 1).
        check_service_area({"pickup": pickup, "stops": stops})
        result = pricing.route_quote(pickup, stops)
        # A vehicle is optional. If one is sent, it must be able to take the load. (It doesn't change the price.)
        units, needs_cargo = Decimal(str(result["totalCargoUnits"])), result["requiresCargoVehicle"]
        if vehicle and not vehicles.fits(vehicle, units, needs_cargo):
            raise validation_failed({"vehicle_type": [vehicles.why_not(vehicle, units, needs_cargo)]})
        return self.save(
            request,
            kind="route",
            locations={"pickup": pickup, "stops": [{"lat": s["lat"], "lng": s["lng"]} for s in stops]},
            result=result,
            route_price=result["routePrice"],
            hst=result["hst"],
            over_van_capacity=result["overVanCapacity"],
        )
        # If no delivery time is sent, the price is worked out for right now.

    def parcel_quote(self, request, body):
        errors = {}
        pickup = self.point(errors, "pickup", body.get("pickup"))
        dropoff = self.point(errors, "dropoff", body.get("dropoff"))
        size = parcel_size(errors, "size", body.get("size"))
        priority = body.get("priority", False)
        if not isinstance(priority, bool):
            add(errors, "priority", "Must be true or false.")
        declared_value = body.get("declared_value")
        if declared_value is not None:
            declared_value = number(declared_value)
            if declared_value is None or declared_value < 0:
                add(errors, "declared_value", "Must be a number, 0 or more.")
        when = date_time(errors, "scheduled_at", body.get("scheduled_at")) or timezone.now()
        if errors:
            raise validation_failed(errors)
        # Save the quote so the booking step can check it later.
        # Money is stored in cents (whole numbers) to avoid rounding mistakes.

        check_service_area({"pickup": pickup, "stops": [dropoff]})  # never price outside the service area
        result = pricing.parcel_quote(pickup, dropoff, size, priority, declared_value, when)
       
        # A booking pays the fees plus tax. The held item value (escrow) isn't part of the delivery price.
                    # The quote belongs to this business only, so no other business can use it.

        return self.save(
            request,
            kind="parcel",
            locations={"pickup": pickup, "stops": [dropoff]},
            result=result,
            route_price=result["deliveryFee"] + result["guardFee"],
            hst=result["hst"],
            over_van_capacity=False,
        )

    def save(self, request, kind, locations, result, route_price, hst, over_van_capacity):
        expires_at = timezone.now() + timedelta(minutes=QUOTE_MINUTES)
        response = {"quote_id": new_quote_id(), "expires_at": iso(expires_at), **result}
        route_price_cents = pricing.cents(route_price)
        hst_cents = pricing.cents(hst)
        Quote.objects.create(
            quote_id=response["quote_id"],
            business=request.business,
            environment=request.environment,
            kind=kind,
            locations=locations,
            response=response,
            route_price_cents=route_price_cents,
            hst_cents=hst_cents,
            charge_total_cents=route_price_cents + hst_cents,
            over_van_capacity=over_van_capacity,
            expires_at=expires_at,
        )
        return Response(response)
