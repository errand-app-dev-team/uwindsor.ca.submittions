"""The showcase page (/showcase): the whole project in one live demo, for presentations.

    POST /v1/showcase/step/                 {"step": 1..6}  run one step, return what happened
    GET  /v1/showcase/state/                live panels: delivery, notifications, webhooks, logs
    POST /v1/showcase/reset/                delete all demo data
    POST /v1/showcase/webhook-receiver/     the built-in test receiver the demo webhook points at

Everything answers 404 unless settings.DEMO_MODE is on.

Each step makes the same HTTP requests a real business would (register, create a key, top up the
wallet, quote, book). They run inside this server through Django's request client, so the
request and response shown on the page are the real ones. Secrets in them are masked.
"""

import json
import secrets

from django.conf import settings
from django.contrib.auth import get_user_model
from django.http import Http404, JsonResponse
from django.test import Client
from django.views.decorators.csrf import csrf_exempt
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import BusinessVerification
from accounts.tokens import make_token
from developer.models import ApiRequestLog

from . import drivers, wallet
from .models import DriverOffer, Errand, Notification, ShowcaseRun, WebhookReceipt
from .shapes import iso, tracking
from .webhooks import decrypt, encrypt, signature_is_valid

User = get_user_model()

PICKUP = {"label": "Riverside Goods, 500 Ouellette Ave, Windsor, ON", "lat": "42.3149", "lng": "-83.0364"}
DROPOFF = {"label": "401 Sunset Ave, Windsor, ON", "lat": "42.3044", "lng": "-83.0661"}

STEPS = {
    1: ("Business registered and approved", "Riverside Goods signs up, sends its verification details, and an Aerrand admin approves it."),
    2: ("API key created", "The business creates a test API key and tells Aerrand where to send webhooks."),
    3: ("Wallet topped up", "The business adds $50 of test money to its prepaid wallet on Aerrand's test payment page."),
    4: ("A customer orders in the demo shop", "The shop asks Aerrand for a delivery price, then books it. The price comes from Aerrand, and it's paid from the wallet straight away."),
    5: ("A driver accepts and delivers", "Aerrand offers the delivery to one free driver at a time. When one accepts, they pick it up and deliver it. Every step updates the business's dashboard."),
    6: ("Webhook received", "Aerrand told the shop's server about each step. Here's the 'delivered' webhook, with its signature checked."),
}


def demo_only():
    if not settings.DEMO_MODE:
        raise Http404("The showcase is only available when DEMO_MODE is on.")


def demo_business():
    return User.objects.filter(username=settings.SHOWCASE_EMAIL).first()


def current_run():
    business = demo_business()
    return ShowcaseRun.objects.filter(business=business).order_by("-created_at").first() if business else None


def reset_demo():
    """Delete the demo business. Everything it owns (keys, deliveries, logs, webhooks...) goes with it."""
    User.objects.filter(username=settings.SHOWCASE_EMAIL).delete()


# ---------------------------------------------------------------------------
# Making real requests, and showing them safely
# ---------------------------------------------------------------------------


def mask(value):
    """Hide secrets in what we show: keys become aer_test_••••abcd, tokens and passwords become ••••."""
    if isinstance(value, dict):
        return {k: ("••••" if k in ("password", "token") else mask(v)) for k, v in value.items()}
    if isinstance(value, list):
        return [mask(v) for v in value]
    if isinstance(value, str) and value.startswith(("aer_test_", "aer_live_", "aer_whsec_")) and len(value) > 20:
        return value[: value.index("_", 4) + 1] + "••••" + value[-4:]
    return value


class Caller:
    """Makes requests to this same server, the way a business's software would, and records them."""

    def __init__(self, request):
        self.client = Client(HTTP_HOST=request.get_host())
        self.secure = request.is_secure()
        self.calls = []

    def call(self, method, path, body=None, token=None, form=False):
        headers = {"HTTP_AUTHORIZATION": f"Bearer {token}"} if token else {}
        shown_auth = None  # what the page shows for the Authorization header (never the real secret)
        if token:
            shown_auth = "Bearer " + (mask(token) if token.startswith("aer_") else "<dashboard login>")
        if method == "GET":
            response = self.client.get(path, secure=self.secure, **headers)
        elif form:  # an HTML form, like the test payment page's Pay button
            response = self.client.post(path, body or {}, secure=self.secure, **headers)
        else:
            response = self.client.generic(
                method, path, json.dumps(body or {}), content_type="application/json", secure=self.secure, **headers
            )
        try:
            data = json.loads(response.content or b"null")
        except ValueError:
            data = "(HTML page: the test payment page)" if form else response.content.decode()[:200]
        self.calls.append(
            {
                "method": method,
                "path": path,
                "auth": shown_auth,
                "request": mask(body) if body is not None else None,
                "status": response.status_code,
                "response": mask(data),
            }
        )
        if response.status_code >= 400:
            raise StepFailed(f"{method} {path} returned {response.status_code}.")
        return data


class StepFailed(Exception):
    pass


# ---------------------------------------------------------------------------
# The six steps
# ---------------------------------------------------------------------------


def step_1(caller, request):
    reset_demo()  # always start from a clean demo business
    registered = caller.call(
        "POST",
        "/v1/auth/register/",
        {"name": "Riley Morgan", "business": "Riverside Goods (demo)", "email": settings.SHOWCASE_EMAIL, "password": secrets.token_urlsafe(16)},
    )
    token = registered["token"]
    caller.call(
        "POST",
        "/v1/auth/verification/",
        {
            "business_name": "Riverside Goods (demo)",
            "website": "https://riverside-goods.example",
            "business_type": "E-commerce store",
            "city": "Windsor, ON",
            "monthly_volume": "50–200 a month",
            "description": "We sell home goods online and deliver across Windsor the same day.",
            "applicant_name": "Riley Morgan",
            "applicant_title": "Owner",
            "linkedin_url": "https://www.linkedin.com/in/riley-morgan-demo",
            "phone": "+15195550123",
            "confirmed": True,
        },
        token=token,
    )
    # An Aerrand admin approves it (what the admin page's Approve button does).
    business = demo_business()
    verification = BusinessVerification.objects.get(user=business)
    verification.status = "approved"
    verification.reviewed_by = "showcase"
    verification.log("approved", "Approved. API access turned on.", "Aerrand admin (showcase)")
    verification.save()
    ShowcaseRun.objects.create(business=business)


def step_2(caller, request):
    business, run = demo_business(), current_run()
    dashboard = make_token(business)
    created = caller.call(
        "POST",
        "/v1/api-keys/",
        {"name": "Demo shop server", "environment": "test", "scopes": ["quotes:read", "aerrands:read", "aerrands:write", "aerrands:cancel", "wallet:read"]},
        token=dashboard,
    )
    endpoint = caller.call(
        "POST",
        "/v1/dashboard/webhooks/",
        {"url": request.build_absolute_uri("/v1/showcase/webhook-receiver/"), "description": "Demo shop server", "events": ["*"]},
        token=dashboard,
    )
    run.key_encrypted = encrypt(created["secret"])
    run.webhook_secret_encrypted = encrypt(endpoint["secret"])
    run.save()


def step_3(caller, request):
    business, run = demo_business(), current_run()
    top_up = caller.call("POST", "/v1/dashboard/wallet/top-up/", {"amount": 50, "environment": "test"}, token=make_token(business))
    caller.call("POST", top_up["checkoutUrl"], {"action": "pay"}, form=True)
    caller.call("GET", "/v1/wallet", token=decrypt(run.key_encrypted))


def step_4(caller, request):
    run = current_run()
    key = decrypt(run.key_encrypted)
    quote = caller.call(
        "POST",
        "/v1/quotes",
        {"pickup": {"lat": 42.3149, "lng": -83.0364}, "stops": [{"lat": 42.3044, "lng": -83.0661, "parcels": {"small": 2, "medium": 1}}]},
        token=key,
    )
    booked = caller.call(
        "POST",
        "/v1/errands",
        {
            "quote_id": quote["quote_id"],
            "reference": "SHOP-1001",
            "pickup": {**PICKUP, "contact": {"name": "Riverside Goods", "phone_number": "+15195550137", "preference": "pickup"}},
            "dropoff": {**DROPOFF, "contact": {"name": "Jordan Alvarez", "phone_number": "+15195550188", "preference": "leave_at_door"}},
            "parcel": {"size": "medium", "quantity": 3, "description": "2 x Stoneware mug, 1 x Potted monstera"},
            "payment": {"method": "wallet"},
        },
        token=key,
    )
    run.errand_id = booked["errand_id"]
    run.save()
    caller.call("GET", "/v1/wallet", token=key)


def step_5(caller, request):
    run = current_run()
    errand = Errand.objects.get(errand_id=run.errand_id)
    drivers.launch(errand)  # normally already running (it starts when the booking is paid); this makes sure
    caller.call("GET", f"/v1/errands/{run.errand_id}/tracking", token=decrypt(run.key_encrypted))


STEP_FUNCTIONS = {1: step_1, 2: step_2, 3: step_3, 4: step_4, 5: step_5}


def step_6_result():
    """The 'delivered' webhook the test receiver got, if it has arrived."""
    run = current_run()
    receipt = WebhookReceipt.objects.filter(business=run.business, event_type="errand.delivered").first() if run else None
    if receipt is None:
        return {"done": False, "calls": []}
    return {
        "done": True,
        "calls": [
            {
                "method": "POST",
                "path": "/v1/showcase/webhook-receiver/  (the shop's server)",
                "auth": None,
                "request": {"headers": receipt.headers, "body": receipt.body},
                "status": 200,
                "response": {"signature_valid": receipt.signature_valid},
            }
        ],
    }


# ---------------------------------------------------------------------------
# Views
# ---------------------------------------------------------------------------


class ShowcaseView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        demo_only()


class StepView(ShowcaseView):
    def post(self, request):
        number = request.data.get("step") if isinstance(request.data, dict) else None
        if number not in STEPS:
            return Response({"detail": "Send a step from 1 to 6."}, status=400)
        if number > 1 and current_run() is None:
            return Response({"detail": "Run step 1 first."}, status=409)

        title, explanation = STEPS[number]
        if number == 6:
            return Response({"step": number, "title": title, "explanation": explanation, **step_6_result()})

        caller = Caller(request)
        try:
            STEP_FUNCTIONS[number](caller, request)
        except StepFailed as error:
            return Response({"step": number, "title": title, "done": False, "error": str(error), "calls": caller.calls}, status=502)
        return Response({"step": number, "title": title, "explanation": explanation, "done": True, "calls": caller.calls})


class StateView(ShowcaseView):
    def get(self, request):
        business, run = demo_business(), current_run()
        errand = Errand.objects.filter(errand_id=run.errand_id).first() if run and run.errand_id else None
        return Response(
            {
                "business": business.aerrand_user.business_name if business else None,
                "delivery": tracking(errand) if errand else None,
                "paid": errand.payment_status if errand else False,
                "walletBalance": wallet.balance_cents(business, "test") / 100 if business else None,
                "map": {
                    "pickup": {"lat": float(errand.pickup["lat"]), "lng": float(errand.pickup["lng"])},
                    "dropoff": {"lat": float(errand.dropoff["lat"]), "lng": float(errand.dropoff["lng"])},
                    "routeLine": errand.route_line or [],
                }
                if errand
                else None,
                "driverOffers": [
                    {"driver": o.driver.name, "vehicle": o.driver.vehicle_type, "status": o.status, "at": iso(o.created_at)}
                    for o in DriverOffer.objects.filter(job=run.errand_id).select_related("driver").order_by("created_at")
                ]
                if errand
                else [],
                "notifications": [
                    {"title": n.title, "body": n.body, "at": iso(n.created_at)}
                    for n in Notification.objects.filter(business=business).order_by("-created_at")[:6]
                ]
                if business
                else [],
                "webhooks": [
                    {"type": r.event_type, "at": iso(r.received_at), "signatureValid": r.signature_valid}
                    for r in WebhookReceipt.objects.filter(business=business).order_by("-received_at")[:8]
                ]
                if business
                else [],
                "logs": [
                    {"method": log.method, "path": log.path, "status": log.status_code, "ms": log.duration_ms, "at": iso(log.created_at)}
                    for log in ApiRequestLog.objects.filter(business=business).order_by("-created_at")[:8]
                ]
                if business
                else [],
            }
        )


class ResetView(ShowcaseView):
    def post(self, request):
        reset_demo()
        return Response(status=204)


@csrf_exempt
def webhook_receiver(request):
    """Stands in for the shop's own server: accepts webhooks for the demo business and checks the signature."""
    demo_only()
    run = current_run()
    if request.method != "POST" or run is None or not run.webhook_secret_encrypted:
        raise Http404()
    valid = signature_is_valid(decrypt(run.webhook_secret_encrypted), request.headers.get("Aerrand-Signature", ""), request.body)
    try:
        body = json.loads(request.body)
    except ValueError:
        body = {}
    WebhookReceipt.objects.create(
        business=run.business,
        event_id=body.get("id", ""),
        event_type=body.get("type", ""),
        errand_id=(body.get("data") or {}).get("errand_id") or "",
        headers={name: request.headers.get(name, "") for name in ["Aerrand-Signature", "Aerrand-Event-Id", "Aerrand-Event-Type"]},
        body=body,
        signature_valid=valid,
    )
    return JsonResponse({"received": True, "signature_valid": valid}, status=200 if valid else 400)
