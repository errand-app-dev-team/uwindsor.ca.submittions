"""Admin tools for wallets (Aerrand admin page, /admin/wallets). Fake money for now.

Built for many businesses: lists are searched, sorted and split into pages on the server.

    GET  /v1/admin/wallet/                              totals (all wallets) and the latest 8 transactions
    GET  /v1/admin/wallet/businesses/?q=&filter=all|active|low|unused&sort=activity|name|live|test&page=1&page_size=20
    GET  /v1/admin/wallet/transactions/?business=<id>&environment=test|live&kind=topup|charge|refund|adjustment&page=1
    POST /v1/admin/wallet/adjust/                       {"businessId", "environment", "amount": 25 or -25, "reason"}
    POST /v1/admin/wallet/transactions/<id>/refund/     {"reason"}  give a delivery charge back (each stop once)
    GET  /v1/admin/wallet/statement/?business=<id>&environment=&period=week|month&start=YYYY-MM-DD   PDF
"""

from decimal import Decimal, InvalidOperation

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import exceptions
from rest_framework.response import Response

from accounts.admin_api import AdminView
from accounts.models import AerrandUser

from . import wallet
from .models import Errand, Wallet, WalletTransaction
from .shapes import iso
from .views_wallet import statement_response

User = get_user_model()
MAX_ADJUSTMENT_CENTS = 500000  # $5,000 either way
MAX_PAGE_SIZE = 100


def find_business(user_id):
    try:
        user = User.objects.filter(pk=user_id).first()
    except (DjangoValidationError, ValueError, TypeError):
        user = None
    if user is None:
        raise exceptions.NotFound("That business doesn't exist.")
    return user


def page_params(request, default_size=20):
    try:
        page = max(1, int(request.query_params.get("page", 1)))
        size = max(1, min(MAX_PAGE_SIZE, int(request.query_params.get("page_size", default_size))))
    except ValueError:
        page, size = 1, default_size
    return page, size


def paged(rows_or_query, page, size, total):
    start = (page - 1) * size
    return rows_or_query[start : start + size], {"total": total, "page": page, "pageSize": size, "pages": max(1, -(-total // size))}


def names_by_user():
    return {p.user_id: p.business_name for p in AerrandUser.objects.all()}


def refundable_stops(transaction):
    """The stops a charge paid for that haven't been refunded yet."""
    if transaction.kind != "charge" or not transaction.errand_ids:
        return []
    return list(Errand.objects.filter(errand_id__in=transaction.errand_ids, wallet_refunded=False, payment_method="wallet"))


def admin_transaction(t, names):
    return {
        "id": t.transaction_id,
        "businessId": str(t.business_id),
        "business": names.get(t.business_id, "—"),
        "environment": t.environment,
        "type": t.kind,
        "amount": t.amount_cents / 100,
        "balanceAfter": t.balance_after_cents / 100,
        "reference": t.reference or None,
        "description": t.description,
        "errandIds": t.errand_ids,
        "refundable": t.kind == "charge" and bool(refundable_stops(t)),
        "at": iso(t.created_at),
    }


def totals_of(transactions):
    totals = {"topup": 0, "charge": 0, "refund": 0, "adjustment": 0}
    for kind, amount in transactions.values_list("kind", "amount_cents"):
        totals[kind] = totals.get(kind, 0) + amount
    return {kind: cents / 100 for kind, cents in totals.items()}


class AdminWalletView(AdminView):
    """Totals over every wallet, the number of businesses using one, and the latest transactions."""

    def get(self, request):
        names = names_by_user()
        everything = WalletTransaction.objects.all()
        live = everything.filter(environment="live")
        return Response(
            {
                "totals": totals_of(everything),
                "liveTotals": totals_of(live),
                "walletsInUse": len(set(everything.values_list("business_id", flat=True))),
                "recent": [admin_transaction(t, names) for t in everything.order_by("-created_at")[:8]],
            }
        )


class AdminWalletBusinessesView(AdminView):
    """Every business with its balances, searched, filtered, sorted and split into pages."""

    def get(self, request):
        params = request.query_params
        q = (params.get("q") or "").strip().lower()
        show = params.get("filter", "all")
        sort = params.get("sort", "activity")
        page, size = page_params(request)

        balances = {}
        for business_id, environment, cents in Wallet.objects.values_list("business_id", "environment", "balance_cents"):
            balances.setdefault(business_id, {})[environment] = cents
        activity, counts, used = {}, {}, {}
        for business_id, environment, created in WalletTransaction.objects.values_list("business_id", "environment", "created_at"):
            activity[business_id] = max(activity.get(business_id, created), created)
            counts[business_id] = counts.get(business_id, 0) + 1
            used.setdefault(business_id, set()).add(environment)

        rows = []
        for profile in AerrandUser.objects.all():
            uid = profile.user_id
            if q and q not in f"{profile.business_name} {profile.full_name} {profile.email}".lower():
                continue
            live, test = balances.get(uid, {}).get("live", 0), balances.get(uid, {}).get("test", 0)
            envs = used.get(uid, set())
            low = any((live if env == "live" else test) < wallet.LOW_BALANCE_CENTS for env in envs)
            if show == "active" and not envs:
                continue
            if show == "low" and not low:
                continue
            if show == "unused" and envs:
                continue
            rows.append(
                {
                    "businessId": str(uid),
                    "business": profile.business_name or "—",
                    "owner": profile.full_name,
                    "email": profile.email,
                    "status": profile.approval_status,
                    "live": live / 100,
                    "test": test / 100,
                    "low": low,
                    "transactions": counts.get(uid, 0),
                    "lastActivity": iso(activity.get(uid)),
                    "_activity": activity.get(uid),
                }
            )

        if sort == "name":
            rows.sort(key=lambda r: r["business"].lower())
        elif sort in ("live", "test"):
            rows.sort(key=lambda r: -r[sort])
        else:  # most recent activity first; never-used wallets last, by name
            rows.sort(key=lambda r: (r["_activity"] is None, -(r["_activity"].timestamp() if r["_activity"] else 0), r["business"].lower()))
        for r in rows:
            del r["_activity"]
        items, meta = paged(rows, page, size, len(rows))
        return Response({**meta, "rows": items})


class AdminWalletTransactionsView(AdminView):
    """Transactions, newest first, filtered and split into pages (one business, or everyone)."""

    def get(self, request):
        params = request.query_params
        transactions = WalletTransaction.objects.all()
        if params.get("business"):
            transactions = transactions.filter(business=find_business(params["business"]))
        if params.get("environment") in ("test", "live"):
            transactions = transactions.filter(environment=params["environment"])
        if params.get("kind") in wallet.KIND_TEXT:
            transactions = transactions.filter(kind=params["kind"])
        page, size = page_params(request)
        items, meta = paged(transactions.order_by("-created_at"), page, size, transactions.count())
        names = names_by_user()
        return Response({**meta, "rows": [admin_transaction(t, names) for t in items]})


class AdminAdjustView(AdminView):
    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        business = find_business(body.get("businessId"))
        environment = body.get("environment")
        reason = str(body.get("reason") or "").strip()
        try:
            cents = int((Decimal(str(body.get("amount"))) * 100).to_integral_value())
        except (InvalidOperation, ValueError):
            cents = 0
        if environment not in ("test", "live"):
            return Response({"detail": "Choose the test or the live wallet."}, status=400)
        if cents == 0 or abs(cents) > MAX_ADJUSTMENT_CENTS:
            return Response({"detail": "Enter an amount between -$5,000 and $5,000 (not 0)."}, status=400)
        if len(reason) < 3:
            return Response({"detail": "Write a short reason. The business sees it."}, status=400)
        try:
            transaction = wallet.adjust(business, environment, cents, reason[:200])
        except ValueError as error:
            return Response({"detail": str(error)}, status=409)
        return Response(admin_transaction(transaction, names_by_user()), status=201)


class AdminRefundView(AdminView):
    def post(self, request, transaction_id):
        transaction = WalletTransaction.objects.filter(transaction_id=transaction_id).first()
        if transaction is None:
            raise exceptions.NotFound("That transaction doesn't exist.")
        stops = refundable_stops(transaction)
        if not stops:
            return Response({"detail": "Nothing to refund: this isn't a delivery charge, or it was already refunded."}, status=409)
        reason = str((request.data or {}).get("reason") or "Refunded by Aerrand").strip()[:120]
        refunds = [r for r in (wallet.refund(stop, reason) for stop in stops) if r]
        names = names_by_user()
        return Response({"refunds": [admin_transaction(r, names) for r in refunds]}, status=201)


class AdminStatementView(AdminView):
    def get(self, request):
        return statement_response(find_business(request.query_params.get("business")), request)


# ---------------------------------------------------------------------------
# Card payments (wallet top-ups): GET /v1/admin/card-payments/?status=paid&page=1
# ---------------------------------------------------------------------------

TOP_UP_STATUSES = ["pending", "processing", "paid", "expired", "cancelled"]


class AdminCardPaymentsView(AdminView):
    """Every wallet top-up from every business, newest first, with counts for the filter tabs."""

    def get(self, request):
        from . import card_payments
        from .models import TopUp

        card_payments.expire_old()
        top_ups = TopUp.objects.select_related("business__aerrand_user")
        status = request.query_params.get("status")
        counts = {s: TopUp.objects.filter(status=s).count() for s in TOP_UP_STATUSES}
        paid_cents = sum(TopUp.objects.filter(status="paid").values_list("amount_cents", flat=True))
        if status in TOP_UP_STATUSES:
            top_ups = top_ups.filter(status=status)
        page, size = page_params(request)
        items, meta = paged(top_ups.order_by("-created_at"), page, size, top_ups.count())
        return Response(
            {
                **meta,
                "rows": [card_payments.top_up_json(t, events=False, admin=True) for t in items],
                "counts": counts,
                "paidTotal": paid_cents / 100,
                "stripe": card_payments.enabled(),
                "windowMinutes": card_payments.settings.TOPUP_WINDOW_MINUTES,
            }
        )


class AdminCardPaymentDetailView(AdminView):
    """GET /v1/admin/card-payments/<id>/   one top-up with its whole log."""

    def get(self, request, top_up_id):
        from . import card_payments
        from .models import TopUp

        try:
            top_up = TopUp.objects.select_related("business__aerrand_user").filter(pk=top_up_id).first()
        except Exception:
            top_up = None
        if top_up is None:
            from rest_framework import exceptions

            raise exceptions.NotFound("No top-up with this id.")
        return Response(card_payments.top_up_json(top_up, admin=True))
