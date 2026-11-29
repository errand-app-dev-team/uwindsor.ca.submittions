"""One business, everything about it, for the admin's business page (/admin/businesses/<id>).

    GET /v1/admin/businesses/<user_id>/                     profile, verification, wallet, deliveries, keys, API use
    GET /v1/admin/businesses/<user_id>/deliveries/?page=1    their deliveries, newest first, in pages
"""

from datetime import timedelta

from django.utils import timezone
from rest_framework import exceptions
from rest_framework.response import Response

from accounts.admin_api import AdminView
from accounts.models import AerrandUser, BusinessVerification
from developer.models import ApiKey, ApiRequestLog

from . import wallet
from .models import Errand, WalletTransaction
from .shapes import iso
from .views_admin_wallet import find_business, page_params, paged, totals_of

FINISHED = ["delivered", "cancelled"]


def delivery_row(e):
    return {
        "id": str(e.errand_id),
        "reference": e.reference or None,
        "status": e.status,
        "dropoff": e.dropoff.get("label"),
        "stops": e.batch_size or 1,
        "total": e.charge_total_cents / 100,
        "price": e.price_cents / 100,
        "payout": e.aerrander_payout_cents / 100,  # the Aerrander's pay for the whole route, before tips
        "paymentMethod": e.payment_method,
        "paid": e.payment_status,
        "refunded": e.wallet_refunded,
        "driver": (e.driver or {}).get("name"),
        "testMode": e.test_mode,
        "createdAt": iso(e.created_at),
    }


class AdminBusinessDetailView(AdminView):
    def get(self, request, user_id):
        user = find_business(user_id)
        profile = AerrandUser.objects.filter(user=user).first()
        if profile is None:
            raise exceptions.NotFound("That business doesn't exist.")
        verification = BusinessVerification.objects.filter(user=user).first()

        transactions = WalletTransaction.objects.filter(business=user)
        last = transactions.order_by("-created_at").first()
        errands = Errand.objects.filter(business=user)
        statuses = list(errands.values_list("status", "test_mode"))
        week_ago = timezone.now() - timedelta(days=7)
        logs = ApiRequestLog.objects.filter(business=user, created_at__gte=week_ago)
        last_call = ApiRequestLog.objects.filter(business=user).order_by("-created_at").values_list("created_at", flat=True).first()

        return Response(
            {
                "id": str(user.pk),
                "business": profile.business_name or "—",
                "name": profile.full_name,
                "email": profile.email,
                "status": profile.approval_status,
                "joinedAt": iso(profile.created_at),
                "verification": (
                    {
                        "status": verification.status,
                        "website": verification.website or None,
                        "businessType": verification.business_type or None,
                        "city": verification.city or None,
                        "phone": verification.phone or None,
                    }
                    if verification
                    else None
                ),
                "wallet": {
                    "live": wallet.balance_cents(user, "live") / 100,
                    "test": wallet.balance_cents(user, "test") / 100,
                    "lowBalance": wallet.LOW_BALANCE_CENTS / 100,
                    "liveTotals": totals_of(transactions.filter(environment="live")),
                    "testTotals": totals_of(transactions.filter(environment="test")),
                    "transactions": transactions.count(),
                    "lastActivity": iso(last.created_at) if last else None,
                },
                "deliveries": {
                    "total": len(statuses),
                    "live": sum(1 for _, test in statuses if not test),
                    "inProgress": sum(1 for status, _ in statuses if status not in FINISHED),
                    "delivered": sum(1 for status, _ in statuses if status == "delivered"),
                    "cancelled": sum(1 for status, _ in statuses if status == "cancelled"),
                },
                "keys": [
                    {
                        "prefix": k.prefix,
                        "name": k.name,
                        "environment": k.environment,
                        "status": k.status,
                        "lastUsedAt": iso(k.last_used_at),
                        "createdAt": iso(k.created_at),
                    }
                    for k in ApiKey.objects.filter(owner=user).order_by("-created_at")
                ],
                "api": {
                    "requests7d": logs.count(),
                    "errors7d": logs.filter(status_code__gte=400).count(),
                    "lastCall": iso(last_call),
                },
            }
        )


class AdminBusinessDeliveriesView(AdminView):
    def get(self, request, user_id):
        user = find_business(user_id)
        errands = Errand.objects.filter(business=user)
        if request.query_params.get("environment") in ("test", "live"):
            errands = errands.filter(test_mode=request.query_params["environment"] == "test")
        page, size = page_params(request)
        items, meta = paged(errands.order_by("-created_at"), page, size, errands.count())
        return Response({**meta, "rows": [delivery_row(e) for e in items]})
