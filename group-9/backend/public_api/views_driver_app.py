"""The driver app (/driver in the frontend): play one of the fake drivers on a phone-sized screen.

Signed in as an Aerrand admin. Taking over a driver switches it to "you decide" (offers wait for your
answer) and "you drive" (each step waits for your tap). Handing it back lets it carry on by itself.

    GET  /v1/admin/driver-app/                       the drivers to choose from
    GET  /v1/admin/driver-app/<driver_id>/           the driver, their waiting offer, and their current job
    POST /v1/admin/driver-app/<driver_id>/take-over/ {"on": true|false}
    POST /v1/admin/driver-app/<driver_id>/next/      do the next step (at pickup, picked up, start driving, ...)
    Offers are answered with the admin endpoint: POST /v1/admin/driver-offers/<id>/accept|reject/
"""

from rest_framework import exceptions
from rest_framework.response import Response

from accounts.admin_api import AdminView

from . import drivers
from .models import Driver, DriverOffer
from .shapes import iso


def get_driver(driver_id):
    drivers.ensure_fleet()
    driver = Driver.objects.filter(driver_id=driver_id).first()
    if driver is None:
        raise exceptions.NotFound("That driver doesn't exist.")
    return driver


def point(place):
    return {"lat": float(place["lat"]), "lng": float(place["lng"])}


def stop_row(errand):
    contact = errand.dropoff.get("contact", {})
    return {
        "errandId": str(errand.errand_id),
        "reference": errand.reference or None,
        "status": errand.status,
        "dropoff": errand.dropoff.get("label"),
        "dropoffPoint": point(errand.dropoff),
        "receiver": contact.get("name"),
        "phone": contact.get("phone_number"),
        "preference": contact.get("preference"),
        "instructions": contact.get("instructions") or None,
        "deliveryNote": errand.delivery_note or None,
        "items": (errand.parcel or {}).get("description") or None,
        "deliveryCode": errand.delivery_code,
        "routeLine": errand.route_line or [],
    }


def app_state(driver):
    drivers.finish_if_done(driver)
    offer = DriverOffer.objects.filter(driver=driver, status="pending").first()
    errands = drivers.current_job_errands(driver)
    action = drivers.next_action(errands)
    job = None
    if errands:
        first = errands[0]
        pickup_contact = first.pickup.get("contact", {})
        job = {
            "business": drivers.offer_summary(errands)["business"],
            "testMode": first.test_mode,
            "pickup": first.pickup.get("label"),
            "pickupPoint": point(first.pickup),
            "pickupContact": pickup_contact.get("name"),
            "pickupInstructions": pickup_contact.get("instructions") or None,
            "stops": [stop_row(e) for e in errands],
            "nextAction": action[3] if action else None,
            "driverLocation": first.driver_location,
            "phase": "pickup" if any(e.status in ("accepted", "arrived") for e in errands) else "dropoff",
        }
    return {
        "driver": {
            "id": driver.driver_id,
            "name": driver.name,
            "rating": driver.rating,
            "vehicleType": driver.vehicle_type,
            "vehicleModel": driver.vehicle_model,
            "plate": driver.plate_number,
            "totalDeliveries": driver.total_deliveries,
            "online": driver.online,
            "takenOver": driver.manual_driving,
            "location": {"lat": driver.lat, "lng": driver.lng},
        },
        "offer": (
            {
                "id": str(offer.pk),
                "expiresAt": iso(offer.expires_at),
                "createdAt": iso(offer.created_at),
                **offer.summary,
            }
            if offer
            else None
        ),
        "job": job,
    }


class DriverAppListView(AdminView):
    def get(self, request):
        drivers.ensure_fleet()
        return Response(
            [
                {
                    "id": d.driver_id,
                    "name": d.name,
                    "vehicleType": d.vehicle_type,
                    "vehicleModel": d.vehicle_model,
                    "rating": d.rating,
                    "busy": bool(d.current_job),
                    "online": d.online,
                    "takenOver": d.manual_driving,
                }
                for d in Driver.objects.order_by("driver_id")
            ]
        )


class DriverAppView(AdminView):
    def get(self, request, driver_id):
        drivers.check_jobs()
        return Response(app_state(get_driver(driver_id)))


class DriverAppTakeOverView(AdminView):
    def post(self, request, driver_id):
        driver = get_driver(driver_id)
        on = bool((request.data or {}).get("on", True)) if isinstance(request.data, dict) else True
        drivers.take_over(driver, on)
        driver.refresh_from_db()
        return Response(app_state(driver))


class DriverAppNextView(AdminView):
    def post(self, request, driver_id):
        driver = get_driver(driver_id)
        if not driver.manual_driving:
            return Response({"detail": "Take over this driver first."}, status=409)
        if not drivers.advance(driver):
            return Response({"detail": "Nothing to do right now."}, status=409)
        driver.refresh_from_db()
        return Response(app_state(driver))
