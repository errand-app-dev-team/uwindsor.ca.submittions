"""Wallet endpoints. Fake money: top-ups are paid on a test payment page, nothing real is charged.

    GET  /v1/wallet                                  (API key, wallet:read) balance + latest changes for the key's mode
    GET  /v1/dashboard/wallet/?test=true|false       (dashboard) both balances + transactions
    POST /v1/dashboard/wallet/top-up/                (dashboard) {"amount": 50, "environment": "test"} -> payment page link
    GET  /v1/dashboard/wallet/statement/?environment=live&period=week|month&start=2026-11-01   (dashboard) PDF
    GET/POST /v1/test-payments/top-up/<token>/       the fake payment page for a top-up
"""

from datetime import date
from decimal import Decimal, InvalidOperation

from django.http import Http404, HttpResponse
from django.shortcuts import render
from django.views.decorators.csrf import csrf_exempt
from rest_framework.response import Response

from developer.views import DashboardView

from django.conf import settings
from django.utils import timezone
from rest_framework import exceptions

from . import card_payments, wallet
from .base import PublicView
from .models import TopUp, WalletTransaction
from .shapes import iso, money_text
from .statements import statement_filename, statement_pdf
from .views_dashboard import show_test


class WalletView(PublicView):
    endpoint = "GET /v1/wallet"

    def get(self, request):
        return Response(wallet.wallet_json(request.business, request.environment))


def dashboard_transaction(t):
    return {
        "id": t.transaction_id,
        "type": t.kind,  # topup, charge or refund
        "amount": t.amount_cents / 100,
        "balanceAfter": t.balance_after_cents / 100,
        "reference": t.reference or None,
        "description": t.description,
        "errandIds": t.errand_ids,
        "testMode": t.environment == "test",
        "at": iso(t.created_at),
    }


class DashboardWalletView(DashboardView):
    def get(self, request):
        transactions = WalletTransaction.objects.filter(business=request.user)
        if not show_test(request):
            transactions = transactions.filter(environment="live")
        return Response(
            {
                "currency": "CAD",
                "live": {"balance": wallet.balance_cents(request.user, "live") / 100},
                "test": {"balance": wallet.balance_cents(request.user, "test") / 100},
                "lowBalance": wallet.LOW_BALANCE_CENTS / 100,
                "minTopUp": wallet.MIN_TOP_UP_CENTS / 100,
                "maxTopUp": wallet.MAX_TOP_UP_CENTS / 100,
                "transactions": [dashboard_transaction(t) for t in transactions.order_by("-created_at")[:100]],
            }
        )


class DashboardTopUpView(DashboardView):
    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        environment = body.get("environment")
        if environment not in ("test", "live"):
            return Response({"detail": "Choose the test or the live wallet."}, status=400)
        try:
            cents = int((Decimal(str(body.get("amount"))) * 100).to_integral_value())
        except (InvalidOperation, ValueError):
            cents = 0
        if not wallet.MIN_TOP_UP_CENTS <= cents <= wallet.MAX_TOP_UP_CENTS:
            return Response(
                {"detail": f"Top up between {wallet.dollars(wallet.MIN_TOP_UP_CENTS)} and {wallet.dollars(wallet.MAX_TOP_UP_CENTS)}."},
                status=400,
            )
        card_payments.expire_old(request.user)
        try:
            top_up, client_secret = card_payments.start(request.user, environment, cents)
        except card_payments.stripe.StripeError:
            return Response({"detail": "The card payment couldn't be started. Try again in a moment."}, status=502)
        body = {"topUp": card_payments.top_up_json(top_up)}
        if client_secret:
            # Card payment: the dashboard shows Stripe's card fields with these.
            body.update(mode="card", clientSecret=client_secret, publishableKey=settings.STRIPE_PUBLISHABLE_KEY)
        else:
            # No Stripe keys: the fake test payment page. A path, not a full URL: the dashboard opens it on its
            # own site, which forwards /v1 to this server.
            body.update(mode="test", checkoutUrl=f"/v1/test-payments/top-up/{top_up.token}/")
        return Response(body, status=201)


def own_top_up(request, top_up_id):
    """One of this business's top-ups, brought up to date (expired if its 5 minutes are over)."""
    try:
        top_up = TopUp.objects.filter(pk=top_up_id, business=request.user).first()
    except Exception:  # not a valid id
        top_up = None
    if top_up is None:
        raise exceptions.NotFound("No top-up with this id.")
    if top_up.status in card_payments.OPEN and top_up.expires_at and top_up.expires_at < timezone.now():
        card_payments.expire(top_up)
        top_up.refresh_from_db()
    return top_up


class DashboardTopUpListView(DashboardView):
    """GET /v1/dashboard/wallet/top-ups/   the latest top-ups, each with its log."""

    def get(self, request):
        card_payments.expire_old(request.user)
        top_ups = TopUp.objects.filter(business=request.user).order_by("-created_at")[:20]
        return Response([card_payments.top_up_json(t) for t in top_ups])


class DashboardTopUpDetailView(DashboardView):
    """GET /v1/dashboard/wallet/top-ups/<id>/   the dashboard checks this while the card is being paid."""

    def get(self, request, top_up_id):
        return Response(card_payments.top_up_json(own_top_up(request, top_up_id)))


class DashboardTopUpActionView(DashboardView):
    """POST /v1/dashboard/wallet/top-ups/<id>/confirm/  the card went through: check with Stripe and add the money
    POST /v1/dashboard/wallet/top-ups/<id>/cancel/   the business closed the payment window
    POST /v1/dashboard/wallet/top-ups/<id>/log/      {"kind": "card_submitted"} a step that happened in the browser
    """

    def post(self, request, top_up_id, action):
        top_up = own_top_up(request, top_up_id)
        if action == "confirm":
            try:
                top_up = card_payments.sync(top_up)
            except card_payments.stripe.StripeError:
                return Response({"detail": "Couldn't reach Stripe. Your payment is safe: check again in a moment."}, status=502)
        elif action == "cancel":
            top_up = card_payments.cancel(top_up)
        elif action == "log":
            kind = (request.data or {}).get("kind")
            if kind not in card_payments.CLIENT_EVENTS:
                return Response({"detail": "Unknown step."}, status=400)
            text = card_payments.CLIENT_EVENTS[kind]
            detail = str((request.data or {}).get("detail") or "")[:150]
            card_payments.log(top_up, kind, f"{text}: {detail}" if detail else text, source="browser")
        else:
            raise exceptions.NotFound()
        return Response(card_payments.top_up_json(top_up))


@csrf_exempt
def top_up_page(request, token):
    """The fake payment page for a top-up. The long random token in the link is what allows paying."""
    top_up = TopUp.objects.filter(token=token).select_related("business").first()
    if not token or top_up is None:
        raise Http404("This top-up link doesn't exist.")
    message = ""
    if top_up.status in card_payments.OPEN and top_up.expires_at and top_up.expires_at < timezone.now():
        card_payments.expire(top_up)
        top_up.refresh_from_db()
    if request.method == "POST":
        if top_up.status != "pending":
            message = "Nothing changed: this top-up is already paid or cancelled."
        elif request.POST.get("action") == "pay":
            if wallet.finish_top_up(top_up):
                card_payments.log(top_up, "paid", f"Paid on the test payment page. {wallet.dollars(top_up.amount_cents)} added to the wallet")
            message = "Payment received (test). The money is in your wallet."
        elif request.POST.get("action") == "cancel":
            card_payments.cancel(top_up, by="the business (test payment page)")
            message = "Top-up cancelled. Nothing was charged."
        top_up.refresh_from_db()

    profile = getattr(top_up.business, "aerrand_user", None)
    return render(
        request,
        "public_api/test_top_up.html",
        {
            "business": profile.business_name if profile else "Your business",
            "environment": top_up.environment,
            "amount": money_text(top_up.amount_cents),
            "balance": money_text(wallet.balance_cents(top_up.business, top_up.environment)),
            "status": top_up.status,
            "message": message,
        },
    )


def statement_response(business, request):
    """The PDF for ?environment=&period=&start=. Shared by the dashboard and the admin page."""
    params = request.query_params
    environment = params.get("environment", "live")
    period = params.get("period", "month")
    if environment not in ("test", "live") or period not in ("week", "month"):
        return Response({"detail": "Use environment=test|live and period=week|month."}, status=400)
    try:
        start = date.fromisoformat(params.get("start") or date.today().isoformat())
    except ValueError:
        return Response({"detail": "start must be a date like 2026-11-01."}, status=400)
    profile = getattr(business, "aerrand_user", None)
    name = profile.business_name if profile else business.email
    response = HttpResponse(statement_pdf(business, name, environment, period, start), content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="{statement_filename(name, environment, period, start)}"'
    return response


class DashboardStatementView(DashboardView):
    def get(self, request):
        return statement_response(request.user, request)
