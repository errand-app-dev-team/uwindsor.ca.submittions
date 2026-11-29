"""Admin endpoints for deliveries and payments (Aerrand admin page, /admin in the frontend).

Every view needs an admin token from aerrand_admins (AdminView).
"""

import re
import uuid
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone
from rest_framework import exceptions
from rest_framework.response import Response

from accounts.admin_api import AdminView
from accounts.models import AerrandUser, BusinessVerification
from developer.models import ApiKey, ApiRequestLog

from . import drivers, lifecycle, wallet
from .models import Driver, DriverOffer, Errand, WebhookAttempt
from .shapes import iso, money_text
from .webhooks import RETRY_DELAYS


def business_name(errand):
    profile = getattr(errand.business, "aerrand_user", None)
    return profile.business_name if profile else errand.business.email


def payment_row(errand, stops):
    return {
        "errand_id": str(errand.errand_id),
        "business": business_name(errand),
        "reference": errand.reference or None,
        "dropoff": errand.dropoff.get("label"),
        "stops": stops,
        "total": money_text(errand.charge_total_cents),
        "method": errand.payment_method,
        "test_mode": errand.test_mode,
        "created_at": iso(errand.created_at),
    }


class UnpaidInvoicesView(AdminView):
    """GET /v1/admin/payments/: bookings paid by invoice that aren't paid yet. One row per payment."""

    def get(self, request):
        unpaid = Errand.objects.filter(payment_method="invoice", payment_status=False, status="pending_payment")
        rows = []
        seen_batches = set()
        for errand in unpaid.select_related("business").order_by("-created_at"):
            if errand.batch_id:
                if errand.batch_id in seen_batches:
                    continue  # one row for a whole route
                seen_batches.add(errand.batch_id)
            rows.append(payment_row(errand, errand.batch_size or 1))
        return Response(rows)


class MarkPaidView(AdminView):
    """POST /v1/admin/payments/<errand_id>/mark-paid/: the invoice was paid, so release the booking."""

    def post(self, request, errand_id):
        try:
            errand = Errand.objects.get(errand_id=uuid.UUID(str(errand_id)))
        except (Errand.DoesNotExist, ValueError):
            raise exceptions.NotFound("That booking no longer exists.")
        if errand.payment_status or errand.status != "pending_payment":
            return Response({"detail": "This booking is already paid or cancelled."}, status=409)

        lifecycle.mark_paid(lifecycle.errands_paid_together(errand), reference=f"invoice_paid:{request.user.username}")
        return Response(payment_row(errand, errand.batch_size or 1))


# ---------------------------------------------------------------------------
# Businesses and overview
# ---------------------------------------------------------------------------

LOCAL_TIME = ZoneInfo("America/Toronto")  # "today" means today in Windsor


def start_of_today():
    now = timezone.now().astimezone(LOCAL_TIME)
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def business_row(profile):
    user = profile.user
    keys = ApiKey.objects.filter(owner=user)
    last_used = keys.exclude(last_used_at=None).order_by("-last_used_at").values_list("last_used_at", flat=True).first()
    return {
        "id": str(user.pk),
        "name": profile.full_name,
        "business": profile.business_name,
        "email": profile.email,
        "status": profile.approval_status,  # pending, approved, rejected or suspended
        "activeKeys": keys.filter(status="active").count(),
        "deliveries": Errand.objects.filter(business=user).count(),
        "liveBalance": wallet.balance_cents(user, "live") / 100,
        "testBalance": wallet.balance_cents(user, "test") / 100,
        "lastApiUse": iso(last_used),
        "joinedAt": iso(profile.created_at),
    }


class BusinessListView(AdminView):
    """GET /v1/admin/businesses/: every business, newest first."""

    def get(self, request):
        profiles = AerrandUser.objects.select_related("user").order_by("-created_at")
        return Response([business_row(p) for p in profiles])


class BusinessSuspendView(AdminView):
    """POST /v1/admin/businesses/<id>/suspend/ or /unsuspend/.

    A suspended business gets 412 business_not_approved on every API call until it's unsuspended.
    """

    def post(self, request, user_id, action):
        try:
            profile = AerrandUser.objects.filter(user_id=user_id).select_related("user").first()
        except (DjangoValidationError, ValueError, TypeError):  # not a valid id
            profile = None
        if profile is None:
            raise exceptions.NotFound("That business no longer exists.")
        if action == "suspend":
            if profile.approval_status != "approved":
                return Response({"detail": "Only approved businesses can be suspended."}, status=409)
            profile.approval_status = "suspended"
        elif action == "unsuspend":
            if profile.approval_status != "suspended":
                return Response({"detail": "This business isn't suspended."}, status=409)
            profile.approval_status = "approved"
        else:
            raise exceptions.NotFound()
        profile.save()
        from emails import sender

        sender.to_business(f"business_{action}ed", profile.user, {"business": profile.business_name})
        return Response(business_row(profile))


class AdminOverviewView(AdminView):
    """GET /v1/admin/overview/: today's numbers for the admin Overview page."""

    def get(self, request):
        today = start_of_today()
        deliveries = Errand.objects.filter(created_at__gte=today)
        failed = WebhookAttempt.objects.filter(created_at__gte=today, succeeded=False)
        return Response(
            {
                "pendingApprovals": BusinessVerification.objects.filter(status="pending").count(),
                "deliveriesToday": deliveries.count(),
                "liveDeliveriesToday": deliveries.filter(test_mode=False).count(),
                "apiCallsToday": ApiRequestLog.objects.filter(created_at__gte=today).count(),
                "apiErrorsToday": ApiRequestLog.objects.filter(created_at__gte=today, status_code__gte=400).count(),
                "failedWebhooksToday": failed.count(),
                # Failed and out of retries: someone should look at these endpoints.
                "webhooksGivenUp": failed.filter(next_retry_at=None, attempt__gt=len(RETRY_DELAYS)).count(),
                "suspendedBusinesses": AerrandUser.objects.filter(approval_status="suspended").count(),
            }
        )


# ---------------------------------------------------------------------------
# Fake drivers (drivers.py)
# ---------------------------------------------------------------------------


def offer_row(offer):
    return {
        "id": str(offer.pk),
        "driverId": offer.driver.driver_id,
        "driverName": offer.driver.name,
        "status": offer.status,  # pending, accepted, rejected, expired or withdrawn
        "answeredBy": offer.answered_by or None,
        "expiresAt": iso(offer.expires_at),
        "answeredAt": iso(offer.answered_at),
        "createdAt": iso(offer.created_at),
        **offer.summary,  # business, reference, pickup, dropoff, stops, vehicleType, total, testMode
    }


def driver_row(driver, pending_by_driver):
    job = None
    if driver.current_job:
        errand = Errand.objects.filter(dispatching=True, driver_id=driver.driver_id).order_by("batch_index").first()
        if errand:
            job = {
                "reference": errand.reference or None,
                "status": errand.status,
                "dropoff": errand.dropoff.get("label"),
                "stops": errand.batch_size or 1,
                "business": business_name(errand),
            }
    if not driver.online:
        state = "offline"
    elif driver.current_job:
        state = "busy"
    elif driver.pk in pending_by_driver:
        state = "offered"
    else:
        state = "available"
    return {
        "id": driver.driver_id,
        "name": driver.name,
        "phone": driver.phone,
        "rating": driver.rating,
        "vehicleType": driver.vehicle_type,
        "vehicleModel": driver.vehicle_model,
        "plate": driver.plate_number,
        "totalDeliveries": driver.total_deliveries,
        "online": driver.online,
        "autoAnswer": driver.auto_answer,
        "acceptChance": driver.accept_chance,
        "state": state,
        "job": job,
    }


class DriverListView(AdminView):
    """GET /v1/admin/drivers/: every fake driver, the offers waiting for an answer, and the latest answers."""

    def get(self, request):
        drivers.ensure_fleet()
        drivers.check_jobs()
        offers = DriverOffer.objects.select_related("driver")
        pending = list(offers.filter(status="pending").order_by("created_at"))
        pending_by_driver = {o.driver_id for o in pending}
        return Response(
            {
                "drivers": [driver_row(d, pending_by_driver) for d in Driver.objects.order_by("driver_id")],
                "pendingOffers": [offer_row(o) for o in pending],
                "recentOffers": [offer_row(o) for o in offers.exclude(status="pending").order_by("-created_at")[:15]],
            }
        )


class DriverUpdateView(AdminView):
    """PATCH /v1/admin/drivers/<driver_id>/  {"online": true, "autoAnswer": false, "acceptChance": 80}"""

    def patch(self, request, driver_id):
        driver = Driver.objects.filter(driver_id=driver_id).first()
        if driver is None:
            raise exceptions.NotFound("That driver doesn't exist.")
        body = request.data if isinstance(request.data, dict) else {}
        if isinstance(body.get("online"), bool):
            driver.online = body["online"]
        if isinstance(body.get("autoAnswer"), bool):
            driver.auto_answer = body["autoAnswer"]
        if "acceptChance" in body:
            chance = body["acceptChance"]
            if not isinstance(chance, int) or isinstance(chance, bool) or not 0 <= chance <= 100:
                return Response({"detail": "acceptChance must be a whole number from 0 to 100."}, status=400)
            driver.accept_chance = chance
        driver.save()
        pending = set(DriverOffer.objects.filter(status="pending").values_list("driver_id", flat=True))
        return Response(driver_row(driver, pending))


class OfferAnswerView(AdminView):
    """POST /v1/admin/driver-offers/<offer_id>/accept/ or /reject/: answer for the driver."""

    def post(self, request, offer_id, action):
        if action not in ("accept", "reject"):
            raise exceptions.NotFound()
        try:
            offer = DriverOffer.objects.select_related("driver").filter(pk=offer_id).first()
        except (DjangoValidationError, ValueError, TypeError):
            offer = None
        if offer is None:
            raise exceptions.NotFound("That offer doesn't exist.")
        status = "accepted" if action == "accept" else "rejected"
        if not drivers.answer(offer, status, f"admin:{request.user.username}"):
            return Response({"detail": "This offer was already answered or has expired."}, status=409)
        offer.refresh_from_db()
        return Response(offer_row(offer))


# ---------------------------------------------------------------------------
# API usage (from the real request logs, which are kept for 7 days)
# ---------------------------------------------------------------------------

ID_SEGMENT = re.compile(r"/(?=[^/]*\d)[A-Za-z0-9_-]{16,}(?=/|$)")  # long ids in paths, e.g. errand UUIDs


def endpoint_name(method, path):
    """'POST /v1/errands/8f1c.../cancel' -> 'POST /v1/errands/{id}/cancel', so calls to the same endpoint group together."""
    clean = ID_SEGMENT.sub("/{id}", path.split("?")[0].rstrip("/") or "/")
    return f"{method} {clean}"


def percentile(values, share):
    if not values:
        return 0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(len(ordered) * share))]


class AdminApiUsageView(AdminView):
    """GET /v1/admin/api-usage/?days=7: requests, errors and speed per day, per business and per endpoint."""

    def get(self, request):
        try:
            days = max(1, min(7, int(request.query_params.get("days", 7))))
        except ValueError:
            days = 7
        first_day = start_of_today() - timedelta(days=days - 1)
        logs = list(
            ApiRequestLog.objects.filter(created_at__gte=first_day).values_list(
                "business_id", "environment", "method", "path", "status_code", "error_code", "duration_ms", "created_at"
            )[:50000]
        )
        names = {p.user_id: p.business_name for p in AerrandUser.objects.all()}

        daily = {(first_day + timedelta(days=i)).date().isoformat(): {"requests": 0, "errors": 0} for i in range(days)}
        businesses, endpoints, codes = {}, {}, {}
        for business_id, environment, method, path, status, code, ms, at in logs:
            failed = status >= 400
            day = daily.get(at.astimezone(LOCAL_TIME).date().isoformat())
            if day:
                day["requests"] += 1
                day["errors"] += failed
            b = businesses.setdefault(business_id, {"requests": 0, "errors": 0, "ms": 0, "live": 0, "test": 0, "lastCall": at})
            b["requests"] += 1
            b["errors"] += failed
            b["ms"] += ms
            b[environment if environment in ("live", "test") else "test"] += 1
            b["lastCall"] = max(b["lastCall"], at)
            e = endpoints.setdefault(endpoint_name(method, path), {"requests": 0, "errors": 0, "ms": 0})
            e["requests"] += 1
            e["errors"] += failed
            e["ms"] += ms
            if failed:
                key = code or f"http_{status}"
                codes[key] = codes.get(key, 0) + 1

        total = len(logs)
        errors = sum(1 for log in logs if log[4] >= 400)
        rate = lambda bad, all_: round(100 * bad / all_, 1) if all_ else 0.0  # noqa: E731
        return Response(
            {
                "days": days,
                "totals": {
                    "requests": total,
                    "errors": errors,
                    "errorRate": rate(errors, total),
                    "avgMs": round(sum(log[6] for log in logs) / total) if total else 0,
                    "p95Ms": percentile([log[6] for log in logs], 0.95),
                    "businesses": len(businesses),
                },
                "daily": [{"day": day, **counts} for day, counts in daily.items()],
                "businesses": sorted(
                    (
                        {
                            "id": str(business_id),
                            "business": names.get(business_id, "—"),
                            "requests": b["requests"],
                            "errors": b["errors"],
                            "errorRate": rate(b["errors"], b["requests"]),
                            "avgMs": round(b["ms"] / b["requests"]),
                            "live": b["live"],
                            "test": b["test"],
                            "lastCall": iso(b["lastCall"]),
                        }
                        for business_id, b in businesses.items()
                    ),
                    key=lambda row: -row["requests"],
                ),
                "endpoints": sorted(
                    (
                        {"endpoint": name, "requests": e["requests"], "errors": e["errors"], "errorRate": rate(e["errors"], e["requests"]), "avgMs": round(e["ms"] / e["requests"])}
                        for name, e in endpoints.items()
                    ),
                    key=lambda row: -row["requests"],
                )[:12],
                "errorCodes": sorted(({"code": c, "count": n} for c, n in codes.items()), key=lambda row: -row["count"])[:8],
            }
        )
