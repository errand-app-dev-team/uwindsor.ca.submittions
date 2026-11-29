"""Fake drivers (Aerranders). Every paid delivery, test or live, goes through them.

How a delivery finds a driver (one background job per route, or per single delivery):

  1. The order is paid and "broadcasted". We offer it to ONE free, online driver whose vehicle is
     big enough (smallest vehicle first, then best rating).
  2. The driver accepts or rejects:
       - automatic drivers answer by themselves after a few seconds (accept_chance, e.g. 80%)
       - manual drivers wait for an Aerrand admin (Drivers page) or the driver app to answer
         (no answer within DRIVER_OFFER_TIMEOUT_SECONDS counts as a reject)
  3. Rejected: offer it to the next driver. Accepted: the driver drives to the pickup along real roads,
     picks up and delivers, step by step (accepted -> arrived -> picked_up -> in_transit -> arrived_dropoff
     -> delivered). Drivers taken over in the driver app (manual_driving) wait for a tap at each step.
  4. Nobody accepted: the delivery is cancelled ("No driver accepted this delivery") and, if it was
     paid from the wallet, the money goes back (lifecycle.cancel).

A route (several stops) is one job: one driver collects everything once, then delivers stop by stop.

Scheduled deliveries (scheduled_at) stay "pending" after payment and are released to drivers
SCHEDULE_LEAD before their time (release_scheduled).

Jobs run in a background thread (background.py) and write a "heartbeat" on the errands. If the server
restarts mid-delivery, the heartbeat stops; check_jobs() notices (it runs at most once a minute, from
busy endpoints) and continues the job where it was. check_jobs() also releases scheduled deliveries.
"""

import random
import threading
import time
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from . import lifecycle
from .background import run_in_background
from .models import Driver, DriverOffer, Errand
from .routing import point_along, road_path
from .shapes import iso
from .vehicles import VEHICLE_CAPACITY

# The fake fleet, created the first time it's needed. Edit here to change it.
FLEET = [
    {"name": "Sam O.", "phone": "+15195550101", "rating": 4.9, "vehicle_type": "car", "vehicle_model": "Toyota Corolla", "plate_number": "CXYZ 123", "total_deliveries": 218, "lat": 42.3110, "lng": -83.0250},
    {"name": "Priya S.", "phone": "+15195550102", "rating": 4.8, "vehicle_type": "car", "vehicle_model": "Honda Civic", "plate_number": "BKRT 482", "total_deliveries": 141, "lat": 42.2990, "lng": -83.0170},
    {"name": "Marcus L.", "phone": "+15195550103", "rating": 4.7, "vehicle_type": "scooter", "vehicle_model": "Honda Ruckus", "plate_number": "DLMN 907", "total_deliveries": 96, "lat": 42.3170, "lng": -83.0400},
    {"name": "Aisha K.", "phone": "+15195550104", "rating": 5.0, "vehicle_type": "scooter", "vehicle_model": "Vespa Primavera", "plate_number": "CPLR 315", "total_deliveries": 302, "lat": 42.3060, "lng": -83.0600},
    {"name": "Daniel R.", "phone": "+15195550105", "rating": 4.6, "vehicle_type": "van", "vehicle_model": "Ford Transit", "plate_number": "VNTR 220", "total_deliveries": 77, "lat": 42.2900, "lng": -82.9900},
    {"name": "Mei T.", "phone": "+15195550106", "rating": 4.9, "vehicle_type": "truck", "vehicle_model": "Isuzu NPR", "plate_number": "TRKM 618", "total_deliveries": 54, "lat": 42.3000, "lng": -82.9600},
]

ORDER = ["pending", "broadcasted", "accepted", "arrived", "picked_up", "in_transit", "arrived_dropoff", "delivered"]
ACTIVE = ORDER[1:-1]  # a job is still running for errands in these statuses
NO_DRIVER_REASON = "No driver accepted this delivery"
STALLED_AFTER = timedelta(seconds=90)
SCHEDULE_LEAD = timedelta(minutes=15)  # scheduled deliveries go to drivers this long before their time
DRIVE_TO_PICKUP_STEPS = 2  # how many DRIVER_STEP_SECONDS the drive to the pickup takes
DRIVE_TO_STOP_STEPS = 3  # ... and the drive to each drop-off
_last_check = {"at": None}


def ensure_fleet():
    if not Driver.objects.exists():
        for i, details in enumerate(FLEET, start=1):
            Driver.objects.create(driver_id=f"drv_{i:03d}", **details)


def job_key(errand):
    return str(errand.batch_id or errand.errand_id)


def proof_photo_url():
    return settings.API_BASE_URL.rstrip("/") + "/v1/proof-photos/test-delivery.svg"


def point(place):
    return {"lat": float(place["lat"]), "lng": float(place["lng"])}


# ---------------------------------------------------------------------------
# Starting jobs, scheduled deliveries, and carrying on after a restart
# ---------------------------------------------------------------------------


def dispatch_time(errand):
    """When a paid errand should go to drivers: now, or SCHEDULE_LEAD before its scheduled time."""
    if errand.scheduled_at:
        return errand.scheduled_at - SCHEDULE_LEAD
    return timezone.now()


def start_dispatch(errand):
    """A paid errand is waiting for a driver. Starts the job for its route (only once)."""
    if settings.DISPATCH_AUTOMATICALLY:
        launch(errand)


def launch(errand):
    """Claim the route and run its job in the background. False if a job is already running."""
    errands = lifecycle.errands_paid_together(errand)
    pks = [e.pk for e in errands]
    now = timezone.now()
    # The filter on the first stop makes sure only one job runs per route.
    if not Errand.objects.filter(pk=pks[0], dispatching=False).update(dispatching=True, dispatch_heartbeat_at=now):
        return False
    Errand.objects.filter(pk__in=pks).update(dispatching=True, dispatch_heartbeat_at=now)
    run_in_background(run_job, pks)
    return True


def release_scheduled():
    """Send scheduled deliveries whose time has come to the drivers."""
    due = Errand.objects.filter(status="pending", payment_status=True, scheduled_at__lte=timezone.now() + SCHEDULE_LEAD)
    done = set()
    for errand in due[:50]:
        key = job_key(errand)
        if key in done:
            continue
        done.add(key)
        stops = lifecycle.errands_paid_together(errand)
        # The filter makes sure two servers (or two requests) can't release it twice.
        if not Errand.objects.filter(pk=stops[0].pk, status="pending").update(status="broadcasted"):
            continue
        for stop in stops:
            stop.refresh_from_db()
            lifecycle.move_to(stop, "broadcasted", "SEARCHING_FOR_AERRANDER")  # payment_confirmed was sent when it was paid
        start_dispatch(stops[0])


def check_jobs():
    """At most once a minute: release scheduled deliveries, and carry on jobs a server restart stopped."""
    if not settings.DISPATCH_AUTOMATICALLY:
        return
    now = timezone.now()
    last = _last_check["at"]
    if last and now - last < timedelta(minutes=1):
        return
    _last_check["at"] = now
    release_scheduled()
    manual = list(Driver.objects.filter(manual_driving=True).values_list("driver_id", flat=True))
    stalled = (
        Errand.objects.filter(status__in=ACTIVE, payment_status=True)
        .exclude(dispatch_heartbeat_at__gt=now - STALLED_AFTER)
        .exclude(driver_id__in=manual)  # waiting for taps in the driver app, not stalled
    )
    for errand in stalled[:20]:
        Errand.objects.filter(pk=errand.pk).update(dispatching=False)
        launch(errand)


# ---------------------------------------------------------------------------
# The job
# ---------------------------------------------------------------------------


def fresh(pks):
    """The route's errands, re-read from the database (an admin or the business may have changed them)."""
    by_pk = {e.pk: e for e in Errand.objects.filter(pk__in=pks)}
    return [by_pk[pk] for pk in pks if pk in by_pk]


def still_active(pks):
    return [e for e in fresh(pks) if e.status in ACTIVE]


def heartbeat(pks):
    Errand.objects.filter(pk__in=pks).update(dispatch_heartbeat_at=timezone.now())


def pause(pks, seconds):
    """Wait between steps, keeping the heartbeat going."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        time.sleep(min(1.0, end - time.monotonic()))
        heartbeat(pks)


def run_job(pks):
    if not fresh(pks):
        return  # deleted meanwhile
    key = job_key(fresh(pks)[0])
    driver = None
    release = True
    try:
        errands = still_active(pks)
        if not errands:
            return
        assigned = next((e.driver_id for e in errands if e.driver_id), None)
        if assigned:  # resuming after a restart, or handed back from the driver app: same driver carries on
            driver = Driver.objects.filter(driver_id=assigned).first()
        else:
            driver = find_driver(pks, key)
            if driver is None:
                for errand in still_active(pks):
                    lifecycle.cancel(errand, NO_DRIVER_REASON, cancelled_by="aerrand")
                return
        if driver is None:
            return
        if driver.manual_driving:
            # Someone is driving this one in the driver app: accept, then wait for their taps (advance()).
            release = False
            accept(pks, driver)
            return
        deliver(pks, driver)
    finally:
        Errand.objects.filter(pk__in=pks).update(dispatching=False)
        if driver and release:
            Driver.objects.filter(pk=driver.pk, current_job=key).update(current_job="")


# ---------------------------------------------------------------------------
# Offers
# ---------------------------------------------------------------------------


def needed_capacity(errand):
    return VEHICLE_CAPACITY.get(errand.vehicle_type or "car", 0)


def candidates(errand, already_asked):
    """Free, online drivers with a big enough vehicle and no other offer waiting: smallest vehicle, then best rating."""
    ensure_fleet()
    busy_with_offer = set(DriverOffer.objects.filter(status="pending").values_list("driver_id", flat=True))
    drivers = [
        d
        for d in Driver.objects.filter(online=True, current_job="")
        if d.pk not in already_asked and d.pk not in busy_with_offer and VEHICLE_CAPACITY.get(d.vehicle_type, 0) >= needed_capacity(errand)
    ]
    return sorted(drivers, key=lambda d: (VEHICLE_CAPACITY[d.vehicle_type], -d.rating))


def offer_summary(errands):
    first = errands[0]
    profile = getattr(first.business, "aerrand_user", None)
    return {
        "business": profile.business_name if profile else first.business.email,
        "reference": first.reference or None,
        "pickup": first.pickup.get("label"),
        "dropoff": first.dropoff.get("label") if len(errands) == 1 else f"{len(errands)} stops",
        "stops": len(errands),
        "vehicleType": first.vehicle_type,
        "total": first.charge_total_cents / 100,
        "distanceKm": first.distance_km or None,
        "testMode": first.test_mode,
    }


def answer(offer, status, by):
    """Accept or reject a pending offer. False if it was already answered (or expired)."""
    return bool(
        DriverOffer.objects.filter(pk=offer.pk, status="pending").update(status=status, answered_by=by, answered_at=timezone.now())
    )


def find_driver(pks, key):
    """Offer the route to one driver at a time until someone accepts. None if nobody does."""
    asked = set()
    while True:
        errands = still_active(pks)
        if not errands:
            return None
        options = candidates(errands[0], asked)
        if not options:
            return None
        driver = options[0]
        asked.add(driver.pk)
        offer = DriverOffer.objects.create(
            driver=driver,
            job=key,
            errand_ids=[str(e.errand_id) for e in errands],
            summary=offer_summary(errands),
            expires_at=timezone.now() + timedelta(seconds=settings.DRIVER_OFFER_TIMEOUT_SECONDS),
        )
        if wait_for_answer(offer, pks) == "accepted":
            # Make sure they're still free (they can't do two jobs), then they're ours.
            if Driver.objects.filter(pk=driver.pk, current_job="").update(current_job=key):
                driver.refresh_from_db()
                return driver


def wait_for_answer(offer, pks):
    """Wait until the offer is answered. Automatic drivers decide by themselves after a short pause."""
    answer_at = timezone.now() + timedelta(seconds=settings.DRIVER_ANSWER_SECONDS)
    while True:
        offer.refresh_from_db()
        if offer.status != "pending":
            return offer.status
        if not still_active(pks):  # the business cancelled while we were looking
            answer(offer, "withdrawn", "aerrand")
            continue
        driver = Driver.objects.get(pk=offer.driver_id)
        now = timezone.now()
        if driver.auto_answer and now >= answer_at:
            accepted = random.randint(1, 100) <= driver.accept_chance
            answer(offer, "accepted" if accepted else "rejected", "driver")
            continue
        if now >= offer.expires_at:
            answer(offer, "expired", "timeout")
            continue
        heartbeat(pks)
        time.sleep(1)


# ---------------------------------------------------------------------------
# Driving
# ---------------------------------------------------------------------------


def driver_details(driver):
    """The driver as tracking shows it (Aerrand API document, section 7a)."""
    return {
        "id": driver.driver_id,
        "name": driver.name,
        "phone": driver.phone,
        "image": None,
        "rating": driver.rating,
        "vehicle_type": driver.vehicle_type,
        "vehicle_model": driver.vehicle_model,
        "plate_number": driver.plate_number,
        "total_deliveries": driver.total_deliveries,
        "verified": True,
        "city": "Windsor",
    }


def location(lat, lng, heading_degrees=0.0):
    return {"lat": round(lat, 6), "lng": round(lng, 6), "heading": heading_degrees, "updated_at": iso(timezone.now())}


def move_driver(pks, driver, lat, lng, heading_degrees=0.0):
    """Put the driver at a point: on every active stop of the route, and on the driver."""
    here = location(lat, lng, heading_degrees)
    Errand.objects.filter(pk__in=pks, status__in=ACTIVE).update(driver_location=here, dispatch_heartbeat_at=timezone.now())
    Driver.objects.filter(pk=driver.pk).update(lat=here["lat"], lng=here["lng"])
    return here


def glide(pks, driver, path, seconds):
    """Move the driver along a road path over `seconds`, updating the position about once a second."""
    ticks = max(1, round(seconds))
    for i in range(1, ticks + 1):
        if seconds:
            time.sleep(seconds / ticks)
        if not still_active(pks):
            return
        lat, lng, bearing = point_along(path, i / ticks)
        move_driver(pks, driver, lat, lng, bearing)


def glide_in_background(pks, driver, path, seconds):
    """Same as glide(), without making the caller (a driver-app tap) wait."""
    if settings.BACKGROUND_TASKS_INLINE:
        glide(pks, driver, path, 0)
        return
    threading.Thread(target=glide, args=(pks, driver, path, seconds), daemon=True).start()


def step(errand, driver, status, state, event):
    """Move one errand to the next status, with the times that go with it."""
    errand.refresh_from_db()
    if errand.status not in ACTIVE:
        return False  # cancelled meanwhile
    now = timezone.now()
    if status == "accepted":
        errand.driver = driver_details(driver)
        errand.driver_id = driver.driver_id
        errand.accepted_at = now
    elif status == "picked_up":
        errand.started_at = now
    elif status == "delivered":
        errand.completed_at = now
        errand.proof_of_delivery = {"photo_url": proof_photo_url(), "uploaded_at": iso(now)}
    lifecycle.move_to(errand, status, state, event)
    return True


def is_before(errand, status):
    return ORDER.index(errand.status) < ORDER.index(status)


def plan_routes(pks):
    """Save the road to each stop (from the pickup, then from the previous stop) for the maps."""
    errands = fresh(pks)
    start = point(errands[0].pickup)
    for errand in errands:
        end = point(errand.dropoff)
        if not errand.route_line:
            Errand.objects.filter(pk=errand.pk).update(route_line=road_path(start, end))
        start = end


def accept(pks, driver):
    """The driver accepted: every stop gets the driver, then they head to the pickup."""
    plan_routes(pks)
    move_driver(pks, driver, driver.lat, driver.lng)
    for errand in still_active(pks):
        if is_before(errand, "accepted"):
            step(errand, driver, "accepted", "AERRANDER_ASSIGNED", "errand.accepted")
    to_pickup = road_path({"lat": driver.lat, "lng": driver.lng}, point(fresh(pks)[0].pickup))
    if driver.manual_driving:
        glide_in_background(pks, driver, to_pickup, settings.DRIVER_STEP_SECONDS * DRIVE_TO_PICKUP_STEPS)
    else:
        glide(pks, driver, to_pickup, settings.DRIVER_STEP_SECONDS * DRIVE_TO_PICKUP_STEPS)


def deliver(pks, driver):
    """Drive the whole job by itself. Skips steps already done (when resuming)."""
    seconds = settings.DRIVER_STEP_SECONDS
    if any(is_before(e, "accepted") for e in still_active(pks)):
        accept(pks, driver)
    elif any(e.status == "accepted" for e in still_active(pks)):  # resumed on the way to the pickup
        glide(pks, driver, road_path({"lat": driver.lat, "lng": driver.lng}, point(fresh(pks)[0].pickup)), seconds)
    for status, state, event in [("arrived", "AT_PICKUP_LOADING", "errand.arrived_pickup"), ("picked_up", "PICKED_UP", None)]:
        todo = [e for e in still_active(pks) if is_before(e, status)]
        if todo:
            pause(pks, seconds)
        for errand in todo:
            step(errand, driver, status, state, event)

    delivered = 0
    for pk in pks:
        errand = Errand.objects.get(pk=pk)
        if errand.status not in ACTIVE:
            continue
        if is_before(errand, "in_transit"):
            pause(pks, seconds)
            if not step(errand, driver, "in_transit", "ROUTE_IN_PROGRESS", "errand.in_transit"):
                continue
        errand.refresh_from_db()
        if is_before(errand, "arrived_dropoff"):
            glide(pks, driver, errand.route_line or road_path(point(errand.pickup), point(errand.dropoff)), seconds * DRIVE_TO_STOP_STEPS)
            if not step(errand, driver, "arrived_dropoff", "AT_DROPOFF", "errand.arrived_dropoff"):
                continue
        pause(pks, seconds)
        if step(errand, driver, "delivered", "DELIVERED", "errand.delivered"):
            delivered += 1
    if delivered:
        Driver.objects.filter(pk=driver.pk).update(total_deliveries=driver.total_deliveries + delivered)


# ---------------------------------------------------------------------------
# The driver app: one tap = one step (manual_driving drivers)
# ---------------------------------------------------------------------------

# What the next tap does, by the status of the stop it applies to.
NEXT_ACTION = {
    "accepted": ("arrived", "AT_PICKUP_LOADING", "errand.arrived_pickup", "I'm at the pickup"),
    "arrived": ("picked_up", "PICKED_UP", None, "Picked up"),
    "picked_up": ("in_transit", "ROUTE_IN_PROGRESS", "errand.in_transit", "Start driving"),
    "in_transit": ("arrived_dropoff", "AT_DROPOFF", "errand.arrived_dropoff", "I'm at the door"),
    "arrived_dropoff": ("delivered", "DELIVERED", "errand.delivered", "Delivered"),
}


def current_job_errands(driver):
    """The active stops of the job this driver is doing, in route order."""
    return list(Errand.objects.filter(driver_id=driver.driver_id, status__in=ACTIVE).order_by("batch_index", "created_at"))


def next_stop(errands):
    """The stop the next tap applies to: everyone together until pickup, then one stop at a time."""
    if any(e.status in ("accepted", "arrived") for e in errands):
        return None  # shared step
    return errands[0] if errands else None


def next_action(errands):
    if not errands:
        return None
    if any(e.status == "accepted" for e in errands):
        return NEXT_ACTION["accepted"]
    if any(e.status == "arrived" for e in errands):
        return NEXT_ACTION["arrived"]
    return NEXT_ACTION.get(errands[0].status)


def finish_if_done(driver):
    """The job is over (delivered or cancelled): the driver is free again."""
    if driver.current_job and not current_job_errands(driver):
        Driver.objects.filter(pk=driver.pk).update(current_job="")
        driver.refresh_from_db()


def advance(driver):
    """One tap in the driver app. Returns False if there's nothing to do."""
    errands = current_job_errands(driver)
    action = next_action(errands)
    if action is None:
        finish_if_done(driver)
        return False
    status, state, event, _label = action
    pks = [e.pk for e in errands]
    if status in ("arrived", "picked_up"):  # every stop together
        if status == "arrived":
            pickup = point(errands[0].pickup)
            move_driver(pks, driver, pickup["lat"], pickup["lng"])
        for errand in errands:
            if is_before(errand, status):
                step(errand, driver, status, state, event)
        return True

    stop = errands[0]
    if status == "in_transit":
        step(stop, driver, status, state, event)
        stop.refresh_from_db()
        path = stop.route_line or road_path(point(stop.pickup), point(stop.dropoff))
        glide_in_background(pks, driver, path, settings.DRIVER_STEP_SECONDS * DRIVE_TO_STOP_STEPS)
    elif status == "arrived_dropoff":
        here = point(stop.dropoff)
        move_driver(pks, driver, here["lat"], here["lng"])
        step(stop, driver, status, state, event)
    elif status == "delivered":
        if step(stop, driver, status, state, event):
            Driver.objects.filter(pk=driver.pk).update(total_deliveries=driver.total_deliveries + 1)
        driver.refresh_from_db()
        finish_if_done(driver)
    return True


def take_over(driver, on):
    """Drive this driver from the driver app (on), or hand it back to driving by itself (off)."""
    driver.manual_driving = on
    driver.auto_answer = not on
    if on:
        driver.online = True
    driver.save()
    if not on:
        errands = current_job_errands(driver)
        if errands:
            Errand.objects.filter(pk__in=[e.pk for e in errands]).update(dispatching=False)
            launch(errands[0])  # carries on by itself from where it is
