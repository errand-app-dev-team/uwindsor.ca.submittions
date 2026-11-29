"""Admin > Pricing: see and change the prices without a deploy (Pricing Engine Spec v2.0, section 10).

    GET   /v1/admin/pricing/                         every setting, plus the spec's worked example
    PATCH /v1/admin/pricing/   {"values": {"per_km_rate": 1.40}}   change some settings
    PATCH /v1/admin/pricing/   {"reset": true}                     back to the launch values

New prices apply to new quotes only. A quote that was already given keeps its price.
"""

from decimal import Decimal, InvalidOperation

from rest_framework import exceptions
from rest_framework.response import Response

from accounts.admin_api import AdminView

from . import pricing
from .models import PricingSettings
from .shapes import iso

GROUPS = [
    ("Route price", ["trip_base", "drop_base", "free_km", "per_km_rate"]),
    ("Parcels", ["size_addon_small", "size_addon_medium", "size_addon_large", "size_addon_xl", "included_parcels", "handling_fee"]),
    ("Aerrander payout", ["aerrander_split_rate", "payout_per_stop", "payout_per_km"]),
    ("Tax and limits", ["hst_rate", "stop_cap", "bulky_vehicle_threshold"]),
]
GROUP_OF = {key: name for name, keys in GROUPS for key in keys}


def worked_example(s):
    """The spec's example (section 4.6) with today's settings: 4 stops, 16 km, one Medium parcel per stop."""
    p = pricing.price_route([{"medium": 1}] * 4, 16, s)
    payout = pricing.aerrander_payout(p["route_price"], 4, 16, s)
    return {
        "description": "4 stops, 16 km route, one Medium parcel per stop",
        "lines": [
            {"label": "Drop bases", "amount": float(p["drop_base_total"])},
            {"label": "Distance", "amount": float(p["distance_charge"])},
            {"label": "Size add-ons", "amount": float(p["size_addon_total"])},
            {"label": "Parcel handling", "amount": float(p["handling_total"])},
        ],
        "routePrice": float(p["route_price"]),
        "hst": float(p["tax_total"]),
        "chargeTotal": float(p["charge_total"]),
        "aerranderPayout": float(payout),
    }


def pricing_json():
    saved = PricingSettings.objects.filter(name="current").first()
    s = pricing.settings_values()
    rows = []
    for key, label, kind, default, (low, high), help_text in pricing.SETTINGS:
        value = s[key]
        rows.append(
            {
                "key": key,
                "label": label,
                "group": GROUP_OF[key],
                "kind": kind,
                "value": value if kind == "count" else float(value),
                "default": int(default) if kind == "count" else float(default),
                "changed": key in (saved.values if saved else {}),
                "min": low,
                "max": high,
                "help": help_text,
            }
        )
    return {
        "settings": rows,
        "example": worked_example(s),
        "updatedBy": saved.updated_by if saved and saved.values else None,
        "updatedAt": iso(saved.updated_at) if saved and saved.values else None,
    }


def validation_failed(errors):
    """Admin pages answer {"field": ["problem"]} with a 400, like the rest of the admin console."""
    return exceptions.ValidationError(errors)


def clean_value(key, raw):
    """The new value as a string to save, or raise a 400 that says what's wrong."""
    _, label, kind, _, (low, high), _ = next(s for s in pricing.SETTINGS if s[0] == key)
    try:
        number = Decimal(str(raw))
    except (InvalidOperation, ValueError):
        raise validation_failed({key: [f"{label} must be a number."]})
    if not number.is_finite() or not low <= number <= high:
        raise validation_failed({key: [f"{label} must be between {low} and {high}."]})
    if kind == "count":
        if number != number.to_integral_value():
            raise validation_failed({key: [f"{label} must be a whole number."]})
        return str(int(number))
    if kind == "money":
        return str(pricing.money(number))
    return str(number.normalize())


class AdminPricingView(AdminView):
    def get(self, request):
        return Response(pricing_json())

    def patch(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        saved, _ = PricingSettings.objects.get_or_create(name="current")
        if body.get("reset") is True:
            saved.values = {}
        else:
            changes = body.get("values")
            if not isinstance(changes, dict) or not changes:
                raise validation_failed({"values": ["Send the settings to change, e.g. {\"per_km_rate\": 1.40}."]})
            unknown = [key for key in changes if key not in pricing.DEFAULTS]
            if unknown:
                raise validation_failed({"values": [f"Unknown setting: {', '.join(unknown)}."]})
            values = dict(saved.values or {})
            for key, raw in changes.items():
                value = clean_value(key, raw)
                # Back at the launch value? Then it's no longer a change.
                if Decimal(value) == Decimal(pricing.DEFAULTS[key]):
                    values.pop(key, None)
                else:
                    values[key] = value
            saved.values = values
        saved.updated_by = request.user.full_name or request.user.username
        saved.save()
        return Response(pricing_json())
