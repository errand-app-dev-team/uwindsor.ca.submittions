"""Input checks for the public API.

Each check adds messages to an `errors` dict like {"pickup.lat": ["..."]}. When a view has
checked everything, it raises validation_failed(errors) if the dict isn't empty.
"""

from decimal import Decimal, InvalidOperation

from django.utils.dateparse import parse_datetime

from .pricing import PARCEL_SIZES, size_from_weight
from .vehicles import VEHICLE_TYPES

DROPOFF_PREFERENCES = ["leave_at_door", "meet_at_door", "meet_at_curb"]
PICKUP_PREFERENCES = ["pickup"]
PAYMENT_METHODS = ["wallet", "invoice", "checkout_link"]  # "wallet" is ours (prepaid balance); confirm with Aerrand
TAGS = ["Marketplace", "Food", "Electronics", "Documents", "Clothing", "Groceries", "Furniture", "Gifts", "Medical", "Fragile"]


def add(errors, field, message):
    errors.setdefault(field, []).append(message)


def text(errors, field, value, required=False, max_length=255):
    """A string field. Returns the trimmed text, or '' when it's missing."""
    if value is None or value == "":
        if required:
            add(errors, field, "This field is required.")
        return ""
    if not isinstance(value, str):
        add(errors, field, "Must be text.")
        return ""
    if len(value) > max_length:
        add(errors, field, f"Use at most {max_length} characters.")
    return value.strip()


def choice(errors, field, value, options, required=False):
    if value is None or value == "":
        if required:
            add(errors, field, f"This field is required. Use one of: {', '.join(options)}.")
        return ""
    if value not in options:
        add(errors, field, f"Use one of: {', '.join(options)}.")
        return ""
    return value


def number(value):
    """A number from an int, float or numeric string, or None if it isn't one."""
    if isinstance(value, bool):
        return None
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    return result if result.is_finite() else None


def coordinates(errors, prefix, place, strings_only):
    """lat/lng of a place. Bookings must send them as strings; quotes may send numbers."""
    lat_raw, lng_raw = place.get("lat"), place.get("lng")
    for field, raw in (("lat", lat_raw), ("lng", lng_raw)):
        if raw is None or raw == "":
            add(errors, f"{prefix}.{field}", "This field is required.")
        elif strings_only and not isinstance(raw, str):
            add(errors, f"{prefix}.{field}", 'Send it as a string, for example "42.3201".')
    if f"{prefix}.lat" in errors or f"{prefix}.lng" in errors:
        return None, None

    lat, lng = number(lat_raw), number(lng_raw)
    if lat is None or not -90 <= lat <= 90:
        add(errors, f"{prefix}.lat", "Must be a latitude between -90 and 90.")
    if lng is None or not -180 <= lng <= 180:
        add(errors, f"{prefix}.lng", "Must be a longitude between -180 and 180.")
    if lat is not None and lng is not None and lat == 0 and lng == 0:
        add(errors, f"{prefix}.lat", "0, 0 isn't a real address. Send geocoded coordinates.")
    if f"{prefix}.lat" in errors or f"{prefix}.lng" in errors:
        return None, None
    return float(lat), float(lng)


def contact(errors, prefix, value, kind):
    """A pickup or drop-off contact. kind is "pickup" or "dropoff"."""
    if not isinstance(value, dict):
        add(errors, prefix, "This field is required.")
        return {}
    result = {
        "name": text(errors, f"{prefix}.name", value.get("name"), required=True),
        "phone_number": text(errors, f"{prefix}.phone_number", value.get("phone_number"), required=True),
        "instructions": text(errors, f"{prefix}.instructions", value.get("instructions")),
    }
    options = PICKUP_PREFERENCES if kind == "pickup" else DROPOFF_PREFERENCES
    result["preference"] = choice(errors, f"{prefix}.preference", value.get("preference"), options, required=True)
    if kind == "pickup":
        result["email"] = text(errors, f"{prefix}.email", value.get("email"))
    return result


def location(errors, prefix, value, kind):
    """A pickup or drop-off address: label, lat, lng (strings) and contact."""
    if not isinstance(value, dict):
        add(errors, prefix, "This field is required.")
        return None
    lat, lng = coordinates(errors, prefix, value, strings_only=True)
    return {
        "label": text(errors, f"{prefix}.label", value.get("label"), required=True),
        "lat": value.get("lat") if lat is not None else "",
        "lng": value.get("lng") if lng is not None else "",
        "contact": contact(errors, f"{prefix}.contact", value.get("contact"), kind),
    }


def parcel_counts(errors, field, value, required):
    """{"small": 2, "medium": 1, ...} with whole, non-negative numbers."""
    if value is None:
        if required:
            add(errors, field, "This field is required.")
        return {}
    if not isinstance(value, dict):
        add(errors, field, 'Use an object like {"small": 2, "medium": 1}.')
        return {}
    counts = {}
    for size, count in value.items():
        if size not in PARCEL_SIZES:
            add(errors, field, f"Unknown size '{size}'. Use: {', '.join(PARCEL_SIZES)}.")
        elif not isinstance(count, int) or isinstance(count, bool) or count < 0:
            add(errors, f"{field}.{size}", "Must be a whole number, 0 or more.")
        elif count > 0:
            counts[size] = count
    if required and not counts and field not in errors:
        add(errors, field, "Each stop needs at least one parcel.")
    return counts


def parcel_size(errors, field, value):
    """A size tier, or a weight in pounds turned into a tier."""
    if isinstance(value, str) and value in PARCEL_SIZES:
        return value
    weight = number(value)
    if weight is not None and not isinstance(value, str) and weight > 0:
        return size_from_weight(weight)
    add(errors, field, f"Use one of: {', '.join(PARCEL_SIZES)}, or a weight in pounds.")
    return ""


def date_time(errors, field, value):
    """An ISO 8601 date and time with a time zone, e.g. 2026-09-23T15:00:00Z. None when missing."""
    if value is None or value == "":
        return None
    parsed = parse_datetime(value) if isinstance(value, str) else None
    if parsed is None or parsed.tzinfo is None:
        add(errors, field, "Use ISO 8601 with a time zone, for example 2026-09-23T15:00:00Z.")
        return None
    return parsed


def metadata(errors, value):
    """Passed through untouched, but must be string keys and string values."""
    if value is None:
        return {}
    if not isinstance(value, dict) or not all(isinstance(v, str) for v in value.values()):
        add(errors, "metadata", "Use an object with text values only.")
        return {}
    return value


def string_list(errors, field, value, max_length=255):
    """A non-empty list of strings, with duplicates removed (order kept)."""
    if not isinstance(value, list) or not value:
        add(errors, field, "Send a list with at least one item.")
        return []
    items = []
    for item in value:
        if not isinstance(item, str) or not item.strip():
            add(errors, field, "Every item must be non-empty text.")
            return []
        if len(item) > max_length:
            add(errors, field, f"Each item can be at most {max_length} characters.")
            return []
        if item.strip() not in items:
            items.append(item.strip())
    return items
