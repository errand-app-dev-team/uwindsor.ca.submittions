"""Prepaid wallets. Fake money for now: top-ups go through a test payment page, nothing real is charged.

Each business has two wallets: "test" (used by aer_test_ keys) and "live" (aer_live_ keys), so test
bookings never spend live credit. Both start at $0.

    Booking paid "wallet"  -> charge(): the price is taken straight away, or 402 insufficient_funds
    Errand cancelled       -> refund(): that stop's share goes back, once
    Top-up paid            -> finish_top_up(): the amount is added

The balance only changes through these functions. Each change is one database update that also
checks the balance ("take $9 only if there's at least $9"), so two bookings at the same moment
can't spend the same money, and the balance never goes below $0.
"""

import secrets

from django.db.models import F

from .errors import ApiError
from .models import Errand, TopUp, Wallet, WalletTransaction
from .notifications import notify_business, recently_notified
from .shapes import iso


def email(kind, business, data, **kwargs):
    from emails import sender  # imported here to keep this module free of the emails app at import time

    sender.to_business(kind, business, data, **kwargs)

LOW_BALANCE_CENTS = 2000  # below $20 we warn the business
MIN_TOP_UP_CENTS = 1000  # $10
MAX_TOP_UP_CENTS = 100000  # $1,000

KIND_TEXT = {"topup": "Top-up", "charge": "Delivery charge", "refund": "Refund", "adjustment": "Adjustment"}


def dollars(cents):
    return f"${cents / 100:,.2f}"


def environment_of(errand):
    return "test" if errand.test_mode else "live"


def get_wallet(business, environment):
    wallet, _ = Wallet.objects.get_or_create(business=business, environment=environment)
    return wallet


def balance_cents(business, environment):
    return get_wallet(business, environment).balance_cents


def add_money(wallet, amount_cents):
    """Add (or with a negative amount, take) money. Taking only happens if the balance covers it.

    Returns the new balance, or None if there wasn't enough money.
    """
    matching = Wallet.objects.filter(pk=wallet.pk)
    if amount_cents < 0:
        matching = matching.filter(balance_cents__gte=-amount_cents)
    if not matching.update(balance_cents=F("balance_cents") + amount_cents):
        return None
    wallet.refresh_from_db()
    return wallet.balance_cents


def record(wallet, kind, amount_cents, balance_after, errand_ids=(), reference="", description=""):
    return WalletTransaction.objects.create(
        transaction_id=f"wtx_{secrets.token_hex(8)}",
        business=wallet.business,
        environment=wallet.environment,
        kind=kind,
        amount_cents=amount_cents,
        balance_after_cents=balance_after,
        errand_ids=[str(e) for e in errand_ids],
        reference=reference or "",
        description=description[:255],
    )


# ---------------------------------------------------------------------------
# Paying for a booking, and refunds
# ---------------------------------------------------------------------------


def charge(business, environment, amount_cents, reference=""):
    """Take the price of a booking. Raises 402 insufficient_funds (and takes nothing) if the balance is too low."""
    wallet = get_wallet(business, environment)
    before = wallet.balance_cents
    after = add_money(wallet, -amount_cents)
    if after is None:
        raise insufficient_funds(wallet, amount_cents)
    if after < LOW_BALANCE_CENTS <= before:  # just went below $20
        notify_business(
            business, "wallet", "Wallet balance is low",
            f"Your {environment} wallet has {dollars(after)} left. Top up so deliveries keep booking.", environment == "test",
        )
        email("low_balance", business, {"environment": environment, "balance": after / 100})
    return record(wallet, "charge", -amount_cents, after, reference=reference, description="Delivery charge")


def insufficient_funds(wallet, needed_cents):
    test = wallet.environment == "test"
    # Tell the business once every 10 minutes, not on every failed booking.
    if not recently_notified(wallet.business, "wallet_empty", test, minutes=10):
        notify_business(
            wallet.business, "wallet_empty", "Booking refused: wallet too low",
            f"A delivery costing {dollars(needed_cents)} couldn't be booked. Your {wallet.environment} wallet has "
            f"{dollars(wallet.balance_cents)}. Top up to continue.", test,
        )
    from emails.sender import ONE_HOUR

    email(
        "booking_refused",
        wallet.business,
        {"environment": wallet.environment, "balance": wallet.balance_cents / 100, "needed": needed_cents / 100},
        dedupe_key=wallet.environment,
        once_per=ONE_HOUR,
    )
    return ApiError(
        402,
        "insufficient_funds",
        f"Your {wallet.environment} wallet has {dollars(wallet.balance_cents)}, but this delivery costs "
        f"{dollars(needed_cents)}. Top up your wallet in the Aerrand dashboard, then book again.",
        {
            "environment": wallet.environment,
            "currency": "CAD",
            "balance": wallet.balance_cents / 100,
            "needed": needed_cents / 100,
        },
    )


def charge_failed_after_all(transaction):
    """The booking couldn't be saved after the money was taken: put it back."""
    wallet = get_wallet(transaction.business, transaction.environment)
    after = add_money(wallet, -transaction.amount_cents)
    record(wallet, "refund", -transaction.amount_cents, after, description="Booking failed, money returned")


def refund(errand, why="Cancelled", send_email=True):
    """Give a cancelled stop's share back to the wallet. Only once, and only if it was paid from the wallet.

    Sets errand.wallet_refunded; the caller saves the errand.
    """
    if errand.payment_method != "wallet" or not errand.payment_status:
        return None
    # The filter makes sure two cancels at the same moment can't both refund.
    if not Errand.objects.filter(pk=errand.pk, wallet_refunded=False).update(wallet_refunded=True):
        return None
    errand.wallet_refunded = True
    wallet = get_wallet(errand.business, environment_of(errand))
    after = add_money(wallet, errand.price_cents)
    transaction = record(
        wallet, "refund", errand.price_cents, after, [errand.errand_id], errand.reference, f"Refund: {why}"[:255]
    )
    notify_business(
        errand.business, "refunded", f"Refunded {dollars(errand.price_cents)}",
        f"{errand.reference or 'A delivery'}: {why}. The money went back to your wallet.", errand.test_mode,
        errand_id=str(errand.errand_id),
    )
    if send_email:
        email(
            "refund",
            errand.business,
            {"amount": errand.price_cents / 100, "reference": errand.reference, "why": why, "balance": after / 100, "environment": environment_of(errand)},
        )
    return transaction


def adjust(business, environment, amount_cents, reason):
    """An Aerrand admin adds (positive) or removes (negative) credit by hand. Raises ValueError if too little is left."""
    wallet = get_wallet(business, environment)
    after = add_money(wallet, amount_cents)
    if after is None:
        raise ValueError(f"The {environment} wallet only has {dollars(wallet.balance_cents)}.")
    transaction = record(wallet, "adjustment", amount_cents, after, description=f"Aerrand: {reason}"[:255])
    sign = "added to" if amount_cents > 0 else "removed from"
    notify_business(
        business, "wallet", f"{dollars(abs(amount_cents))} {sign} your wallet",
        f"By Aerrand: {reason}. Your {environment} balance is now {dollars(after)}.", environment == "test",
    )
    email("balance_adjusted", business, {"amount": amount_cents / 100, "reason_text": reason, "balance": after / 100, "environment": environment})
    return transaction


# ---------------------------------------------------------------------------
# Top-ups (fake payment page: views_wallet.py)
# ---------------------------------------------------------------------------


def start_top_up(business, environment, amount_cents):
    return TopUp.objects.create(
        business=business, environment=environment, amount_cents=amount_cents, token=secrets.token_urlsafe(24)
    )


def finish_top_up(top_up, card=""):
    """The top-up was paid: add the money, once. Returns False if it was already paid or cancelled.

    card is e.g. "Visa •••• 4242" for a card payment. An "expired" top-up can still be finished: that only
    happens when Stripe took the money at the very last second, and money taken is always added.
    """
    if not TopUp.objects.filter(pk=top_up.pk, status__in=["pending", "processing", "expired"]).update(status="paid"):
        return False
    wallet = get_wallet(top_up.business, top_up.environment)
    after = add_money(wallet, top_up.amount_cents)
    record(wallet, "topup", top_up.amount_cents, after, description=f"Top-up · {card}" if card else "Top-up (test payment)")
    notify_business(
        top_up.business, "wallet", f"Wallet topped up: {dollars(top_up.amount_cents)}",
        f"Your {top_up.environment} balance is now {dollars(after)}.", top_up.environment == "test",
    )
    from emails.sender import when

    email(
        "topup_receipt",
        top_up.business,
        {"amount": top_up.amount_cents / 100, "environment": top_up.environment, "balance": after / 100, "when": when(), "card": card},
    )
    return True


# ---------------------------------------------------------------------------
# Shapes
# ---------------------------------------------------------------------------


def transaction_json(t):
    """For the public API (GET /v1/wallet)."""
    return {
        "id": t.transaction_id,
        "type": t.kind,
        "amount": t.amount_cents / 100,
        "balance_after": t.balance_after_cents / 100,
        "reference": t.reference or None,
        "description": t.description,
        "errand_ids": t.errand_ids,
        "created_at": iso(t.created_at),
    }


def wallet_json(business, environment, limit=20):
    """GET /v1/wallet: the balance for the key's environment and the latest changes."""
    wallet = get_wallet(business, environment)
    transactions = WalletTransaction.objects.filter(business=business, environment=environment).order_by("-created_at")
    return {
        "environment": environment,
        "currency": "CAD",
        "balance": wallet.balance_cents / 100,
        "balance_cents": wallet.balance_cents,
        "transactions": [transaction_json(t) for t in transactions[:limit]],
    }
