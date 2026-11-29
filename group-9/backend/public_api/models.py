import uuid

from django.conf import settings
from django.db import models


class Quote(models.Model):
    """A price given by POST /v1/quotes. Stored in `api_quotes`. Valid for 15 minutes, usable once."""

    quote_id = models.CharField(max_length=40, unique=True)  # "qt_..."
    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="api_quotes")
    environment = models.CharField(max_length=4)  # "test" or "live", from the key that asked
    kind = models.CharField(max_length=10)  # "route" or "parcel"
    locations = models.JSONField(default=dict)  # the quoted pickup and stops, to compare at booking time
    response = models.JSONField(default=dict)  # exactly what we returned to the business
    route_price_cents = models.IntegerField()  # before tax
    hst_cents = models.IntegerField()
    charge_total_cents = models.IntegerField()  # what the business pays, tax in
    over_van_capacity = models.BooleanField(default=False)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "api_quotes"


class Errand(models.Model):
    """One delivery stop. A multi-stop route is several errands sharing a batch_id. Stored in `api_errands`."""

    errand_id = models.UUIDField(default=uuid.uuid4, unique=True)
    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="api_errands")
    test_mode = models.BooleanField(default=False)
    api_key_prefix = models.CharField(max_length=24, blank=True)  # which key booked it, e.g. aer_test_7Kc2Qm
    quote_id = models.CharField(max_length=40)
    reference = models.CharField(max_length=255, blank=True)
    status = models.CharField(max_length=20, default="pending_payment")
    delivery_code = models.CharField(max_length=6)

    # Route (multi-stop) grouping. All None for a single drop-off.
    batch_id = models.UUIDField(null=True, blank=True)
    batch_index = models.IntegerField(null=True, blank=True)
    batch_size = models.IntegerField(null=True, blank=True)

    # Where from and where to: {"id", "label", "lat", "lng", "contact": {...}}
    pickup = models.JSONField(default=dict)
    dropoff = models.JSONField(default=dict)

    vehicle_type = models.CharField(max_length=20, blank=True)
    scheduled_at = models.DateTimeField(null=True, blank=True)
    parcel = models.JSONField(null=True, blank=True)  # single drop-off: {"size", "quantity", ...}
    parcels = models.JSONField(null=True, blank=True)  # multi-stop: {"small": 2, "medium": 1, ...}
    delivery_note = models.TextField(blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    distance_km = models.CharField(max_length=20, blank=True)

    # Money, in cents. Route totals are the same on every stop; price_cents is this stop's share.
    route_price_cents = models.IntegerField()
    hst_cents = models.IntegerField()
    charge_total_cents = models.IntegerField()
    price_cents = models.IntegerField()
    # What the Aerrander earns for the whole route, before tips (pricing.aerrander_payout). Same on every stop.
    aerrander_payout_cents = models.IntegerField(default=0)
    payment_method = models.CharField(max_length=20, default="invoice")
    payment_email = models.CharField(max_length=255, blank=True)
    payment_status = models.BooleanField(default=False)
    payment_reference = models.CharField(max_length=80, blank=True)  # e.g. "test_payment:..." once paid
    # Secret part of the test payment page link (checkout_link payments). Shared by all stops of a route.
    checkout_token = models.CharField(max_length=64, blank=True, db_index=True)
    wallet_refunded = models.BooleanField(default=False)  # this stop's share went back to the wallet (cancelled)

    # Fake drivers (drivers.py). One background job finds a driver and delivers; for a route it covers every stop.
    dispatching = models.BooleanField(default=False)  # a job is running for this errand
    dispatch_heartbeat_at = models.DateTimeField(null=True, blank=True)  # the job is alive; old = it stopped (server restart)
    driver_id = models.CharField(max_length=40, blank=True)  # Driver.driver_id once someone accepts
    # The road the driver takes to this stop, as [[lat, lng], ...] (from the pickup, or the previous stop of a route).
    route_line = models.JSONField(default=list, blank=True)

    checklists = models.JSONField(default=list, blank=True)  # [{"id", "title"}]
    tags = models.JSONField(default=list, blank=True)  # [{"id", "title"}]

    # The assigned driver, as shown in tracking (a copy, so old deliveries keep the details they had).
    driver = models.JSONField(null=True, blank=True)
    driver_location = models.JSONField(null=True, blank=True)  # {"lat", "lng", "heading", "updated_at"}
    proof_of_delivery = models.JSONField(null=True, blank=True)
    timeline = models.JSONField(default=list, blank=True)
    accepted_at = models.DateTimeField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    cancellation = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "api_errands"


class IdempotencyRecord(models.Model):
    """Remembers the response to a request sent with an Idempotency-Key, for 24 hours."""

    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    environment = models.CharField(max_length=4)
    key = models.CharField(max_length=255)
    path = models.CharField(max_length=255)  # e.g. "POST /v1/errands"
    response_status = models.IntegerField()
    response_body = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "api_idempotency_keys"
        unique_together = [("business", "environment", "key", "path")]


class Notification(models.Model):
    """A message for the business dashboard's bell, e.g. "Driver Sam O. assigned". Stored in `notifications`."""

    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications")
    kind = models.CharField(max_length=30)  # booked, driver_assigned, delivered, cancelled
    title = models.CharField(max_length=120)
    body = models.CharField(max_length=300, blank=True)
    errand_id = models.CharField(max_length=40, blank=True)
    test_mode = models.BooleanField(default=False)
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "notifications"
        ordering = ["-created_at"]


class WebhookEndpoint(models.Model):
    """A URL a business wants events sent to. Stored in `webhook_endpoints`."""

    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="webhook_endpoints")
    url = models.CharField(max_length=2048)
    description = models.CharField(max_length=255, blank=True)
    events = models.JSONField(default=list)  # event types, or ["*"] for all
    enabled = models.BooleanField(default=True)
    secret_encrypted = models.TextField()  # signing secret, encrypted (we need it again to sign)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "webhook_endpoints"


class WebhookAttempt(models.Model):
    """One try at sending one event to one endpoint. Stored in `webhook_attempts`."""

    endpoint = models.ForeignKey(WebhookEndpoint, on_delete=models.CASCADE, related_name="attempts")
    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="webhook_attempts")
    event_id = models.CharField(max_length=40)
    event_type = models.CharField(max_length=60)
    payload = models.JSONField()  # the event exactly as sent
    test_mode = models.BooleanField(default=False)
    attempt = models.IntegerField(default=1)  # 1 = first try, 2 = first retry, ...
    status_code = models.IntegerField(null=True, blank=True)  # None = no answer (timeout, connection error)
    latency_ms = models.IntegerField(default=0)
    error = models.CharField(max_length=300, blank=True)
    succeeded = models.BooleanField(default=False)
    next_retry_at = models.DateTimeField(null=True, blank=True)  # set when this failed and a retry is due
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "webhook_attempts"
        ordering = ["-created_at"]


class Wallet(models.Model):
    """A business's prepaid balance (fake money for now). One for test keys, one for live keys. Stored in `wallets`."""

    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="wallets")
    environment = models.CharField(max_length=4)  # "test" or "live"
    balance_cents = models.IntegerField(default=0)  # never below 0
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "wallets"
        unique_together = [("business", "environment")]


class WalletTransaction(models.Model):
    """Every change to a wallet: a top-up, a delivery charge or a refund. Stored in `wallet_transactions`."""

    transaction_id = models.CharField(max_length=40, unique=True)  # "wtx_..."
    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="wallet_transactions")
    environment = models.CharField(max_length=4)
    kind = models.CharField(max_length=10)  # topup, charge, refund or adjustment (an Aerrand admin, by hand)
    amount_cents = models.IntegerField()  # money in is positive, money out is negative
    balance_after_cents = models.IntegerField()
    errand_ids = models.JSONField(default=list, blank=True)  # the deliveries it was for (a route charge covers every stop)
    reference = models.CharField(max_length=255, blank=True)  # the business's order number, e.g. ORD-2045
    description = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "wallet_transactions"
        ordering = ["-created_at"]


class TopUp(models.Model):
    """Money a business is adding to its wallet. Stored in `wallet_topups`.

    Paid by card through Stripe (card_payments.py), or on the fake test payment page when Stripe isn't set up.
    It must be paid within settings.TOPUP_WINDOW_MINUTES, then it expires.
    """

    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="wallet_topups")
    environment = models.CharField(max_length=4)
    amount_cents = models.IntegerField()
    token = models.CharField(max_length=64, unique=True)
    # pending (waiting for the card), processing (card sent, Stripe is working), paid, expired or cancelled
    status = models.CharField(max_length=12, default="pending")
    provider = models.CharField(max_length=10, default="test")  # "stripe" or "test" (the fake payment page)
    stripe_payment_intent = models.CharField(max_length=80, blank=True, db_index=True)
    card_brand = models.CharField(max_length=20, blank=True)  # "visa": never more than brand and last 4 digits
    card_last4 = models.CharField(max_length=4, blank=True)
    failure_reason = models.CharField(max_length=255, blank=True)  # the last declined attempt, e.g. "Your card has insufficient funds."
    expires_at = models.DateTimeField(null=True, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "wallet_topups"


class TopUpEvent(models.Model):
    """One line of a top-up's log: created, card sent, declined, paid, expired... Stored in `wallet_topup_events`."""

    top_up = models.ForeignKey(TopUp, on_delete=models.CASCADE, related_name="events")
    kind = models.CharField(max_length=30)  # e.g. "created", "payment_failed", "paid" (see card_payments.EVENT_TEXT)
    text = models.CharField(max_length=300)
    source = models.CharField(max_length=10, default="server")  # server, stripe (a webhook) or browser
    stripe_event_id = models.CharField(max_length=80, blank=True, db_index=True)  # so a resent webhook is used once
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "wallet_topup_events"
        ordering = ["created_at"]


class Driver(models.Model):
    """A fake driver (Aerrander). Created the first time they're needed (drivers.py). Stored in `drivers`."""

    driver_id = models.CharField(max_length=40, unique=True)  # "drv_..."
    name = models.CharField(max_length=80)
    phone = models.CharField(max_length=20)
    rating = models.FloatField(default=4.8)
    vehicle_type = models.CharField(max_length=20)
    vehicle_model = models.CharField(max_length=60)
    plate_number = models.CharField(max_length=20)
    total_deliveries = models.IntegerField(default=0)
    online = models.BooleanField(default=True)  # offline drivers get no offers
    auto_answer = models.BooleanField(default=True)  # answers offers by itself; off = an admin answers on the Drivers page
    manual_driving = models.BooleanField(default=False)  # someone drives it from the driver app: steps wait for their taps
    accept_chance = models.IntegerField(default=80)  # percent, for automatic answers
    current_job = models.CharField(max_length=40, blank=True)  # the job (route or errand id) they're doing; "" = free
    lat = models.FloatField(default=42.3149)  # where the driver is now
    lng = models.FloatField(default=-83.0364)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "drivers"


class DriverOffer(models.Model):
    """A delivery offered to one driver. They accept or reject it, or it expires. Stored in `driver_offers`."""

    driver = models.ForeignKey(Driver, on_delete=models.CASCADE, related_name="offers")
    job = models.CharField(max_length=40)  # batch_id for a route, otherwise the errand_id
    errand_ids = models.JSONField(default=list)
    summary = models.JSONField(default=dict)  # business, reference, pickup, dropoff, stops, total: for the admin page
    status = models.CharField(max_length=10, default="pending")  # pending, accepted, rejected, expired, withdrawn
    answered_by = models.CharField(max_length=80, blank=True)  # "driver", "admin:<username>" or "timeout"
    expires_at = models.DateTimeField()
    answered_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "driver_offers"
        ordering = ["-created_at"]


class ShowcaseRun(models.Model):
    """The current showcase run (/showcase): the demo key and webhook secret, kept encrypted. Stored in `showcase_runs`."""

    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="showcase_runs")
    key_encrypted = models.TextField(blank=True)
    webhook_secret_encrypted = models.TextField(blank=True)
    errand_id = models.CharField(max_length=40, blank=True)
    checkout_url = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "showcase_runs"


class WebhookReceipt(models.Model):
    """A webhook the showcase's built-in test receiver got. Stored in `showcase_webhook_receipts`."""

    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="showcase_receipts")
    event_id = models.CharField(max_length=40)
    event_type = models.CharField(max_length=60)
    errand_id = models.CharField(max_length=40, blank=True)
    headers = models.JSONField(default=dict)
    body = models.JSONField(default=dict)
    signature_valid = models.BooleanField(default=False)
    received_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "showcase_webhook_receipts"
        ordering = ["-received_at"]


class PricingSettings(models.Model):
    """Prices an Aerrand admin changed in the admin console (pricing.SETTINGS has the launch values).

    One row, name="current". Stored in `pricing_settings`.
    """

    name = models.CharField(max_length=20, unique=True, default="current")
    values = models.JSONField(default=dict)  # only the changed ones, e.g. {"per_km_rate": "1.40"}
    updated_by = models.CharField(max_length=150, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "pricing_settings"
