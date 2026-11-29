"""Vehicles and how much each one can carry. Edit this file to change the fleet.

Two rules decide which vehicles can take a load:

1. Space. Each parcel size takes a number of "cargo units", and each vehicle carries up to a
   number of units. PLACEHOLDER - confirm the real sizes and capacities with Aerrand.
2. Bulky parcels (Aerrand Pricing Engine Spec v2.0, section 5). A route with 2 or more Large/XL
   parcels in total needs a cargo-capable vehicle. One Aerrander handles bulky items with a dolly;
   there is no two-person crew.
"""

from decimal import Decimal

# Space each parcel size takes.
CARGO_UNITS = {"small": Decimal("0.5"), "medium": Decimal("1.0"), "large": Decimal("2.0"), "xl": Decimal("4.0")}

# Every vehicle type in Aerrand's document, smallest first, with how many cargo units it carries.
VEHICLE_CAPACITY = {
    "scooter": Decimal("2"),
    "motorcycle": Decimal("4"),
    "car": Decimal("8"),
    "van": Decimal("20"),
    "truck": Decimal("40"),
}

# The vehicles that count as "cargo-capable" for bulky routes.
CARGO_VEHICLES = ["van", "truck"]

# The vehicles Aerrand offers right now. Only these are recommended or shown as options,
# but a booking may still ask for any type in VEHICLE_CAPACITY.
OFFERED_VEHICLES = ["scooter", "car", "van", "truck"]

VEHICLE_TYPES = list(VEHICLE_CAPACITY)


def cargo_units(parcels):
    """Total space for parcel counts like {"small": 2, "medium": 1}."""
    return sum((CARGO_UNITS[size] * count for size, count in parcels.items()), Decimal("0"))


def fits(vehicle, units, needs_cargo=False):
    """Can this vehicle take the load? needs_cargo = the route has enough bulky parcels to need a cargo vehicle."""
    if needs_cargo and vehicle not in CARGO_VEHICLES:
        return False
    return units <= VEHICLE_CAPACITY[vehicle]


def recommended_vehicle(units, needs_cargo=False):
    """The smallest offered vehicle that can take the load, or None if it's too big for all of them."""
    for vehicle in OFFERED_VEHICLES:
        if fits(vehicle, units, needs_cargo):
            return vehicle
    return None


def too_big_for_every_vehicle(units):
    return recommended_vehicle(units) is None


def why_not(vehicle, units, needs_cargo):
    """A short reason a vehicle can't take the load, for error messages."""
    if needs_cargo and vehicle not in CARGO_VEHICLES:
        return "Two or more Large/XL parcels need a cargo vehicle (van or truck)."
    smallest = recommended_vehicle(units, needs_cargo)
    return f"These parcels need a {smallest} or bigger."


def vehicle_options(units, needs_cargo=False):
    """Each offered vehicle and whether this load fits in it (shown in the quote)."""
    return [
        {"vehicle": v, "fits": fits(v, units, needs_cargo), "capacityUnits": float(VEHICLE_CAPACITY[v]), "cargo": v in CARGO_VEHICLES}
        for v in OFFERED_VEHICLES
    ]
