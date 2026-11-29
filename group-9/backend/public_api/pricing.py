"""All quote maths for POST /v1/quotes, following Aerrand's Pricing Engine Specification v2.0.

    Route price (before tax) = drop bases + distance charge + size add-ons + parcel handling
    HST (13%) is added on top. There is no time-based charge.

    Drop bases       $8.00 for the first stop (the trip base), $3.50 for each extra stop
    Distance charge  MAX(0, route_km - 3) x $1.25, on the driving route pickup -> last stop
    Size add-ons     per parcel: Small $0, Medium $2, Large $18, XL $35
    Parcel handling  the first 4 parcels at a stop are included, $0.50 for each one after that

    Aerrander payout = MAX(67% x route price, $3.25 x stops + $0.80 x route_km)   (tips not included)
    A route with 2 or more Large/XL parcels needs a cargo vehicle (see vehicles.py).

Every number lives in SETTINGS. An Aerrand admin can change them in the admin console
(Admin > Pricing) without a deploy; the changes are saved in the `pricing_settings` collection.

Money is worked out with Decimal and rounded to cents. Distance is the driving distance from
OSRM (routing.py), or a straight line if OSRM is down.
"""

from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from . import vehicles
from .routing import road_km
from .routing import straight_line_km as haversine_km  # noqa: F401  (other files import it from here)

# ---------------------------------------------------------------------------
# Settings (spec section 10). kind: "money" (dollars), "rate" (0.67 = 67%), "km" or "count".
# ---------------------------------------------------------------------------
SETTINGS = [
    # key, label, kind, launch value, (lowest, highest) allowed, help text
    ("trip_base", "Trip base (first stop)", "money", "8.00", (0, 100), "Charged once per route."),
    ("drop_base", "Each extra stop", "money", "3.50", (0, 100), "Added for stops 2 to 5."),
    ("free_km", "Free distance", "km", "3", (0, 50), "Taken off the route distance before the per-km rate."),
    ("per_km_rate", "Per km", "money", "1.25", (0, 20), "Charged on the driving route only, not per stop."),
    ("size_addon_small", "Small parcel", "money", "0.00", (0, 200), "Add-on per parcel."),
    ("size_addon_medium", "Medium parcel", "money", "2.00", (0, 200), "Add-on per parcel."),
    ("size_addon_large", "Large parcel (bulky)", "money", "18.00", (0, 200), "Add-on per parcel."),
    ("size_addon_xl", "XL parcel (bulky)", "money", "35.00", (0, 200), "Add-on per parcel."),
    ("included_parcels", "Parcels included per stop", "count", "4", (0, 50), "Counted per stop, not per route."),
    ("handling_fee", "Each extra parcel at a stop", "money", "0.50", (0, 20), "Only for parcels past the included count."),
    ("stop_cap", "Most stops per route", "count", "5", (1, 5), "Bookings with more stops are refused."),
    ("bulky_vehicle_threshold", "Bulky parcels that need a cargo vehicle", "count", "2", (1, 50), "Large and XL parcels counted across the whole route."),
    ("aerrander_split_rate", "Aerrander share", "rate", "0.67", (0, 1), "Share of the price before tax."),
    ("payout_per_stop", "Payout floor per stop", "money", "3.25", (0, 50), "Floor = per stop x stops + per km x route km."),
    ("payout_per_km", "Payout floor per km", "money", "0.80", (0, 20), "The higher of the share and the floor is paid."),
    ("hst_rate", "HST", "rate", "0.13", (0, 1), "Added to the route price."),
]
SETTING_KEYS = [s[0] for s in SETTINGS]
DEFAULTS = {s[0]: s[3] for s in SETTINGS}

PARCEL_SIZES = ["small", "medium", "large", "xl"]
BULKY_SIZES = ["large", "xl"]  # spec section 4.3: the "Bulky" class


def settings_values():
    """The current settings: the launch values, with anything an admin changed on top."""
    from .models import PricingSettings  # imported here: models.py doesn't need this file

    saved = PricingSettings.objects.filter(name="current").first()
    changed = saved.values if saved else {}
    result = {}
    for key, _, kind, default, *_ in SETTINGS:
        value = changed.get(key, default)
        result[key] = int(value) if kind == "count" else Decimal(str(value))
    return result


def stop_cap():
    return settings_values()["stop_cap"]


# ---------------------------------------------------------------------------
# The two things the rest of the API still reads as constants
# ---------------------------------------------------------------------------
MAX_STOPS = 5  # the most stop_cap can ever be (the API document allows 1-5 stops)

# Parcel quotes (one pickup -> one drop-off, Aerrand API document section 11): Aerrand Guard and
# the priority option aren't in the pricing spec, so they stay as they were.
PRIORITY_MULTIPLIER = Decimal("1.25")
AVERAGE_SPEED_KMH = 30
# Aerrand Guard fee by declared value: (up to this value, band name, fee)
GUARD_BANDS = [(Decimal("100"), "low", Decimal("5.00")), (Decimal("500"), "mid", Decimal("12.00"))]
GUARD_HIGH_FEE = Decimal("25.00")
# Weight in pounds -> size tier, when the size is sent as a number
WEIGHT_LIMITS_LBS = [(5, "small"), (15, "medium"), (30, "large")]
LOCAL_TIME = ZoneInfo("America/Toronto")


def money(value):
    """Round to cents."""
    return Decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def cents(value):
    return int(money(value) * 100)


def size_from_weight(pounds):
    for limit, size in WEIGHT_LIMITS_LBS:
        if pounds <= limit:
            return size
    return "xl"


# ---------------------------------------------------------------------------
# The formulas (spec sections 4, 5, 6 and 9). Pure maths: no database, no maps.
# ---------------------------------------------------------------------------


def price_route(stop_parcels, route_km, s):
    """Price a route. stop_parcels = one {"small": 2, "large": 1} per stop; s = settings_values().

    Returns every line of the price, in Decimal dollars.
    """
    route_km = Decimal(str(route_km))
    stop_count = len(stop_parcels)

    drop_base_total = s["trip_base"] + (stop_count - 1) * s["drop_base"]
    distance_charge = max(Decimal("0"), route_km - s["free_km"]) * s["per_km_rate"]
    size_addon_total = Decimal("0")
    handling_total = Decimal("0")
    total_parcels = 0
    bulky_parcels = 0
    for parcels in stop_parcels:
        at_this_stop = sum(parcels.values())
        total_parcels += at_this_stop
        bulky_parcels += sum(parcels.get(size, 0) for size in BULKY_SIZES)
        size_addon_total += sum((s[f"size_addon_{size}"] * count for size, count in parcels.items()), Decimal("0"))
        handling_total += max(0, at_this_stop - s["included_parcels"]) * s["handling_fee"]

    lines = {
        "drop_base_total": money(drop_base_total),
        "distance_charge": money(distance_charge),
        "size_addon_total": money(size_addon_total),
        "handling_total": money(handling_total),
    }
    route_price = sum(lines.values(), Decimal("0"))
    tax_total = money(route_price * s["hst_rate"])
    return {
        **lines,
        "stop_count": stop_count,
        "route_km": route_km,
        "total_parcels": total_parcels,
        "bulky_parcels": bulky_parcels,
        "route_price": route_price,
        "tax_total": tax_total,
        "charge_total": route_price + tax_total,
        "requires_cargo_vehicle": bulky_parcels >= s["bulky_vehicle_threshold"],
    }


def aerrander_payout(route_price, stop_count, route_km, s):
    """What the Aerrander earns for a route, before tips: the 67% share or the floor, whichever is higher."""
    share = Decimal(str(route_price)) * s["aerrander_split_rate"]
    floor = s["payout_per_stop"] * stop_count + s["payout_per_km"] * Decimal(str(route_km))
    return money(max(share, floor))


# ---------------------------------------------------------------------------
# Quotes
# ---------------------------------------------------------------------------


def route_quote(pickup, stops):
    """Price one pickup and 1-5 stops. stops = [{"lat", "lng", "parcels": {"small": 2, ...}}]."""
    s = settings_values()
    # Distance: pickup -> stop 1 -> stop 2 -> ... in the order given.
    km = road_km([pickup] + stops)  # driving distance (OSRM), or straight line if OSRM is down
    p = price_route([stop["parcels"] for stop in stops], round(km, 2), s)

    # How much space the parcels need, and the smallest vehicle they fit in (see vehicles.py).
    units = sum((vehicles.cargo_units(stop["parcels"]) for stop in stops), Decimal("0"))
    needs_cargo = p["requires_cargo_vehicle"]
    recommended = vehicles.recommended_vehicle(units, needs_cargo) or vehicles.OFFERED_VEHICLES[-1]

    return {
        "currency": "CAD",
        "stopCount": p["stop_count"],
        "totalParcels": p["total_parcels"],
        "bulkyParcels": p["bulky_parcels"],
        "routeKm": float(p["route_km"]),
        "dropBaseTotal": float(p["drop_base_total"]),
        "distanceCharge": float(p["distance_charge"]),
        "sizeAddOnTotal": float(p["size_addon_total"]),
        "handlingTotal": float(p["handling_total"]),
        "routePrice": float(p["route_price"]),
        "hstRate": float(s["hst_rate"]),
        "hst": float(p["tax_total"]),
        "chargeTotal": float(p["charge_total"]),
        "amount_cents": cents(p["charge_total"]),
        "recommendedVehicle": recommended,
        "requiresCargoVehicle": needs_cargo,
        "totalCargoUnits": float(units),
        "overVanCapacity": not vehicles.fits("van", units),
        "vehicleOptions": vehicles.vehicle_options(units, needs_cargo),
    }


def guard_fee(declared_value):
    """(band, fee) for Aerrand Guard, or (None, 0) when no value is declared."""
    if not declared_value:
        return None, Decimal("0")
    for limit, band, fee in GUARD_BANDS:
        if declared_value <= limit:
            return band, fee
    return "high", GUARD_HIGH_FEE


def parcel_quote(pickup, dropoff, size, priority, declared_value, when):
    """Price one pickup -> one drop-off (a Single Dispatch: the route formula with one stop and one parcel).

    `when` is accepted for the API shape but no longer changes the price: the spec has no time-based charge.
    """
    s = settings_values()
    km = Decimal(str(round(road_km([pickup, dropoff]), 2)))
    p = price_route([{size: 1}], km, s)
    distance_add_on = p["distance_charge"]
    size_add_on = p["size_addon_total"]

    delivery_fee = p["route_price"]
    if priority:
        delivery_fee = money(delivery_fee * PRIORITY_MULTIPLIER)

    band, guard = guard_fee(declared_value)
    item_value_held = money(declared_value or 0)
    hst = money((delivery_fee + guard) * s["hst_rate"])  # the held item value is escrow, not taxed
    total = delivery_fee + guard + hst + item_value_held

    return {
        "currency": "CAD",
        "size_category": size,
        "distanceKm": float(km),
        "estimatedTimeMinutes": round(float(km) / AVERAGE_SPEED_KMH * 60, 1),
        "deliveryFee": float(delivery_fee),
        "guardFee": float(guard),
        "itemValueHeld": float(item_value_held),
        "hstRate": float(s["hst_rate"]),
        "hst": float(hst),
        "totalDueAtBooking": float(total),
        "amount_cents": cents(total),
        "requiresCargoVehicle": p["requires_cargo_vehicle"],
        "breakdown": {
            "base": float(p["drop_base_total"]),
            "distanceAddOn": float(distance_add_on),
            "sizeAddOn": float(size_add_on),
            # Kept so the response keeps the shape in Aerrand's API document; always 0 now.
            "surchargeLabel": None,
            "rushHourSurcharge": 0.0,
            "nightSurcharge": 0.0,
            "timeAddOn": 0.0,
            "priorityMultiplierApplied": bool(priority),
            "guardActive": band is not None,
            "guardValueBand": band,
        },
    }
