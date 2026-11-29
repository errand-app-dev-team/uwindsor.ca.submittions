"""The cities Aerrand delivers in. Edit this list to add a city.

PLACEHOLDER - confirm the real service areas with Aerrand.
"""

from .errors import ApiError
from .pricing import haversine_km

SERVICE_AREAS = [
    {"slug": "windsor", "name": "Windsor", "province": "ON", "lat": 42.3149, "lng": -83.0364, "radiusKm": 20.0, "active": True},
]

# Change this date whenever you edit SERVICE_AREAS.
SERVICE_AREAS_UPDATED_AT = "2026-10-27T00:00:00Z"


def find_area(lat, lng):
    """The active service area this point is inside, or None."""
    for area in SERVICE_AREAS:
        if area["active"] and haversine_km(lat, lng, area["lat"], area["lng"]) <= area["radiusKm"]:
            return area
    return None


def nearest_area(lat, lng):
    """The closest active area and how far away it is, in km."""
    active = [a for a in SERVICE_AREAS if a["active"]]
    if not active:
        return None, None
    area = min(active, key=lambda a: haversine_km(lat, lng, a["lat"], a["lng"]))
    return area, haversine_km(lat, lng, area["lat"], area["lng"])


def check_service_area(data):
    """Every address must be inside a city Aerrand serves. Otherwise 412 service_area_unavailable."""
    def inside(place):
        area = find_area(place["lat"], place["lng"])
        return {"inside": area is not None, "city": area["slug"] if area else None}

    pickup = inside(data["pickup"])
    dropoffs = [inside(stop) for stop in data["stops"]]
    if pickup["inside"] and all(d["inside"] for d in dropoffs):
        return

    if not pickup["inside"]:
        where, outside = "the pickup", data["pickup"]
    else:
        number_outside = next(i for i, d in enumerate(dropoffs) if not d["inside"])
        where, outside = f"drop-off #{number_outside + 1}", data["stops"][number_outside]
    area, km = nearest_area(outside["lat"], outside["lng"])
    nearest = None
    message = f"Aerrand isn't available at {where} yet."
    if area:
        nearest = {"slug": area["slug"], "name": area["name"], "province": area["province"], "distanceKm": round(km, 1)}
        message += f" The closest city we serve is {area['name']} ({round(km)} km away)."
    raise ApiError(412, "service_area_unavailable", message, {"pickup": pickup, "dropoffs": dropoffs, "nearestCity": nearest})
