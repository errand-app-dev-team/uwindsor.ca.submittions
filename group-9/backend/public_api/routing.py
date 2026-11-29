"""Driving distance for quotes. To use another map service later, change road_km() only.

We ask OSRM (router.project-osrm.org, free, based on OpenStreetMap). If it's off
(settings.ROAD_DISTANCE_ENABLED), slow, or down, we fall back to the straight-line distance
and log a warning, so quotes always work.
"""

import logging
import math

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

OSRM_TIMEOUT_SECONDS = 5


def straight_line_km(lat1, lng1, lat2, lng2):
    """Distance between two points on Earth, in km, as the crow flies (haversine)."""
    lat1, lng1, lat2, lng2 = map(math.radians, [float(lat1), float(lng1), float(lat2), float(lng2)])
    a = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


def road_km(points):
    """Driving distance in km through the points in order: [{"lat": .., "lng": ..}, ...]."""
    if settings.ROAD_DISTANCE_ENABLED:
        try:
            # OSRM wants "lng,lat;lng,lat;..." and answers with the distance in metres.
            coordinates = ";".join(f"{float(p['lng'])},{float(p['lat'])}" for p in points)
            url = f"{settings.OSRM_URL}/route/v1/driving/{coordinates}?overview=false"
            data = requests.get(url, timeout=OSRM_TIMEOUT_SECONDS).json()
            if data.get("code") == "Ok":
                return data["routes"][0]["distance"] / 1000
            logger.warning("OSRM couldn't route these points (%s). Using straight-line distance.", data.get("code"))
        except (requests.RequestException, ValueError, KeyError, IndexError) as exc:
            logger.warning("OSRM is unavailable (%s). Using straight-line distance.", type(exc).__name__)
    return sum(straight_line_km(a["lat"], a["lng"], b["lat"], b["lng"]) for a, b in zip(points, points[1:]))


def straight_path(a, b, points=12):
    """A straight line from a to b as a list of [lat, lng], with points along the way."""
    lat1, lng1, lat2, lng2 = float(a["lat"]), float(a["lng"]), float(b["lat"]), float(b["lng"])
    return [[round(lat1 + (lat2 - lat1) * i / points, 6), round(lng1 + (lng2 - lng1) * i / points, 6)] for i in range(points + 1)]


def road_path(a, b):
    """The driving route from a to b as a list of [lat, lng], for drawing on a map and moving the driver.

    Straight line if OSRM is off or down.
    """
    if settings.ROAD_DISTANCE_ENABLED:
        try:
            coordinates = f"{float(a['lng'])},{float(a['lat'])};{float(b['lng'])},{float(b['lat'])}"
            url = f"{settings.OSRM_URL}/route/v1/driving/{coordinates}?overview=simplified&geometries=geojson"
            data = requests.get(url, timeout=OSRM_TIMEOUT_SECONDS).json()
            if data.get("code") == "Ok":
                # GeoJSON is [lng, lat]; maps (Leaflet) want [lat, lng].
                return [[round(lat, 6), round(lng, 6)] for lng, lat in data["routes"][0]["geometry"]["coordinates"]]
        except (requests.RequestException, ValueError, KeyError, IndexError) as exc:
            logger.warning("OSRM route unavailable (%s). Using a straight line.", type(exc).__name__)
    return straight_path(a, b)


def point_along(path, fraction):
    """The point `fraction` (0 to 1) of the way along a path, by distance. Returns (lat, lng, heading in degrees)."""
    if len(path) == 1:
        return path[0][0], path[0][1], 0.0
    legs = [straight_line_km(p[0], p[1], q[0], q[1]) for p, q in zip(path, path[1:])]
    target = sum(legs) * max(0.0, min(1.0, fraction))
    for (p, q), length in zip(zip(path, path[1:]), legs):
        if target <= length or length == 0 and target == 0:
            t = target / length if length else 0
            return p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, heading(p, q)
        target -= length
    p, q = path[-2], path[-1]
    return q[0], q[1], heading(p, q)


def heading(p, q):
    """Compass direction from p to q, 0 = north, 90 = east."""
    lat1, lat2 = math.radians(p[0]), math.radians(q[0])
    d_lng = math.radians(q[1] - p[1])
    x = math.sin(d_lng) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(d_lng)
    return round((math.degrees(math.atan2(x, y)) + 360) % 360, 1)
