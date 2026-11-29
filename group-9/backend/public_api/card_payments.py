"""Wallet top-ups paid by credit or debit card, through Stripe (https://stripe.com).

    1. start()       creates the TopUp (expires in 5 minutes) and a Stripe PaymentIntent for the amount.
                     The dashboard gets the intent's client_secret and shows Stripe's card fields.
    2. The card goes from the browser straight to Stripe. It never reaches this server.
    3. sync()        asks Stripe what happened and adds the money once it says "succeeded". It runs when
                     the dashboard says the card went through, and when Stripe's signed webhook arrives
                     (stripe_webhook below), whichever comes first. The browser alone can never add money.
    4. expire_old()  a top-up not paid within 5 minutes expires, and its PaymentIntent is cancelled so it
                     can't be paid later. It runs whenever top-ups are looked at (no timer needed).

Every step is written to TopUpEvent, so the business and Aerrand's admins can see exactly what happened.
Only the card brand and last 4 digits are ever stored.
"""

import json
import logging
import secrets
from datetime import timedelta

import stripe
from django.conf import settings
from django.http import HttpResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt

from . import wallet
from .models import TopUp, TopUpEvent

logger = logging.getLogger(__name__)

OPEN = ["pending", "processing"]  # not paid, not finished
CLIENT_EVENTS = {  # what the dashboard may add to the log, and the text shown for it
    "form_opened": "Card form opened",
    "card_submitted": "Card details sent to Stripe",
    "needs_authentication": "The bank asked the cardholder to confirm (3-D Secure)",
    "card_error": "Stripe refused the card details",
    "closed": "Payment window closed by the business",
}
BRANDS = {"visa": "Visa", "mastercard": "Mastercard", "amex": "Amex", "discover": "Discover", "jcb": "JCB", "unionpay": "UnionPay", "diners": "Diners"}


def enabled():
    """True when Stripe keys are set. Without them, top-ups use the fake test payment page."""
    return bool(settings.STRIPE_SECRET_KEY and settings.STRIPE_PUBLISHABLE_KEY)


def client():
    stripe.api_key = settings.STRIPE_SECRET_KEY
    return stripe


def window():
    return timedelta(minutes=settings.TOPUP_WINDOW_MINUTES)


def plain(obj):
    """A Stripe object as a plain dict. (The stripe library's objects are not dicts: .get() doesn't work on them.)"""
    return obj.to_dict() if hasattr(obj, "to_dict") else dict(obj or {})


def log(top_up, kind, text, source="server", stripe_event_id=""):
    TopUpEvent.objects.create(top_up=top_up, kind=kind, text=text[:300], source=source, stripe_event_id=stripe_event_id)
    logger.info("Top-up %s: %s (%s)", top_up.pk, kind, text)


def card_text(top_up):
    if not top_up.card_last4:
        return ""
    return f"{BRANDS.get(top_up.card_brand, top_up.card_brand.title())} •••• {top_up.card_last4}"


# ---------------------------------------------------------------------------
# 1. Start
# ---------------------------------------------------------------------------


def start(business, environment, amount_cents):
    """A new top-up. Returns (top_up, client_secret); client_secret is None when Stripe isn't set up."""
    top_up = TopUp.objects.create(
        business=business,
        environment=environment,
        amount_cents=amount_cents,
        token=secrets.token_urlsafe(24),
        provider="stripe" if enabled() else "test",
        expires_at=timezone.now() + window(),
    )
    log(top_up, "created", f"Top-up of {wallet.dollars(amount_cents)} started for the {environment} wallet")
    if not enabled():
        return top_up, None
    try:
        intent = client().PaymentIntent.create(
            amount=amount_cents,
            currency="cad",
            # Newer Stripe accounts choose payment methods in the Stripe dashboard (cards are on by default).
            # "never" keeps it to methods that finish on our page, like cards, with no redirect to a bank site.
            automatic_payment_methods={"enabled": True, "allow_redirects": "never"},
            description=f"Aerrand wallet top-up ({environment})",
            metadata={"top_up_id": str(top_up.pk), "business_id": str(business.pk), "environment": environment},
            idempotency_key=f"topup-{top_up.token}",  # a retried request never makes a second intent
        )
    except stripe.StripeError as exc:
        TopUp.objects.filter(pk=top_up.pk).update(status="cancelled", failure_reason="Stripe could not start the payment")
        log(top_up, "stripe_error", f"Stripe could not start the payment: {exc.user_message or type(exc).__name__}")
        raise
    top_up.stripe_payment_intent = intent.id
    top_up.save(update_fields=["stripe_payment_intent"])
    log(top_up, "intent_created", f"Stripe payment {intent.id} created, waiting for the card")
    return top_up, intent.client_secret


# ---------------------------------------------------------------------------
# 2-3. What happened? (dashboard "confirm" and the Stripe webhook both come here)
# ---------------------------------------------------------------------------


def sync(top_up, intent=None, source="server", stripe_event_id=""):
    """Bring the top-up up to date with its Stripe PaymentIntent. Adds the money once, when it succeeded."""
    if top_up.provider != "stripe" or not top_up.stripe_payment_intent or top_up.status == "paid":
        return top_up
    if intent is None:
        intent = client().PaymentIntent.retrieve(top_up.stripe_payment_intent, expand=["payment_method"])
    intent = plain(intent)
    status = intent.get("status")

    if status == "succeeded":
        brand, last4 = card_of(intent)
        if wallet.finish_top_up(top_up, card=f"{BRANDS.get(brand, brand.title())} •••• {last4}" if last4 else ""):
            TopUp.objects.filter(pk=top_up.pk).update(card_brand=brand, card_last4=last4, paid_at=timezone.now(), failure_reason="")
            top_up.refresh_from_db()
            log(top_up, "paid", f"Paid with {card_text(top_up) or 'a card'}. {wallet.dollars(top_up.amount_cents)} added to the wallet", source, stripe_event_id)
    elif status == "processing":
        if TopUp.objects.filter(pk=top_up.pk, status="pending").update(status="processing"):
            log(top_up, "processing", "Stripe is processing the payment", source, stripe_event_id)
    elif status == "canceled":
        if TopUp.objects.filter(pk=top_up.pk, status__in=OPEN).update(status="cancelled"):
            log(top_up, "cancelled", "Payment cancelled at Stripe", source, stripe_event_id)
    else:  # requires_payment_method after a decline, requires_action for 3-D Secure...
        error = intent.get("last_payment_error") or {}
        if error.get("message") and error.get("message") != top_up.failure_reason:
            TopUp.objects.filter(pk=top_up.pk).update(failure_reason=error["message"][:255], status="pending")
            code = error.get("decline_code") or error.get("code") or "declined"
            log(top_up, "payment_failed", f"Card declined ({code}): {error['message']}", source, stripe_event_id)
    top_up.refresh_from_db()
    return top_up


def card_of(intent):
    """(brand, last 4 digits) of the card used, from a PaymentIntent."""
    method = plain(intent).get("payment_method")
    if isinstance(method, str):
        method = plain(client().PaymentMethod.retrieve(method))
    card = (method or {}).get("card") or {}
    return card.get("brand", "") or "", card.get("last4", "") or ""


# ---------------------------------------------------------------------------
# 4. The 5-minute window
# ---------------------------------------------------------------------------


def expire_old(business=None):
    """Expire every open top-up past its time. A payment Stripe already took is still added, never lost."""
    stale = TopUp.objects.filter(status__in=OPEN, expires_at__lt=timezone.now())
    if business is not None:
        stale = stale.filter(business=business)
    for top_up in stale[:50]:
        expire(top_up)


def expire(top_up):
    if top_up.provider == "stripe" and top_up.stripe_payment_intent:
        try:
            intent = client().PaymentIntent.retrieve(top_up.stripe_payment_intent, expand=["payment_method"])
            if plain(intent).get("status") in ("succeeded", "processing"):  # paid at the last second: keep it
                sync(top_up, intent)
                return
            client().PaymentIntent.cancel(top_up.stripe_payment_intent, cancellation_reason="abandoned")
        except stripe.StripeError as exc:
            logger.warning("Top-up %s: could not cancel at Stripe: %s", top_up.pk, type(exc).__name__)
    minutes = settings.TOPUP_WINDOW_MINUTES
    if TopUp.objects.filter(pk=top_up.pk, status__in=OPEN).update(status="expired"):
        log(top_up, "expired", f"Not paid within {minutes} minutes, so it expired. Nothing was charged")


def cancel(top_up, by="the business"):
    """The business closed the payment window. Cancels the Stripe payment so it can't be paid later."""
    if top_up.status not in OPEN:
        return top_up
    if top_up.provider == "stripe" and top_up.stripe_payment_intent:
        try:
            client().PaymentIntent.cancel(top_up.stripe_payment_intent)
        except stripe.StripeError:
            return sync(top_up)  # it may have been paid already: then it stays paid
    if TopUp.objects.filter(pk=top_up.pk, status__in=OPEN).update(status="cancelled"):
        log(top_up, "cancelled", f"Cancelled by {by}. Nothing was charged")
    top_up.refresh_from_db()
    return top_up


# ---------------------------------------------------------------------------
# Stripe webhook: POST /v1/stripe/webhook/
# ---------------------------------------------------------------------------

WEBHOOK_EVENTS = ["payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.processing", "payment_intent.canceled"]


@csrf_exempt
def stripe_webhook(request):
    """Stripe tells us about a payment. The signature proves it came from Stripe; anything else is refused."""
    if request.method != "POST":
        return HttpResponse(status=405)
    if not settings.STRIPE_WEBHOOK_SECRET:
        return HttpResponse("Webhook secret not set", status=400)
    try:
        event = stripe.Webhook.construct_event(request.body, request.headers.get("Stripe-Signature", ""), settings.STRIPE_WEBHOOK_SECRET)
    except (ValueError, stripe.SignatureVerificationError):
        logger.warning("Stripe webhook with a bad signature refused")
        return HttpResponse("Bad signature", status=400)

    if event["type"] not in WEBHOOK_EVENTS:
        return HttpResponse(status=200)  # not one we use; tell Stripe it arrived
    intent = event["data"]["object"]
    top_up = TopUp.objects.filter(stripe_payment_intent=intent["id"]).first()
    if top_up is None:
        return HttpResponse(status=200)
    if TopUpEvent.objects.filter(top_up=top_up, stripe_event_id=event["id"]).exists():
        return HttpResponse(status=200)  # Stripe sent this one again: already handled
    log(top_up, "webhook", f"Stripe sent {event['type']}", "stripe", event["id"])
    # Re-read the intent from Stripe (with the card) instead of trusting the copy in the message.
    sync(top_up, source="stripe")
    return HttpResponse(json.dumps({"received": True}), content_type="application/json")


# ---------------------------------------------------------------------------
# Shapes
# ---------------------------------------------------------------------------


def stripe_url(top_up):
    """A link to this payment in Stripe's dashboard (for admins)."""
    if not top_up.stripe_payment_intent:
        return None
    mode = "test/" if settings.STRIPE_SECRET_KEY.startswith("sk_test") else ""
    return f"https://dashboard.stripe.com/{mode}payments/{top_up.stripe_payment_intent}"


def event_json(e):
    return {"kind": e.kind, "text": e.text, "source": e.source, "at": e.created_at.isoformat().replace("+00:00", "Z")}


def top_up_json(top_up, events=True, admin=False):
    data = {
        "id": str(top_up.pk),
        "amount": top_up.amount_cents / 100,
        "environment": top_up.environment,
        "status": top_up.status,
        "provider": top_up.provider,
        "card": card_text(top_up) or None,
        "failureReason": top_up.failure_reason or None,
        "createdAt": top_up.created_at.isoformat().replace("+00:00", "Z"),
        "expiresAt": top_up.expires_at.isoformat().replace("+00:00", "Z") if top_up.expires_at else None,
        "paidAt": top_up.paid_at.isoformat().replace("+00:00", "Z") if top_up.paid_at else None,
    }
    if events:
        data["events"] = [event_json(e) for e in top_up.events.all()]
    if admin:
        profile = getattr(top_up.business, "aerrand_user", None)
        data["business"] = profile.business_name if profile else top_up.business.email
        data["businessId"] = str(top_up.business_id)
        data["stripeUrl"] = stripe_url(top_up)
        data["paymentIntent"] = top_up.stripe_payment_intent or None
    return data
