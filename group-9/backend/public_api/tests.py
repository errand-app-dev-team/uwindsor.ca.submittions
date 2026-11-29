from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from accounts.models import AerrandUser
from developer.models import SCOPES
from developer.views import create_api_key

from .drivers import FLEET, launch
from .models import Driver, DriverOffer, Errand, Quote, WalletTransaction, WebhookAttempt
from .wallet import balance_cents, get_wallet

User = get_user_model()

PICKUP = {"lat": "42.3149", "lng": "-83.0364"}  # inside Windsor
DROPOFF = {"lat": "42.3201", "lng": "-83.0187"}  # inside Windsor
TORONTO = {"lat": "43.6532", "lng": "-79.3832"}  # outside every service area


def make_business(email, approval="approved"):
    user = User.objects.create_user(username=email, email=email, password="pass-12345")
    AerrandUser.objects.create(user=user, full_name="Test", email=email, business_name="Acme", approval_status=approval)
    return user


def fund(user, environment, cents):
    """Put fake money in a wallet (tests skip the top-up page)."""
    wallet = get_wallet(user, environment)
    wallet.balance_cents = cents
    wallet.save()


def make_key(user, environment="test", scopes=None, name="Server"):
    _, full_key = create_api_key(user, name, environment, scopes or list(SCOPES), None)
    return full_key


def booking(quote_id, dropoff=DROPOFF, pickup=PICKUP, **extra):
    return {
        "quote_id": quote_id,
        "reference": "SHOP-1",
        "pickup": {"label": "500 Ouellette Ave", **pickup,
                   "contact": {"name": "Store 14", "phone_number": "+15195550137", "preference": "pickup"}},
        "dropoff": {"label": "1823 Wyandotte St E", **dropoff,
                    "contact": {"name": "Jordan", "phone_number": "+15195550188", "preference": "leave_at_door"}},
        **extra,
    }


class PublicApiTestCase(APITestCase):
    def setUp(self):
        self.business = make_business("acme@test.dev")
        fund(self.business, "test", 50000)  # $500 of test money: bookings are paid from the wallet by default
        self.key = make_key(self.business)
        self.use(self.key)

    def use(self, key):
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {key}")

    def quote(self, dropoff=DROPOFF, pickup=PICKUP):
        body = {"pickup": pickup, "stops": [{**dropoff, "parcels": {"small": 2}}]}
        response = self.client.post("/v1/quotes", body, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data["quote_id"]

    def create_errand(self, **headers):
        response = self.client.post("/v1/errands", booking(self.quote()), format="json", **headers)
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def deliver(self, errand_id, accept=True):
        """Run the fake-driver job right away. Drivers accept (or, with accept=False, reject) every offer."""
        with patch("public_api.drivers.random.randint", return_value=1 if accept else 100):
            launch(Errand.objects.get(errand_id=errand_id))
        return Errand.objects.get(errand_id=errand_id)


class KeyCheckTests(PublicApiTestCase):
    def test_no_key_is_401(self):
        self.client.credentials()
        response = self.client.get("/v1/service-areas")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["error"]["code"], "invalid_api_key")

    def test_revoked_key_is_401(self):
        self.client.credentials()
        key = make_key(self.business, name="Old")
        self.use(key)
        from developer.models import ApiKey
        ApiKey.objects.filter(name="Old").update(status="revoked")
        self.assertEqual(self.client.get("/v1/service-areas").status_code, 401)

    def test_missing_permission_is_403_and_names_it(self):
        self.use(make_key(self.business, scopes=["quotes:read"], name="Quotes only"))
        response = self.client.post("/v1/errands", booking("qt_x"), format="json")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["error"]["code"], "insufficient_scope")
        self.assertIn("Create and update aerrands", response.data["error"]["message"])

    def test_business_not_approved_is_412(self):
        pending = make_business("pending@test.dev", approval="pending")
        self.use(make_key(pending))
        response = self.client.get("/v1/service-areas")
        self.assertEqual(response.status_code, 412)
        self.assertEqual(response.data["error"]["code"], "business_not_approved")

    def test_service_areas(self):
        areas = self.client.get("/v1/service-areas").data["serviceAreas"]
        self.assertEqual(areas[0]["slug"], "windsor")


class DataRuleTests(PublicApiTestCase):
    def test_other_business_errand_is_404(self):
        errand_id = self.create_errand()["errand_id"]
        self.use(make_key(make_business("other@test.dev")))
        response = self.client.get(f"/v1/errands/{errand_id}")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["error"]["code"], "errand_not_found")

    def test_test_key_cannot_see_live_errand(self):
        self.use(make_key(self.business, environment="live", name="Live"))
        live = self.client.post("/v1/errands", booking(self.quote(), payment={"method": "invoice"}), format="json").data
        self.assertEqual(live["status"], "pending_payment")  # live invoice: waits for an admin to mark it paid
        self.use(self.key)  # test key, same business
        self.assertEqual(self.client.get(f"/v1/errands/{live['errand_id']}").status_code, 404)

    def test_expired_quote_is_409(self):
        quote_id = self.quote()
        Quote.objects.filter(quote_id=quote_id).update(expires_at=timezone.now() - timedelta(minutes=1))
        response = self.client.post("/v1/errands", booking(quote_id), format="json")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["error"]["code"], "quote_expired")

    def test_quote_can_only_be_used_once(self):
        quote_id = self.quote()
        self.assertEqual(self.client.post("/v1/errands", booking(quote_id), format="json").status_code, 201)
        self.assertEqual(self.client.post("/v1/errands", booking(quote_id), format="json").status_code, 400)

    def test_same_idempotency_key_creates_one_errand(self):
        body = booking(self.quote())
        first = self.client.post("/v1/errands", body, format="json", HTTP_IDEMPOTENCY_KEY="abc-123")
        second = self.client.post("/v1/errands", body, format="json", HTTP_IDEMPOTENCY_KEY="abc-123")
        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 201)
        self.assertEqual(first.data["errand_id"], second.data["errand_id"])
        self.assertEqual(second["Idempotent-Replayed"], "true")
        self.assertEqual(Errand.objects.count(), 1)

    def test_public_endpoint_hides_private_fields(self):
        errand_id = self.create_errand()["errand_id"]
        self.client.credentials()  # no key needed
        response = self.client.get(f"/v1/errands/{errand_id}/public")
        self.assertEqual(response.status_code, 200)
        text = str(response.data)
        errand = Errand.objects.get(errand_id=errand_id)
        self.assertNotIn("delivery_code", text)
        self.assertNotIn(errand.delivery_code, text)
        self.assertNotIn("+1519", text)  # no phone numbers
        self.assertNotIn("price", text)

    def test_address_outside_service_area_is_412(self):
        # Never priced (Pricing Engine Spec v2.0, section 1): the quote itself is refused.
        body = {"pickup": PICKUP, "stops": [{**TORONTO, "parcels": {"small": 1}}]}
        response = self.client.post("/v1/quotes", body, format="json")
        self.assertEqual(response.status_code, 412)
        self.assertNotIn("routePrice", str(response.data))
        self.assertEqual(response.data["error"]["code"], "service_area_unavailable")
        self.assertFalse(response.data["error"]["details"]["dropoffs"][0]["inside"])
        self.assertEqual(response.data["error"]["details"]["nearestCity"]["slug"], "windsor")

    def test_bad_input_is_validation_failed(self):
        bad = booking(self.quote(), dropoff={"lat": "0", "lng": "0"})
        bad["pickup"]["lat"] = 42.3149  # a number, not a string
        response = self.client.post("/v1/errands", bad, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["error"]["code"], "validation_failed")
        self.assertIn("pickup.lat", response.data["error"]["details"])
        self.assertIn("dropoff.lat", response.data["error"]["details"])


class HappyPathTests(PublicApiTestCase):
    def test_quote_create_track_update_cancel(self):
        created = self.create_errand(HTTP_IDEMPOTENCY_KEY="order-1")
        errand_id = created["errand_id"]
        self.assertEqual(created["status"], "broadcasted")  # paid from the wallet, now looking for a driver
        self.assertEqual(created["payment"]["status"], "paid")
        self.assertEqual(created["payment"]["method"], "wallet")
        self.assertEqual(len(created["delivery_code"]), 6)

        tracking = self.client.get(f"/v1/errands/{errand_id}/tracking")
        self.assertEqual(tracking.status_code, 200)
        self.assertTrue(tracking.data["status"])
        self.assertIsNone(tracking.data["data"]["driver"])

        update = self.client.put(f"/v1/errands/{errand_id}/dropoff", {"instructions": "Buzzer 4B"}, format="json")
        self.assertEqual(update.status_code, 200)
        self.assertEqual(update.data["data"]["instructions"], "Buzzer 4B")
        self.assertEqual(update.data["data"]["name"], "Jordan")  # untouched fields stay

        cancel = self.client.post(f"/v1/errands/{errand_id}/cancel", {"reason": "Customer changed mind"}, format="json")
        self.assertEqual(cancel.status_code, 200)
        self.assertEqual(cancel.data["status"], "cancelled")
        again = self.client.post(f"/v1/errands/{errand_id}/cancel", format="json")
        self.assertEqual(again.data["error"]["code"], "cancel_not_allowed")
        closed = self.client.put(f"/v1/errands/{errand_id}/dropoff", {"instructions": "x"}, format="json")
        self.assertEqual(closed.data["error"]["code"], "edit_window_closed")

    def test_multi_stop_route_shares_batch_and_splits_price(self):
        second = {"lat": "42.2789", "lng": "-82.9912"}
        quote = self.client.post("/v1/quotes", {"pickup": PICKUP, "stops": [
            {**DROPOFF, "parcels": {"small": 2, "medium": 1}}, {**second, "parcels": {"small": 4}}]}, format="json").data
        self.assertEqual(quote["stopCount"], 2)
        stop = booking("x")["dropoff"]
        body = {"quote_id": quote["quote_id"], "pickup": booking("x")["pickup"], "dropoffs": [
            {**stop, "reference": "A"}, {**stop, **second, "reference": "B"}]}
        response = self.client.post("/v1/errands", body, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["stop_count"], 2)
        prices = [round(float(s["price"]) * 100) for s in response.data["stops"]]
        self.assertEqual(sum(prices), quote["amount_cents"])
        self.assertEqual(Errand.objects.filter(batch_id=response.data["batch_id"]).count(), 2)

    def test_checklists_and_tags(self):
        errand_id = self.create_errand()["errand_id"]
        generated = self.client.post("/v1/checklists/generate", {"description": "65 inch TV"}, format="json")
        self.assertEqual(generated.data, {"checklist": [], "suggested_size": None, "suggested_tags": []})

        for _ in range(2):  # calling twice is safe
            tags = self.client.post(f"/v1/errands/{errand_id}/tags", {"tags": ["Fragile", "Fragile", "Electronics"]}, format="json")
        self.assertEqual([t["title"] for t in tags.data["data"]], ["Fragile", "Electronics"])
        self.assertEqual(len(Errand.objects.get(errand_id=errand_id).tags), 2)
        bad = self.client.post(f"/v1/errands/{errand_id}/tags", {"tags": ["Pizza"]}, format="json")
        self.assertEqual(bad.status_code, 400)


class ApiLogTests(PublicApiTestCase):
    def dashboard(self, user):
        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(user)}")
        return self.client.get("/v1/api-logs/")

    def test_requests_are_logged_without_the_key(self):
        from developer.models import ApiRequestLog

        response = self.client.get("/v1/service-areas")
        self.assertTrue(response["X-Request-Id"].startswith("req_"))
        self.use(make_key(self.business, scopes=["quotes:read"], name="Quotes only"))
        self.client.post("/v1/errands", booking("qt_x"), format="json")  # 403

        logs = self.dashboard(self.business).data
        self.assertEqual([log["status"] for log in logs], [403, 200])  # newest first
        self.assertEqual(logs[0]["errorCode"], "insufficient_scope")
        self.assertEqual(logs[0]["path"], "/v1/errands")
        self.assertEqual(logs[1]["id"], response["X-Request-Id"])
        self.assertTrue(all(len(log["keyPrefix"]) == len("aer_test_") + 6 for log in logs))
        stored = str(list(ApiRequestLog.objects.values()))
        self.assertNotIn(self.key, stored)  # the full key is never saved

    def test_each_business_sees_only_its_own_logs(self):
        self.client.get("/v1/service-areas")
        other = make_business("other@test.dev")
        self.assertEqual(self.dashboard(other).data, [])

    def test_unknown_key_is_not_logged(self):
        from developer.models import ApiRequestLog

        self.use("aer_test_" + "x" * 40)
        self.assertEqual(self.client.get("/v1/service-areas").status_code, 401)
        self.assertEqual(ApiRequestLog.objects.count(), 0)


class VehicleTests(PublicApiTestCase):
    def quote_for(self, parcels, **extra):
        body = {"pickup": PICKUP, "stops": [{**DROPOFF, "parcels": parcels}], **extra}
        return self.client.post("/v1/quotes", body, format="json")

    def test_recommended_vehicle_is_the_smallest_that_fits(self):
        # small = 0.5 units, medium = 1, large = 2 (vehicles.py)
        self.assertEqual(self.quote_for({"small": 2}).data["recommendedVehicle"], "scooter")  # 1 unit
        self.assertEqual(self.quote_for({"medium": 6}).data["recommendedVehicle"], "car")  # 6 units
        quote = self.quote_for({"large": 5}).data  # 10 units
        self.assertEqual(quote["recommendedVehicle"], "van")
        fits = {option["vehicle"]: option["fits"] for option in quote["vehicleOptions"]}
        self.assertEqual(fits, {"scooter": False, "car": False, "van": True, "truck": True})

    def test_too_small_vehicle_is_rejected(self):
        quote_id = self.quote_for({"large": 5}).data["quote_id"]
        response = self.client.post("/v1/errands", booking(quote_id, vehicle_type="scooter"), format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["error"]["code"], "validation_failed")
        # 5 Large parcels are bulky, so a cargo vehicle is needed (Pricing Engine Spec v2.0, section 5)
        self.assertEqual(response.data["error"]["details"]["vehicle_type"], ["Two or more Large/XL parcels need a cargo vehicle (van or truck)."])
        self.assertEqual(Errand.objects.count(), 0)

        too_small_quote = self.quote_for({"large": 5}, vehicle_type="car")
        self.assertEqual(too_small_quote.status_code, 400)

    def test_bigger_vehicle_than_needed_is_allowed(self):
        quote_id = self.quote_for({"small": 2}).data["quote_id"]
        response = self.client.post("/v1/errands", booking(quote_id, vehicle_type="truck"), format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["vehicle_type"], "truck")

    def test_booking_without_a_vehicle_uses_the_recommended_one(self):
        quote = self.quote_for({"medium": 6}).data
        response = self.client.post("/v1/errands", booking(quote["quote_id"]), format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["vehicle_type"], "car")
        self.assertEqual(Errand.objects.get(errand_id=response.data["errand_id"]).vehicle_type, quote["recommendedVehicle"])

    def test_load_bigger_than_every_vehicle_cannot_be_booked(self):
        quote_id = self.quote_for({"large": 21}).data["quote_id"]  # 42 units, the truck carries 40
        response = self.client.post("/v1/errands", booking(quote_id), format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["error"]["code"], "route_over_capacity")


@override_settings(API_RATE_LIMIT_PER_MINUTE=3)
class RateLimitTests(PublicApiTestCase):
    def setUp(self):
        super().setUp()
        cache.clear()

    # Freeze the clock 40 seconds into a minute, so all requests land in the same minute.
    @patch("developer.rate_limit.time.time", return_value=1_800_000_040.0)
    def test_too_many_requests_returns_429(self, _clock):
        for _ in range(3):
            self.assertEqual(self.client.get("/v1/service-areas").status_code, 200)
        response = self.client.get("/v1/service-areas")
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.data["error"]["code"], "rate_limited")
        self.assertEqual(response.data["error"]["message"], "Too many requests. Try again in 20 seconds.")
        self.assertEqual(response["Retry-After"], "20")

    @patch("developer.rate_limit.time.time", return_value=1_800_000_040.0)
    def test_each_key_has_its_own_limit(self, _clock):
        for _ in range(4):
            self.client.get("/v1/service-areas")
        self.use(make_key(self.business, name="Second key"))
        self.assertEqual(self.client.get("/v1/service-areas").status_code, 200)

    def test_next_minute_starts_a_new_count(self):
        with patch("developer.rate_limit.time.time", return_value=1_800_000_040.0):
            for _ in range(4):
                self.client.get("/v1/service-areas")
        with patch("developer.rate_limit.time.time", return_value=1_800_000_061.0):
            self.assertEqual(self.client.get("/v1/service-areas").status_code, 200)


class PaymentTests(PublicApiTestCase):
    def book(self, method, environment="live"):
        self.use(make_key(self.business, environment=environment, name=f"{environment} {method}"))
        response = self.client.post("/v1/errands", booking(self.quote(), payment={"method": method}), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def test_checkout_link_pay(self):
        booked = self.book("checkout_link")
        self.assertEqual(booked["status"], "pending_payment")
        url = booked["payment"]["checkout_url"]
        self.assertIn("/v1/test-payments/", url)

        page = self.client.get(url)
        self.assertEqual(page.status_code, 200)
        self.assertContains(page, "TEST PAYMENT")

        self.client.post(url, {"action": "pay"})
        errand = Errand.objects.get(errand_id=booked["errand_id"])
        self.assertTrue(errand.payment_status)
        self.assertEqual(errand.status, "broadcasted")
        self.assertEqual([t["status"] for t in errand.timeline], ["pending_payment", "pending", "broadcasted"])

        after = self.client.get(f"/v1/errands/{booked['errand_id']}").data
        self.assertEqual(after["payment"]["status"], "paid")
        self.assertIsNone(after["payment"]["checkout_url"])

    def test_checkout_link_cancel(self):
        booked = self.book("checkout_link")
        self.client.post(booked["payment"]["checkout_url"], {"action": "cancel"})
        errand = Errand.objects.get(errand_id=booked["errand_id"])
        self.assertEqual(errand.status, "cancelled")
        self.assertFalse(errand.payment_status)

    def test_test_key_with_checkout_link_also_gets_the_payment_page(self):
        booked = self.book("checkout_link", environment="test")
        self.assertEqual(booked["status"], "pending_payment")
        self.assertIsNotNone(booked["payment"]["checkout_url"])

    def test_admin_marks_invoice_paid(self):
        from accounts.admin_api import make_admin_token
        from accounts.models import AerrandAdmin

        booked = self.book("invoice")
        self.assertIsNone(booked["payment"]["checkout_url"])
        admin = AerrandAdmin.objects.create(username="ops", password="admin-pass-123", full_name="Ops")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_admin_token(admin)}")

        unpaid = self.client.get("/v1/admin/payments/").data
        self.assertEqual([row["errand_id"] for row in unpaid], [booked["errand_id"]])
        self.assertEqual(self.client.post(f"/v1/admin/payments/{booked['errand_id']}/mark-paid/").status_code, 200)

        errand = Errand.objects.get(errand_id=booked["errand_id"])
        self.assertEqual(errand.status, "broadcasted")
        self.assertEqual(self.client.get("/v1/admin/payments/").data, [])


class DriverTests(PublicApiTestCase):
    @patch("public_api.lifecycle.emit_event")
    def test_a_driver_accepts_and_delivers(self, emit):
        quote_id = self.client.post("/v1/quotes", {"pickup": PICKUP, "stops": [{**DROPOFF, "parcels": {"medium": 6}}]}, format="json").data["quote_id"]
        errand_id = self.client.post("/v1/errands", booking(quote_id), format="json").data["errand_id"]
        emit.reset_mock()

        errand = self.deliver(errand_id)  # runs right away in tests
        self.assertEqual(errand.status, "delivered")
        self.assertEqual(
            [t["status"] for t in errand.timeline][-6:],
            ["accepted", "arrived", "picked_up", "in_transit", "arrived_dropoff", "delivered"],
        )
        self.assertEqual(errand.driver["vehicle_type"], "car")  # 6 medium parcels need a car; cars are offered first
        self.assertEqual(errand.driver["id"], errand.driver_id)
        self.assertEqual(errand.driver_location["lat"], float(DROPOFF["lat"]))
        self.assertIn("/v1/proof-photos/test-delivery.svg", errand.proof_of_delivery["photo_url"])
        self.assertFalse(errand.dispatching)
        events = [call.args[1] for call in emit.call_args_list]
        self.assertEqual(events, ["errand.accepted", "errand.arrived_pickup", "errand.in_transit", "errand.arrived_dropoff", "errand.delivered"])

        driver = Driver.objects.get(driver_id=errand.driver_id)
        self.assertEqual(driver.current_job, "")  # free again
        self.assertEqual(driver.total_deliveries, next(d["total_deliveries"] for d in FLEET if d["name"] == driver.name) + 1)
        offer = DriverOffer.objects.get()
        self.assertEqual((offer.status, offer.answered_by, offer.driver_id), ("accepted", "driver", driver.pk))

    def test_a_rejected_offer_goes_to_the_next_driver(self):
        errand_id = self.create_errand()["errand_id"]
        with patch("public_api.drivers.random.randint", side_effect=[100, 1]):  # first driver says no, second says yes
            launch(Errand.objects.get(errand_id=errand_id))
        offers = list(DriverOffer.objects.order_by("created_at"))
        self.assertEqual([o.status for o in offers], ["rejected", "accepted"])
        self.assertNotEqual(offers[0].driver_id, offers[1].driver_id)
        self.assertEqual(Errand.objects.get(errand_id=errand_id).status, "delivered")

    def test_nobody_accepts_so_it_is_cancelled_and_refunded(self):
        errand_id = self.create_errand()["errand_id"]
        self.assertLess(balance_cents(self.business, "test"), 50000)
        errand = self.deliver(errand_id, accept=False)
        self.assertEqual(errand.status, "cancelled")
        self.assertEqual(errand.cancellation["reason"], "No driver accepted this delivery")
        self.assertEqual(errand.cancellation["cancelled_by"], "aerrand")
        self.assertEqual(balance_cents(self.business, "test"), 50000)  # money back
        self.assertEqual(DriverOffer.objects.filter(status="rejected").count(), DriverOffer.objects.count())
        self.assertEqual(Driver.objects.exclude(current_job="").count(), 0)

    def test_manual_drivers_wait_for_an_admin_and_then_expire(self):
        from .drivers import ensure_fleet

        errand_id = self.create_errand()["errand_id"]
        ensure_fleet()
        Driver.objects.update(auto_answer=False)
        errand = self.deliver(errand_id)  # nobody answers; in tests an offer expires at once
        self.assertEqual(errand.status, "cancelled")
        self.assertTrue(all(o.status == "expired" and o.answered_by == "timeout" for o in DriverOffer.objects.all()))

    def test_only_free_online_drivers_with_a_big_enough_vehicle_get_offers(self):
        from .drivers import candidates, ensure_fleet

        ensure_fleet()
        errand = Errand.objects.get(errand_id=self.create_errand()["errand_id"])
        errand.vehicle_type = "van"
        self.assertEqual([d.vehicle_type for d in candidates(errand, set())], ["van", "truck"])
        Driver.objects.filter(vehicle_type="van").update(online=False)
        Driver.objects.filter(vehicle_type="truck").update(current_job="someone-else")
        self.assertEqual(candidates(errand, set()), [])

    def test_a_route_is_one_job_for_one_driver(self):
        second = {"lat": "42.2789", "lng": "-82.9912"}
        quote = self.client.post("/v1/quotes", {"pickup": PICKUP, "stops": [{**DROPOFF, "parcels": {"small": 1}}, {**second, "parcels": {"small": 1}}]}, format="json").data
        stop = booking("x")["dropoff"]
        body = {"quote_id": quote["quote_id"], "pickup": booking("x")["pickup"], "dropoffs": [{**stop, **DROPOFF}, {**stop, **second}]}
        route = self.client.post("/v1/errands", body, format="json").data
        self.deliver(route["stops"][0]["errand_id"])
        stops = list(Errand.objects.order_by("batch_index"))
        self.assertEqual([s.status for s in stops], ["delivered", "delivered"])
        self.assertEqual(stops[0].driver_id, stops[1].driver_id)
        self.assertEqual(DriverOffer.objects.count(), 1)

    def test_a_stopped_job_carries_on(self):
        from . import drivers

        errand_id = self.create_errand()["errand_id"]
        drivers._last_check["at"] = None
        with override_settings(DISPATCH_AUTOMATICALLY=True), patch("public_api.drivers.random.randint", return_value=1):
            drivers.check_jobs()  # no heartbeat, as after a server restart
        self.assertEqual(Errand.objects.get(errand_id=errand_id).status, "delivered")

    def test_unpaid_errand_is_not_offered(self):
        booked = self.client.post("/v1/errands", booking(self.quote(), payment={"method": "checkout_link"}), format="json").data
        errand = self.deliver(booked["errand_id"])
        self.assertEqual(errand.status, "pending_payment")
        self.assertEqual(DriverOffer.objects.count(), 0)

    def test_simulate_endpoint_is_gone(self):
        errand_id = self.create_errand()["errand_id"]
        self.assertEqual(self.client.post(f"/v1/errands/{errand_id}/simulate").status_code, 404)

    def test_proof_photo_placeholder(self):
        response = self.client.get("/v1/proof-photos/test-delivery.svg")
        self.assertEqual(response["Content-Type"], "image/svg+xml")


class AdminDriverTests(PublicApiTestCase):
    def as_admin(self):
        from accounts.admin_api import make_admin_token
        from accounts.models import AerrandAdmin

        admin, _ = AerrandAdmin.objects.get_or_create(username="ops", defaults={"password": "admin-pass-123"})
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_admin_token(admin)}")

    def test_drivers_page_and_answering_an_offer(self):
        self.as_admin()
        listing = self.client.get("/v1/admin/drivers/").data
        self.assertEqual(len(listing["drivers"]), 6)
        self.assertEqual({d["state"] for d in listing["drivers"]}, {"available"})

        sam = Driver.objects.get(driver_id="drv_001")
        offer = DriverOffer.objects.create(
            driver=sam, job="job-1", errand_ids=["e1"], summary={"reference": "SHOP-1"}, expires_at=timezone.now() + timedelta(minutes=1)
        )
        listing = self.client.get("/v1/admin/drivers/").data
        self.assertEqual([o["reference"] for o in listing["pendingOffers"]], ["SHOP-1"])
        self.assertEqual(listing["drivers"][0]["state"], "offered")

        accepted = self.client.post(f"/v1/admin/driver-offers/{offer.pk}/accept/")
        self.assertEqual(accepted.data["status"], "accepted")
        self.assertEqual(accepted.data["answeredBy"], "admin:ops")
        self.assertEqual(self.client.post(f"/v1/admin/driver-offers/{offer.pk}/reject/").status_code, 409)

    def test_switch_a_driver_offline_and_to_manual(self):
        self.as_admin()
        self.client.get("/v1/admin/drivers/")
        row = self.client.patch("/v1/admin/drivers/drv_002/", {"online": False, "autoAnswer": False, "acceptChance": 50}, format="json").data
        self.assertEqual((row["state"], row["autoAnswer"], row["acceptChance"]), ("offline", False, 50))
        self.assertEqual(self.client.patch("/v1/admin/drivers/drv_002/", {"acceptChance": 120}, format="json").status_code, 400)
        self.assertEqual(self.client.patch("/v1/admin/drivers/nobody/", {}, format="json").status_code, 404)

    def test_business_list_shows_wallet_balances(self):
        self.as_admin()
        row = next(b for b in self.client.get("/v1/admin/businesses/").data if b["email"] == "acme@test.dev")
        self.assertEqual((row["testBalance"], row["liveBalance"]), (500, 0))


class WalletTests(PublicApiTestCase):
    def as_dashboard(self):
        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")

    def test_booking_is_paid_from_the_wallet(self):
        created = self.create_errand()
        price = Errand.objects.get(errand_id=created["errand_id"]).charge_total_cents
        self.assertEqual(balance_cents(self.business, "test"), 50000 - price)
        charge = WalletTransaction.objects.get(kind="charge")
        self.assertEqual(charge.amount_cents, -price)
        self.assertEqual(charge.errand_ids, [created["errand_id"]])
        self.assertEqual(created["payment"]["reference"], charge.transaction_id)

        wallet = self.client.get("/v1/wallet").data
        self.assertEqual(wallet["environment"], "test")
        self.assertEqual(wallet["balance_cents"], 50000 - price)
        self.assertEqual(wallet["transactions"][0]["type"], "charge")

    def test_not_enough_money_is_402_and_nothing_is_booked(self):
        self.use(make_key(self.business, environment="live", name="Live"))  # the live wallet is empty
        quote_id = self.quote()
        refused = self.client.post("/v1/errands", booking(quote_id), format="json")
        self.assertEqual(refused.status_code, 402)
        self.assertEqual(refused.data["error"]["code"], "insufficient_funds")
        self.assertEqual(refused.data["error"]["details"]["balance"], 0)
        self.assertEqual(Errand.objects.count(), 0)
        self.assertTrue(self.business.notifications.filter(kind="wallet_empty").exists())

        fund(self.business, "live", 10000)  # after a top-up, the same quote still works
        self.assertEqual(self.client.post("/v1/errands", booking(quote_id), format="json").status_code, 201)
        self.assertEqual(balance_cents(self.business, "test"), 50000)  # test money untouched

    def test_cannot_spend_more_than_the_balance(self):
        self.create_errand()
        price = -WalletTransaction.objects.get().amount_cents
        fund(self.business, "test", price + price // 2)  # enough for one more booking, not two
        self.create_errand()
        second = self.client.post("/v1/errands", booking(self.quote()), format="json")
        self.assertEqual(second.status_code, 402)
        self.assertEqual(balance_cents(self.business, "test"), price // 2)

    def test_cancel_refunds_once(self):
        errand_id = self.create_errand()["errand_id"]
        self.client.post(f"/v1/errands/{errand_id}/cancel", {"reason": "Customer changed mind"}, format="json")
        self.assertEqual(balance_cents(self.business, "test"), 50000)
        refund = WalletTransaction.objects.get(kind="refund")
        self.assertEqual(refund.errand_ids, [errand_id])
        self.assertEqual(self.client.post(f"/v1/errands/{errand_id}/cancel", format="json").status_code, 409)
        self.assertEqual(WalletTransaction.objects.filter(kind="refund").count(), 1)
        self.assertTrue(Errand.objects.get(errand_id=errand_id).wallet_refunded)

    def test_cancelling_one_stop_of_a_route_refunds_its_share(self):
        second = {"lat": "42.2789", "lng": "-82.9912"}
        quote = self.client.post("/v1/quotes", {"pickup": PICKUP, "stops": [{**DROPOFF, "parcels": {"small": 1}}, {**second, "parcels": {"small": 1}}]}, format="json").data
        stop = booking("x")["dropoff"]
        body = {"quote_id": quote["quote_id"], "pickup": booking("x")["pickup"], "dropoffs": [{**stop, **DROPOFF}, {**stop, **second}]}
        route = self.client.post("/v1/errands", body, format="json").data
        self.assertEqual(WalletTransaction.objects.get(kind="charge").amount_cents, -quote["amount_cents"])
        first = Errand.objects.get(errand_id=route["stops"][0]["errand_id"])
        self.client.post(f"/v1/errands/{first.errand_id}/cancel", format="json")
        self.assertEqual(balance_cents(self.business, "test"), 50000 - quote["amount_cents"] + first.price_cents)

    def test_other_payment_methods_do_not_touch_the_wallet(self):
        booked = self.client.post("/v1/errands", booking(self.quote(), payment={"method": "checkout_link"}), format="json").data
        self.client.post(f"/v1/errands/{booked['errand_id']}/cancel", format="json")
        self.assertEqual(balance_cents(self.business, "test"), 50000)
        self.assertFalse(WalletTransaction.objects.exists())

    def test_same_idempotency_key_charges_once(self):
        quote_id = self.quote()
        self.client.post("/v1/errands", booking(quote_id), format="json", HTTP_IDEMPOTENCY_KEY="order-9")
        self.client.post("/v1/errands", booking(quote_id), format="json", HTTP_IDEMPOTENCY_KEY="order-9")
        self.assertEqual(WalletTransaction.objects.filter(kind="charge").count(), 1)

    def test_reading_the_wallet_needs_its_permission(self):
        self.use(make_key(self.business, scopes=["quotes:read"], name="Quotes only"))
        self.assertEqual(self.client.get("/v1/wallet").status_code, 403)

    def test_top_up_on_the_test_payment_page(self):
        self.as_dashboard()
        self.assertEqual(self.client.post("/v1/dashboard/wallet/top-up/", {"amount": 5, "environment": "live"}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/v1/dashboard/wallet/top-up/", {"amount": 50, "environment": "prod"}, format="json").status_code, 400)
        link = self.client.post("/v1/dashboard/wallet/top-up/", {"amount": 50, "environment": "live"}, format="json").data["checkoutUrl"]

        page = self.client.get(link)
        self.assertContains(page, "TEST PAYMENT")
        self.client.post(link, {"action": "pay"})
        self.client.post(link, {"action": "pay"})  # paying twice adds nothing
        self.assertEqual(balance_cents(self.business, "live"), 5000)
        self.assertEqual(WalletTransaction.objects.filter(kind="topup").count(), 1)

        wallet = self.client.get("/v1/dashboard/wallet/?test=false").data
        self.assertEqual((wallet["live"]["balance"], wallet["test"]["balance"]), (50, 500))
        self.assertEqual([t["type"] for t in wallet["transactions"]], ["topup"])
        self.assertEqual(self.client.get("/v1/test-payments/top-up/not-a-real-token/").status_code, 404)


class AdminTestCase(PublicApiTestCase):
    def as_admin(self):
        from accounts.admin_api import make_admin_token
        from accounts.models import AerrandAdmin

        admin, _ = AerrandAdmin.objects.get_or_create(username="ops", defaults={"password": "admin-pass-123"})
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_admin_token(admin)}")


class ScheduledDeliveryTests(PublicApiTestCase):
    def book_for(self, when):
        body = booking(self.quote(), scheduled_at=when.strftime("%Y-%m-%dT%H:%M:%SZ"))
        response = self.client.post("/v1/errands", body, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return Errand.objects.get(errand_id=response.data["errand_id"])

    def test_waits_until_15_minutes_before_its_time(self):
        from . import drivers

        errand = self.book_for(timezone.now() + timedelta(hours=3))
        self.assertEqual(errand.status, "pending")  # paid, waiting for its time
        self.assertTrue(errand.payment_status)
        drivers.release_scheduled()
        self.assertEqual(Errand.objects.get(pk=errand.pk).status, "pending")

        Errand.objects.filter(pk=errand.pk).update(scheduled_at=timezone.now() + timedelta(minutes=10))
        drivers.release_scheduled()
        self.assertEqual(Errand.objects.get(pk=errand.pk).status, "broadcasted")

    def test_scheduled_soon_goes_to_drivers_now(self):
        errand = self.book_for(timezone.now() + timedelta(minutes=5))
        self.assertEqual(errand.status, "broadcasted")

    def test_cancelling_a_scheduled_delivery_refunds_it(self):
        errand = self.book_for(timezone.now() + timedelta(days=1))
        self.client.post(f"/v1/errands/{errand.errand_id}/cancel", format="json")
        self.assertEqual(balance_cents(self.business, "test"), 50000)


class MapDataTests(PublicApiTestCase):
    def test_route_line_and_driver_position_for_the_maps(self):
        errand_id = self.create_errand()["errand_id"]
        self.deliver(errand_id)
        public = self.client.get(f"/v1/errands/{errand_id}/public").data["data"]
        self.assertGreaterEqual(len(public["route_line"]), 2)
        self.assertEqual(public["route_line"][0], [float(PICKUP["lat"]), float(PICKUP["lng"])])
        self.assertEqual(public["route_line"][-1], [float(DROPOFF["lat"]), float(DROPOFF["lng"])])
        self.assertIsNotNone(public["delivered_at"])
        self.assertNotIn("delivery_code", public)

    def test_public_url_points_to_the_tracking_page(self):
        created = self.create_errand()
        self.assertTrue(created["tracking"]["public_url"].endswith(f"/track/{created['errand_id']}"))

    def test_point_along_a_path(self):
        from .routing import point_along

        lat, lng, heading = point_along([[42.0, -83.0], [42.0, -82.0]], 0.5)
        self.assertAlmostEqual(lng, -82.5, places=3)
        self.assertAlmostEqual(heading, 90, delta=1)


class DriverAppTests(AdminTestCase):
    def test_take_over_accept_and_drive_step_by_step(self):
        from .drivers import ensure_fleet

        errand_id = self.create_errand()["errand_id"]
        ensure_fleet()
        Driver.objects.exclude(driver_id="drv_003").update(online=False)  # only Marcus (scooter) is free
        self.as_admin()
        state = self.client.post("/v1/admin/driver-app/drv_003/take-over/", {"on": True}, format="json").data
        self.assertTrue(state["driver"]["takenOver"])

        # The offer waits for the app. Answer it first (tests run the job inline, so accept up front).
        with patch("public_api.drivers.wait_for_answer", return_value="accepted"):
            launch(Errand.objects.get(errand_id=errand_id))
        errand = Errand.objects.get(errand_id=errand_id)
        self.assertEqual(errand.status, "accepted")  # waiting for taps, not driving by itself

        expected = ["arrived", "picked_up", "in_transit", "arrived_dropoff", "delivered"]
        labels = []
        for status in expected:
            labels.append(self.client.get("/v1/admin/driver-app/drv_003/").data["job"]["nextAction"])
            response = self.client.post("/v1/admin/driver-app/drv_003/next/")
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(Errand.objects.get(errand_id=errand_id).status, status)
        self.assertEqual(labels, ["I'm at the pickup", "Picked up", "Start driving", "I'm at the door", "Delivered"])
        self.assertIsNone(self.client.get("/v1/admin/driver-app/drv_003/").data["job"])
        self.assertEqual(Driver.objects.get(driver_id="drv_003").current_job, "")
        self.assertEqual(self.client.post("/v1/admin/driver-app/drv_003/next/").status_code, 409)

    def test_hand_back_mid_job_carries_on_by_itself(self):
        from .drivers import ensure_fleet

        errand_id = self.create_errand()["errand_id"]
        ensure_fleet()
        Driver.objects.exclude(driver_id="drv_003").update(online=False)
        self.as_admin()
        self.client.post("/v1/admin/driver-app/drv_003/take-over/", {"on": True}, format="json")
        with patch("public_api.drivers.wait_for_answer", return_value="accepted"):
            launch(Errand.objects.get(errand_id=errand_id))
        self.client.post("/v1/admin/driver-app/drv_003/next/")  # at the pickup
        self.client.post("/v1/admin/driver-app/drv_003/take-over/", {"on": False}, format="json")
        self.assertEqual(Errand.objects.get(errand_id=errand_id).status, "delivered")
        driver = Driver.objects.get(driver_id="drv_003")
        self.assertEqual((driver.manual_driving, driver.auto_answer, driver.current_job), (False, True, ""))

    def test_next_needs_a_taken_over_driver(self):
        self.as_admin()
        self.assertEqual(len(self.client.get("/v1/admin/driver-app/").data), 6)
        self.assertEqual(self.client.post("/v1/admin/driver-app/drv_001/next/").status_code, 409)


class AdminWalletTests(AdminTestCase):
    def test_adjust_refund_and_list(self):
        errand_id = self.create_errand()["errand_id"]
        price = Errand.objects.get(errand_id=errand_id).charge_total_cents
        self.as_admin()
        business_id = str(self.business.pk)

        added = self.client.post("/v1/admin/wallet/adjust/", {"businessId": business_id, "environment": "live", "amount": 25, "reason": "Goodwill credit"}, format="json")
        self.assertEqual(added.status_code, 201, added.data)
        self.assertEqual(balance_cents(self.business, "live"), 2500)
        too_much = self.client.post("/v1/admin/wallet/adjust/", {"businessId": business_id, "environment": "live", "amount": -30, "reason": "Fix"}, format="json")
        self.assertEqual(too_much.status_code, 409)
        self.assertEqual(self.client.post("/v1/admin/wallet/adjust/", {"businessId": business_id, "environment": "live", "amount": 5, "reason": ""}, format="json").status_code, 400)

        listing = self.client.get(f"/v1/admin/wallet/transactions/?business={business_id}&environment=test").data
        charge = next(t for t in listing["rows"] if t["type"] == "charge")
        self.assertTrue(charge["refundable"])
        refunded = self.client.post(f"/v1/admin/wallet/transactions/{charge['id']}/refund/", {"reason": "Item arrived damaged"}, format="json")
        self.assertEqual(refunded.status_code, 201, refunded.data)
        self.assertEqual(balance_cents(self.business, "test"), 50000)
        self.assertEqual(self.client.post(f"/v1/admin/wallet/transactions/{charge['id']}/refund/", format="json").status_code, 409)
        self.assertEqual(Errand.objects.get(errand_id=errand_id).status, "broadcasted")  # a refund doesn't cancel

        overview = self.client.get("/v1/admin/wallet/").data
        totals = overview["totals"]
        self.assertEqual((totals["charge"], totals["refund"], totals["adjustment"]), (-price / 100, price / 100, 25))
        self.assertEqual(overview["walletsInUse"], 1)
        self.assertEqual(len(overview["recent"]), 3)  # the charge, the adjustment and the refund

    def test_business_list_search_filter_sort_and_pages(self):
        self.create_errand()  # Acme uses its test wallet
        for i in range(3):
            make_business(f"shop{i}@test.dev")
        self.as_admin()
        first = self.client.get("/v1/admin/wallet/businesses/?page_size=2").data
        self.assertEqual((first["total"], first["pages"], len(first["rows"])), (4, 2, 2))
        self.assertEqual(first["rows"][0]["email"], "acme@test.dev")  # most recent activity first
        self.assertEqual(len(self.client.get("/v1/admin/wallet/businesses/?page_size=2&page=2").data["rows"]), 2)
        self.assertEqual([r["email"] for r in self.client.get("/v1/admin/wallet/businesses/?filter=active").data["rows"]], ["acme@test.dev"])
        self.assertEqual(self.client.get("/v1/admin/wallet/businesses/?filter=unused").data["total"], 3)
        self.assertEqual(self.client.get("/v1/admin/wallet/businesses/?q=SHOP1").data["total"], 1)
        self.assertEqual(self.client.get("/v1/admin/wallet/businesses/?filter=low").data["total"], 0)
        fund(self.business, "test", 500)
        self.assertEqual(self.client.get("/v1/admin/wallet/businesses/?filter=low").data["rows"][0]["email"], "acme@test.dev")

    def test_business_detail_page(self):
        self.create_errand()
        self.as_admin()
        detail = self.client.get(f"/v1/admin/businesses/{self.business.pk}/").data
        self.assertEqual(detail["email"], "acme@test.dev")
        self.assertEqual(detail["deliveries"]["total"], 1)
        self.assertEqual(detail["deliveries"]["inProgress"], 1)
        self.assertEqual(detail["wallet"]["transactions"], 1)
        self.assertLess(detail["wallet"]["test"], 500)
        self.assertEqual(len(detail["keys"]), 1)
        self.assertEqual(detail["api"]["requests7d"], 2)  # the quote and the booking
        deliveries = self.client.get(f"/v1/admin/businesses/{self.business.pk}/deliveries/").data
        self.assertEqual(deliveries["total"], 1)
        self.assertEqual(deliveries["rows"][0]["paymentMethod"], "wallet")
        self.assertEqual(self.client.get("/v1/admin/businesses/nobody/").status_code, 404)

    def test_statements_as_pdf(self):
        self.create_errand()
        today = timezone.now().date().isoformat()
        self.as_admin()
        pdf = self.client.get(f"/v1/admin/wallet/statement/?business={self.business.pk}&environment=test&period=week&start={today}")
        self.assertEqual(pdf.status_code, 200)
        self.assertEqual(pdf["Content-Type"], "application/pdf")
        self.assertTrue(pdf.content.startswith(b"%PDF"))
        self.assertIn("attachment;", pdf["Content-Disposition"])

        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        mine = self.client.get(f"/v1/dashboard/wallet/statement/?environment=live&period=month&start={today}")
        self.assertTrue(mine.content.startswith(b"%PDF"))
        self.assertEqual(self.client.get("/v1/dashboard/wallet/statement/?period=year").status_code, 400)

    def test_statement_numbers(self):
        from datetime import date

        from .statements import period_range, statement_data

        self.create_errand()
        data = statement_data(self.business, "test", "month", timezone.now().date())
        self.assertEqual(data["opening"], 0)  # the test funding isn't a transaction
        self.assertEqual(data["closing"], data["rows"][-1].balance_after_cents)
        self.assertEqual(period_range("week", date(2026, 11, 12)), (date(2026, 11, 9), date(2026, 11, 16)))
        self.assertEqual(period_range("month", date(2026, 12, 31)), (date(2026, 12, 1), date(2027, 1, 1)))


class AdminApiUsageTests(AdminTestCase):
    def test_usage_by_day_business_and_endpoint(self):
        errand_id = self.create_errand()["errand_id"]
        self.client.get(f"/v1/errands/{errand_id}")
        self.client.get("/v1/errands/00000000-0000-0000-0000-000000000000")  # 404
        self.as_admin()
        usage = self.client.get("/v1/admin/api-usage/?days=7").data
        self.assertEqual(usage["totals"]["requests"], 4)
        self.assertEqual(usage["totals"]["errors"], 1)
        self.assertEqual(len(usage["daily"]), 7)
        self.assertEqual(usage["daily"][-1]["requests"], 4)
        self.assertEqual(usage["businesses"][0]["requests"], 4)
        names = [e["endpoint"] for e in usage["endpoints"]]
        self.assertIn("GET /v1/errands/{id}", names)
        self.assertEqual(next(e for e in usage["endpoints"] if e["endpoint"] == "GET /v1/errands/{id}")["requests"], 2)
        self.assertEqual(usage["errorCodes"][0]["code"], "errand_not_found")


class DashboardDeliveryTests(PublicApiTestCase):
    def as_dashboard(self, user):
        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(user)}")

    def test_deliveries_list_and_test_toggle(self):
        errand_id = self.client.post(
            "/v1/errands", booking(self.quote(), parcel={"size": "small", "quantity": 2, "description": "2 x Stoneware mug"}), format="json"
        ).data["errand_id"]
        self.as_dashboard(self.business)

        rows = self.client.get("/v1/dashboard/errands/?test=true").data
        self.assertEqual(rows[0]["id"], errand_id)
        self.assertEqual(rows[0]["items"], "2 x Stoneware mug")
        self.assertTrue(rows[0]["keyPrefix"].startswith("aer_test_"))
        self.assertEqual(rows[0]["paymentMethod"], "wallet")
        self.assertEqual(self.client.get("/v1/dashboard/errands/?test=false").data, [])  # test data hidden

        self.as_dashboard(make_business("other@test.dev"))
        self.assertEqual(self.client.get("/v1/dashboard/errands/").data, [])

    def test_notifications_from_booking_to_delivery(self):
        errand_id = self.create_errand()["errand_id"]
        self.as_dashboard(self.business)

        bell = self.client.get("/v1/dashboard/notifications/").data
        self.assertEqual(bell["unread"], 1)
        self.assertEqual(bell["items"][0]["title"], "New delivery booked")

        self.deliver(errand_id)
        titles = [n["title"] for n in self.client.get("/v1/dashboard/notifications/").data["items"]]
        self.assertEqual(titles[0], "Delivered")
        self.assertTrue(titles[1].startswith("Driver ") and "assigned (" in titles[1])

        self.client.post("/v1/dashboard/notifications/read/")
        self.assertEqual(self.client.get("/v1/dashboard/notifications/").data["unread"], 0)
        self.assertEqual(self.client.get("/v1/dashboard/notifications/?test=false").data["items"], [])

    def test_cancelled_delivery_shows_reason_and_refund(self):
        errand_id = self.create_errand()["errand_id"]
        self.client.post(f"/v1/errands/{errand_id}/cancel", {"reason": "Out of stock"}, format="json")
        self.as_dashboard(self.business)
        row = self.client.get("/v1/dashboard/errands/").data[0]
        self.assertEqual((row["status"], row["cancelReason"], row["refunded"]), ("cancelled", "Out of stock", True))
        titles = [n["title"] for n in self.client.get("/v1/dashboard/notifications/").data["items"]]
        self.assertTrue(any(t.startswith("Refunded $") for t in titles))


def fake_response(status_code):
    response = type("FakeResponse", (), {})()
    response.status_code = status_code
    return response


PUBLIC_ADDRESS = [(2, 1, 6, "", ("93.184.216.34", 443))]  # what a DNS lookup of a public site returns


@patch("public_api.webhooks.socket.getaddrinfo", return_value=PUBLIC_ADDRESS)
class WebhookTests(PublicApiTestCase):
    def add_endpoint(self, events=None):
        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        response = self.client.post("/v1/dashboard/webhooks/", {"url": "https://hooks.example.com/aerrand", "events": events or ["*"]}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.use(self.key)
        return response.data

    @patch("public_api.webhooks.requests.post", return_value=fake_response(200))
    def test_events_are_sent_signed(self, post, _dns):
        from .webhooks import signature_is_valid

        created = self.add_endpoint()
        self.assertTrue(created["secret"].startswith("aer_whsec_"))
        errand_id = self.create_errand()["errand_id"]
        self.deliver(errand_id)

        sent_types = [call.kwargs["headers"]["Aerrand-Event-Type"] for call in post.call_args_list]
        self.assertEqual(sent_types[0], "errand.payment_confirmed")
        self.assertEqual(sent_types[-1], "errand.delivered")
        last = post.call_args_list[-1].kwargs
        self.assertTrue(signature_is_valid(created["secret"], last["headers"]["Aerrand-Signature"], last["data"]))
        self.assertFalse(signature_is_valid("aer_whsec_wrong", last["headers"]["Aerrand-Signature"], last["data"]))
        self.assertEqual(WebhookAttempt.objects.filter(succeeded=True).count(), len(sent_types))

    @patch("public_api.webhooks.requests.post", return_value=fake_response(200))
    def test_endpoint_only_gets_the_events_it_asked_for(self, post, _dns):
        self.add_endpoint(events=["errand.delivered"])
        errand_id = self.create_errand()["errand_id"]
        self.deliver(errand_id)
        self.assertEqual([c.kwargs["headers"]["Aerrand-Event-Type"] for c in post.call_args_list], ["errand.delivered"])

    @patch("public_api.webhooks.requests.post", return_value=fake_response(500))
    def test_failed_send_is_retried_on_schedule(self, post, _dns):
        from .webhooks import retry_due_webhooks

        self.add_endpoint(events=["errand.payment_confirmed"])
        self.create_errand()
        first = WebhookAttempt.objects.get()
        self.assertFalse(first.succeeded)
        self.assertAlmostEqual(first.next_retry_at, timezone.now() + timedelta(minutes=1), delta=timedelta(seconds=30))

        self.assertEqual(retry_due_webhooks(), 0)  # not due yet
        for expected_attempt in range(2, 8):  # 6 retries
            WebhookAttempt.objects.filter(next_retry_at__isnull=False).update(next_retry_at=timezone.now() - timedelta(seconds=1))
            self.assertEqual(retry_due_webhooks(), 1)
            self.assertEqual(WebhookAttempt.objects.order_by("-attempt").first().attempt, expected_attempt)
        self.assertFalse(WebhookAttempt.objects.filter(next_retry_at__isnull=False).exists())  # gave up after 24 h

    @patch("public_api.webhooks.requests.post", return_value=fake_response(200))
    def test_send_history_and_resend(self, post, _dns):
        from accounts.tokens import make_token

        created = self.add_endpoint()
        self.create_errand()
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        history = self.client.get(f"/v1/dashboard/webhooks/{created['endpoint']['id']}/deliveries/").data
        self.assertEqual(history[0]["type"], "errand.payment_confirmed")
        self.assertEqual(history[0]["status"], 200)

        resent = self.client.post(f"/v1/dashboard/webhooks/attempts/{history[0]['id']}/resend/").data
        self.assertEqual(resent["attempt"], 2)
        self.assertEqual(resent["eventId"], history[0]["eventId"])
        test = self.client.post(f"/v1/dashboard/webhooks/{created['endpoint']['id']}/test/").data
        self.assertEqual(test["type"], "webhook.test")
        self.assertNotIn("secret", str(self.client.get("/v1/dashboard/webhooks/").data))

    def test_unsafe_urls_are_refused(self, dns):
        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        self.assertEqual(self.client.post("/v1/dashboard/webhooks/", {"url": "http://hooks.example.com/x"}, format="json").status_code, 400)
        dns.return_value = [(2, 1, 6, "", ("10.0.0.5", 443))]  # a private network address
        self.assertEqual(self.client.post("/v1/dashboard/webhooks/", {"url": "https://internal.example.com/x"}, format="json").status_code, 400)


class ApiLogFilterTests(PublicApiTestCase):
    def test_filters(self):
        from accounts.tokens import make_token

        self.client.get("/v1/service-areas")  # 200 with the first key
        second = make_key(self.business, scopes=["quotes:read"], name="Second")
        self.use(second)
        self.client.post("/v1/errands", booking("qt_x"), format="json")  # 403 with the second key

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        logs = lambda query="": self.client.get(f"/v1/api-logs/?{query}").data  # noqa: E731
        self.assertEqual(len(logs()), 2)
        self.assertEqual([row["status"] for row in logs("errors=true")], [403])
        self.assertEqual([row["status"] for row in logs(f"key={self.key[:15]}")], [200])

        today = timezone.now()
        self.assertEqual(len(logs(f"from={(today - timedelta(hours=1)).isoformat().replace('+', '%2B')}")), 2)
        self.assertEqual(logs(f"from={(today + timedelta(hours=1)).isoformat().replace('+', '%2B')}"), [])


class RoadDistanceTests(TestCase):
    """routing.road_km asks OSRM, and falls back to a straight line when OSRM can't answer."""

    POINTS = [{"lat": 42.3149, "lng": -83.0364}, {"lat": 42.3201, "lng": -83.0187}]

    @override_settings(ROAD_DISTANCE_ENABLED=True)
    @patch("public_api.routing.requests.get")
    def test_uses_osrm_driving_distance(self, get):
        from .routing import road_km

        get.return_value.json.return_value = {"code": "Ok", "routes": [{"distance": 2345.0}]}
        self.assertAlmostEqual(road_km(self.POINTS), 2.345)
        self.assertIn("/route/v1/driving/-83.0364,42.3149;-83.0187,42.3201", get.call_args.args[0])

    @override_settings(ROAD_DISTANCE_ENABLED=True)
    @patch("public_api.routing.requests.get", side_effect=__import__("requests").ConnectionError())
    def test_falls_back_to_straight_line_when_osrm_is_down(self, _get):
        from .routing import road_km, straight_line_km

        with self.assertLogs("public_api.routing", level="WARNING") as logs:
            km = road_km(self.POINTS)
        self.assertAlmostEqual(km, straight_line_km(42.3149, -83.0364, 42.3201, -83.0187))
        self.assertIn("Using straight-line distance", logs.output[0])


class AdminBusinessTests(PublicApiTestCase):
    def as_admin(self):
        from accounts.admin_api import make_admin_token
        from accounts.models import AerrandAdmin

        admin, _ = AerrandAdmin.objects.get_or_create(username="ops", defaults={"password": "admin-pass-123"})
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_admin_token(admin)}")

    def test_businesses_list_and_suspend(self):
        self.create_errand()
        self.as_admin()
        row = next(b for b in self.client.get("/v1/admin/businesses/").data if b["email"] == "acme@test.dev")
        self.assertEqual(row["status"], "approved")
        self.assertEqual(row["activeKeys"], 1)
        self.assertEqual(row["deliveries"], 1)
        self.assertIsNotNone(row["lastApiUse"])

        suspended = self.client.post(f"/v1/admin/businesses/{row['id']}/suspend/").data
        self.assertEqual(suspended["status"], "suspended")
        self.use(self.key)
        blocked = self.client.get("/v1/service-areas")
        self.assertEqual(blocked.status_code, 412)
        self.assertEqual(blocked.data["error"]["code"], "business_not_approved")
        self.assertIn("suspended", blocked.data["error"]["message"])

        self.as_admin()
        self.assertEqual(self.client.post(f"/v1/admin/businesses/{row['id']}/unsuspend/").data["status"], "approved")
        self.use(self.key)
        self.assertEqual(self.client.get("/v1/service-areas").status_code, 200)

    def test_overview_counts_today(self):
        self.create_errand()
        self.as_admin()
        overview = self.client.get("/v1/admin/overview/").data
        self.assertEqual(overview["deliveriesToday"], 1)
        self.assertGreaterEqual(overview["apiCallsToday"], 2)  # the quote and the booking
        self.assertEqual(overview["failedWebhooksToday"], 0)

    def test_business_token_cannot_use_admin_endpoints(self):
        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        self.assertEqual(self.client.get("/v1/admin/businesses/").status_code, 401)


@override_settings(DEMO_MODE=True)
class ShowcaseTests(APITestCase):
    def setUp(self):
        # Tests run with DEBUG off, which refuses the test server's http:// receiver URL. Skip that check here.
        url_check = patch("public_api.webhooks.url_problem", return_value=None)
        url_check.start()
        self.addCleanup(url_check.stop)

    def route_webhooks_to_this_server(self, url, data, headers, **kwargs):
        """Instead of the internet: deliver the webhook to our own test receiver."""
        path = url.split("testserver", 1)[1]
        extra = {f"HTTP_{name.upper().replace('-', '_')}": value for name, value in headers.items() if name.startswith("Aerrand")}
        return Client().post(path, data, content_type="application/json", **extra)

    def run_step(self, number):
        response = self.client.post("/v1/showcase/step/", {"step": number}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_full_demo_then_reset(self):
        with patch("public_api.webhooks.requests.post", side_effect=self.route_webhooks_to_this_server), patch(
            "public_api.drivers.random.randint", return_value=1  # every driver accepts
        ):
            for number in range(1, 6):
                result = self.run_step(number)
                self.assertTrue(result["done"])
                self.assertTrue(result["calls"])
            last = self.run_step(6)

        self.assertTrue(last["done"])
        self.assertTrue(last["calls"][0]["response"]["signature_valid"])
        self.assertEqual(last["calls"][0]["request"]["body"]["type"], "errand.delivered")

        state = self.client.get("/v1/showcase/state/").data
        self.assertEqual(state["delivery"]["status"], "delivered")
        self.assertEqual(state["notifications"][0]["title"], "Delivered")
        self.assertTrue(all(w["signatureValid"] for w in state["webhooks"]))
        self.assertTrue(state["logs"])

        shown = str([self.run_step(n)["calls"] for n in (6,)])
        self.assertNotIn("aer_whsec_", shown.replace("aer_whsec_••••", ""))  # secrets are masked

        self.client.post("/v1/showcase/reset/")
        self.assertFalse(User.objects.filter(username="showcase-demo@aerrand.dev").exists())
        self.assertEqual(Errand.objects.count(), 0)

    def test_secrets_are_masked_in_step_2(self):
        self.run_step(1)
        calls = self.run_step(2)["calls"]
        self.assertIn("••••", calls[0]["response"]["secret"])
        self.assertIn("••••", calls[1]["response"]["secret"])
        self.assertNotIn("Bearer ey", str(calls))  # the dashboard login token isn't shown

    @override_settings(DEMO_MODE=False)
    def test_showcase_is_off_without_demo_mode(self):
        self.assertEqual(self.client.get("/v1/showcase/state/").status_code, 404)
        self.assertEqual(self.client.post("/v1/showcase/step/", {"step": 1}, format="json").status_code, 404)

    def test_demo_key_stops_working_when_demo_mode_is_off(self):
        from public_api.models import ShowcaseRun
        from public_api.webhooks import decrypt

        self.run_step(1)
        self.run_step(2)
        key = decrypt(ShowcaseRun.objects.get().key_encrypted)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {key}")
        self.assertEqual(self.client.get("/v1/service-areas").status_code, 200)
        with override_settings(DEMO_MODE=False):
            self.assertEqual(self.client.get("/v1/service-areas").status_code, 401)


class PricingSpecTests(PublicApiTestCase):
    """Aerrand Pricing Engine Specification v2.0."""

    def route(self, stops, km):
        """Quote a route with the driving distance fixed at `km`. stops = one parcels dict per stop."""
        body = {"pickup": PICKUP, "stops": [{**DROPOFF, "parcels": parcels} for parcels in stops]}
        with patch("public_api.pricing.road_km", return_value=km):
            response = self.client.post("/v1/quotes", body, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_worked_example_from_the_spec(self):
        # Section 4.6: 4 stops, 16 km, one Medium parcel per stop.
        q = self.route([{"medium": 1}] * 4, 16)
        self.assertEqual((q["dropBaseTotal"], q["distanceCharge"], q["sizeAddOnTotal"], q["handlingTotal"]), (18.5, 16.25, 8.0, 0.0))
        self.assertEqual((q["routePrice"], q["hst"], q["chargeTotal"], q["amount_cents"]), (42.75, 5.56, 48.31, 4831))

    def test_first_3_km_are_free(self):
        self.assertEqual(self.route([{"small": 1}], 2.5)["routePrice"], 8.0)  # just the trip base
        self.assertEqual(self.route([{"small": 1}], 5)["distanceCharge"], 2.5)  # (5 - 3) x $1.25

    def test_size_add_ons_and_handling_per_stop(self):
        # Stop 1: 6 parcels, 2 past the 4 included = $1.00. Stop 2: 4 parcels, none extra.
        q = self.route([{"small": 5, "large": 1}, {"medium": 2, "xl": 1, "small": 1}], 3)
        self.assertEqual(q["handlingTotal"], 1.0)
        self.assertEqual(q["sizeAddOnTotal"], 18 + 2 * 2 + 35)
        self.assertEqual(q["routePrice"], 8 + 3.5 + 57 + 1)

    def test_two_bulky_parcels_need_a_cargo_vehicle(self):
        one = self.route([{"large": 1}], 4)
        self.assertFalse(one["requiresCargoVehicle"])
        two = self.route([{"large": 1}, {"xl": 1}], 4)  # counted across the whole route
        self.assertTrue(two["requiresCargoVehicle"])
        self.assertEqual(two["recommendedVehicle"], "van")
        fits = {o["vehicle"]: o["fits"] for o in two["vehicleOptions"]}
        self.assertEqual(fits, {"scooter": False, "car": False, "van": True, "truck": True})

    def test_bulky_booking_in_a_car_is_refused_and_defaults_to_a_van(self):
        quote_id = self.route([{"large": 2}], 4)["quote_id"]  # 4 cargo units: a car has room, but it's bulky
        response = self.client.post("/v1/errands", booking(quote_id, vehicle_type="car"), format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("cargo vehicle", response.data["error"]["details"]["vehicle_type"][0])

        response = self.client.post("/v1/errands", booking(quote_id), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["vehicle_type"], "van")

    def test_car_is_refused_for_a_bulky_route_quote(self):
        body = {"pickup": PICKUP, "stops": [{**DROPOFF, "parcels": {"large": 2}}], "vehicle_type": "car"}
        response = self.client.post("/v1/quotes", body, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("cargo vehicle", response.data["error"]["details"]["vehicle_type"][0])

    def test_booking_saves_the_aerrander_payout(self):
        q = self.route([{"medium": 1}], 16)  # $8 + $16.25 + $2 = $26.25
        with patch("public_api.pricing.road_km", return_value=16):
            response = self.client.post("/v1/errands", booking(q["quote_id"]), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        errand = Errand.objects.get(errand_id=response.data["errand_id"])
        # MAX(67% x $26.25 = $17.59, $3.25 + $0.80 x 16 = $16.05)
        self.assertEqual(errand.aerrander_payout_cents, 1759)
        self.assertNotIn("payout", str(response.data))  # the business never sees the driver's pay

    def test_parcel_quote_uses_the_same_formula_with_no_time_charge(self):
        body = {"pickup": PICKUP, "dropoff": DROPOFF, "size": "large", "scheduled_at": "2026-12-01T22:30:00Z"}
        with patch("public_api.pricing.road_km", return_value=7):
            q = self.client.post("/v1/quotes", body, format="json").data
        self.assertEqual(q["deliveryFee"], 8 + 5 + 18)  # trip base + (7 - 3) x $1.25 + Large
        self.assertEqual(q["breakdown"]["nightSurcharge"], 0.0)
        self.assertEqual(q["hst"], 4.03)


class AdminPricingTests(PublicApiTestCase):
    def as_admin(self):
        from accounts.admin_api import make_admin_token
        from accounts.models import AerrandAdmin

        admin, _ = AerrandAdmin.objects.get_or_create(username="ops", defaults={"password": "admin-pass-123", "full_name": "Ops"})
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_admin_token(admin)}")

    def quote_total(self):
        self.use(self.key)
        body = {"pickup": PICKUP, "stops": [{**DROPOFF, "parcels": {"medium": 1}}] * 4}
        with patch("public_api.pricing.road_km", return_value=16):
            return self.client.post("/v1/quotes", body, format="json").data["chargeTotal"]

    def test_admin_changes_prices_without_a_deploy(self):
        self.as_admin()
        page = self.client.get("/v1/admin/pricing/").data
        self.assertEqual(page["example"]["chargeTotal"], 48.31)
        self.assertEqual(page["example"]["aerranderPayout"], 28.64)
        self.assertEqual(len(page["settings"]), 16)

        changed = self.client.patch("/v1/admin/pricing/", {"values": {"per_km_rate": "1.50"}}, format="json").data
        self.assertTrue(next(s for s in changed["settings"] if s["key"] == "per_km_rate")["changed"])
        self.assertEqual(changed["updatedBy"], "Ops")
        # 13 km x $1.50 = $19.50 instead of $16.25: route $46.00, HST $5.98
        self.assertEqual(self.quote_total(), 51.98)

        self.as_admin()
        self.client.patch("/v1/admin/pricing/", {"reset": True}, format="json")
        self.assertEqual(self.quote_total(), 48.31)

    def test_bad_values_are_refused(self):
        self.as_admin()
        for values in ({"per_km_rate": "abc"}, {"hst_rate": 2}, {"stop_cap": 2.5}, {"stop_cap": 9}, {"nope": 1}):
            with self.subTest(values):
                self.assertEqual(self.client.patch("/v1/admin/pricing/", {"values": values}, format="json").status_code, 400)

    def test_lower_stop_cap_is_enforced(self):
        self.as_admin()
        self.client.patch("/v1/admin/pricing/", {"values": {"stop_cap": 2}}, format="json")
        self.use(self.key)
        body = {"pickup": PICKUP, "stops": [{**DROPOFF, "parcels": {"small": 1}}] * 3}
        response = self.client.post("/v1/quotes", body, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["error"]["details"]["stops"], ["Send 1 to 2 stops."])

    def test_only_admins_see_prices(self):
        self.assertIn(self.client.get("/v1/admin/pricing/").status_code, (401, 403))


def intent(status, intent_id="pi_test_1", error=None, last4="4242"):
    """A real stripe PaymentIntent object (not a dict), built from data instead of asking Stripe."""
    import stripe

    return stripe.PaymentIntent.construct_from(
        {
            "id": intent_id,
            "object": "payment_intent",
            "status": status,
            "client_secret": f"{intent_id}_secret_abc",
            "last_payment_error": error,
            "payment_method": {"id": "pm_1", "object": "payment_method", "card": {"brand": "visa", "last4": last4}},
        },
        "sk_test_x",
    )


@override_settings(STRIPE_SECRET_KEY="sk_test_x", STRIPE_PUBLISHABLE_KEY="pk_test_x", STRIPE_WEBHOOK_SECRET="whsec_x")
class CardTopUpTests(PublicApiTestCase):
    """Wallet top-ups by card (card_payments.py). Stripe itself is replaced by fakes."""

    def setUp(self):
        super().setUp()
        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")

    def start(self, amount=50, environment="live"):
        with patch("public_api.card_payments.stripe.PaymentIntent.create", return_value=intent("requires_payment_method")) as create:
            response = self.client.post("/v1/dashboard/wallet/top-up/", {"amount": amount, "environment": environment}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return response.data, create

    def action(self, top_up_id, action, stripe_answer, **body):
        with patch("public_api.card_payments.stripe.PaymentIntent.retrieve", return_value=stripe_answer):
            return self.client.post(f"/v1/dashboard/wallet/top-ups/{top_up_id}/{action}/", body, format="json")

    def kinds(self, top_up_id):
        return [e["kind"] for e in self.client.get(f"/v1/dashboard/wallet/top-ups/{top_up_id}/").data["events"]]

    def later(self, stripe_answer):
        """Pretend 6 minutes have passed, with Stripe answering stripe_answer."""
        when = timezone.now() + timedelta(minutes=6)
        return (
            patch("public_api.card_payments.timezone.now", return_value=when),
            patch("public_api.views_wallet.timezone.now", return_value=when),
            patch("public_api.card_payments.stripe.PaymentIntent.retrieve", return_value=stripe_answer),
            patch("public_api.card_payments.stripe.PaymentIntent.cancel"),
        )

    def test_start_makes_a_stripe_payment_for_the_amount_set_by_the_server(self):
        data, create = self.start(50)
        self.assertEqual(data["mode"], "card")
        self.assertEqual(data["publishableKey"], "pk_test_x")
        self.assertEqual(data["clientSecret"], "pi_test_1_secret_abc")
        self.assertEqual(create.call_args.kwargs["amount"], 5000)
        self.assertEqual(create.call_args.kwargs["currency"], "cad")
        expires = timezone.datetime.fromisoformat(data["topUp"]["expiresAt"].replace("Z", "+00:00"))
        self.assertAlmostEqual((expires - timezone.now()).total_seconds(), 300, delta=10)  # 5 minutes

    def test_paid_card_adds_the_money_once_and_logs_the_card(self):
        top_up = self.start(50)[0]["topUp"]
        paid = self.action(top_up["id"], "confirm", intent("succeeded")).data
        self.action(top_up["id"], "confirm", intent("succeeded"))  # asked twice: still added once
        self.assertEqual((paid["status"], paid["card"]), ("paid", "Visa •••• 4242"))
        self.assertEqual(balance_cents(self.business, "live"), 5000)
        self.assertEqual(WalletTransaction.objects.filter(kind="topup").count(), 1)
        self.assertEqual(WalletTransaction.objects.get(kind="topup").description, "Top-up · Visa •••• 4242")
        self.assertEqual(self.kinds(top_up["id"]), ["created", "intent_created", "paid"])

    def test_declined_card_is_logged_and_can_try_again(self):
        top_up = self.start()[0]["topUp"]
        declined = intent("requires_payment_method", error={"message": "Your card has insufficient funds.", "decline_code": "insufficient_funds"})
        data = self.action(top_up["id"], "confirm", declined).data
        self.assertEqual((data["status"], data["failureReason"]), ("pending", "Your card has insufficient funds."))
        self.assertIn("Card declined (insufficient_funds)", data["events"][-1]["text"])
        self.assertEqual(balance_cents(self.business, "live"), 0)
        self.assertEqual(self.action(top_up["id"], "confirm", intent("succeeded")).data["status"], "paid")

    def test_unpaid_top_up_expires_after_5_minutes(self):
        top_up = self.start()[0]["topUp"]
        now_a, now_b, retrieve, cancel = self.later(intent("requires_payment_method"))
        with now_a, now_b, retrieve, cancel as cancelled:
            data = self.client.get(f"/v1/dashboard/wallet/top-ups/{top_up['id']}/").data
        self.assertEqual(data["status"], "expired")
        cancelled.assert_called_once()  # so it can't be paid later
        self.assertIn("Not paid within 5 minutes", data["events"][-1]["text"])
        self.assertEqual(self.action(top_up["id"], "confirm", intent("requires_payment_method")).data["status"], "expired")

    def test_paid_at_the_last_second_is_still_added(self):
        top_up = self.start()[0]["topUp"]
        now_a, now_b, retrieve, cancel = self.later(intent("succeeded"))
        with now_a, now_b, retrieve, cancel as cancelled:
            data = self.client.get(f"/v1/dashboard/wallet/top-ups/{top_up['id']}/").data
        self.assertEqual(data["status"], "paid")
        cancelled.assert_not_called()
        self.assertEqual(balance_cents(self.business, "live"), 5000)

    def test_closing_the_window_cancels_at_stripe(self):
        top_up = self.start()[0]["topUp"]
        with patch("public_api.card_payments.stripe.PaymentIntent.cancel") as cancel:
            data = self.client.post(f"/v1/dashboard/wallet/top-ups/{top_up['id']}/cancel/").data
        cancel.assert_called_once_with("pi_test_1")
        self.assertEqual(data["status"], "cancelled")

    def test_browser_can_only_add_known_steps_to_the_log(self):
        top_up = self.start()[0]["topUp"]
        url = f"/v1/dashboard/wallet/top-ups/{top_up['id']}/log/"
        self.assertEqual(self.client.post(url, {"kind": "card_submitted"}, format="json").status_code, 200)
        self.assertEqual(self.client.post(url, {"kind": "paid"}, format="json").status_code, 400)  # can't claim it's paid
        self.assertEqual(balance_cents(self.business, "live"), 0)
        events = self.client.get(f"/v1/dashboard/wallet/top-ups/{top_up['id']}/").data["events"]
        self.assertEqual((events[-1]["kind"], events[-1]["source"]), ("card_submitted", "browser"))

    def test_other_businesses_cannot_see_a_top_up(self):
        top_up = self.start()[0]["topUp"]
        from accounts.tokens import make_token

        other = make_business("other@test.dev")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(other)}")
        self.assertEqual(self.client.get(f"/v1/dashboard/wallet/top-ups/{top_up['id']}/").status_code, 404)

    def test_signed_stripe_webhook_adds_the_money_once(self):
        top_up = self.start()[0]["topUp"]
        event = {"id": "evt_1", "type": "payment_intent.succeeded", "data": {"object": {"id": "pi_test_1"}}}
        with patch("public_api.card_payments.stripe.Webhook.construct_event", return_value=event), \
                patch("public_api.card_payments.stripe.PaymentIntent.retrieve", return_value=intent("succeeded")):
            for _ in range(2):  # Stripe may send the same event twice
                response = Client().post("/v1/stripe/webhook/", b"{}", content_type="application/json", HTTP_STRIPE_SIGNATURE="t=1,v1=x")
                self.assertEqual(response.status_code, 200)
        self.assertEqual(balance_cents(self.business, "live"), 5000)
        self.assertEqual(self.kinds(top_up["id"]).count("webhook"), 1)

    def test_webhook_with_a_bad_signature_is_refused(self):
        self.start()
        body = b'{"type": "payment_intent.succeeded"}'
        response = Client().post("/v1/stripe/webhook/", body, content_type="application/json", HTTP_STRIPE_SIGNATURE="t=1,v1=fake")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(balance_cents(self.business, "live"), 0)

    def test_admin_sees_every_card_payment(self):
        top_up = self.start()[0]["topUp"]
        self.action(top_up["id"], "confirm", intent("succeeded"))
        from accounts.admin_api import make_admin_token
        from accounts.models import AerrandAdmin

        admin, _ = AerrandAdmin.objects.get_or_create(username="ops", defaults={"password": "admin-pass-123"})
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_admin_token(admin)}")
        page = self.client.get("/v1/admin/card-payments/").data
        self.assertEqual((page["total"], page["counts"]["paid"], page["paidTotal"]), (1, 1, 50.0))
        self.assertEqual(page["rows"][0]["stripeUrl"], "https://dashboard.stripe.com/test/payments/pi_test_1")
        detail = self.client.get(f"/v1/admin/card-payments/{top_up['id']}/").data
        self.assertEqual(detail["events"][-1]["kind"], "paid")


@override_settings(STRIPE_SECRET_KEY="", STRIPE_PUBLISHABLE_KEY="")
class TestPageTopUpTests(PublicApiTestCase):
    """Without Stripe keys, top-ups keep using the fake test payment page (with the same 5-minute window)."""

    def test_without_stripe_keys_the_test_page_is_used(self):
        from accounts.tokens import make_token

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        data = self.client.post("/v1/dashboard/wallet/top-up/", {"amount": 50, "environment": "live"}, format="json").data
        self.assertEqual(data["mode"], "test")
        self.assertTrue(data["checkoutUrl"].startswith("/v1/test-payments/top-up/"))
