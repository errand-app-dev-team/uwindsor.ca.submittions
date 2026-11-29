"""Email endpoints.

    Business dashboard (dashboard login):
      GET/PATCH /v1/dashboard/email-preferences/        {"wallet": true, "deliveries": true, "webhooks": false}

    Admin console (admin login):
      GET  /v1/admin/emails/?page=1&status=failed       every email we tried to send, newest first
      GET  /v1/admin/emails/previews/                   the list of email templates
      GET  /v1/admin/emails/previews/<kind>/            one template rendered with sample data
      POST /v1/admin/emails/previews/<kind>/send/       send that sample to the test inbox / team address
"""

from django.conf import settings
from rest_framework import exceptions
from rest_framework.response import Response

from accounts.admin_api import AdminView
from developer.views import DashboardView
from public_api.shapes import iso
from public_api.views_admin_wallet import page_params, paged

from . import sender
from .catalog import CATALOG
from .models import EmailLog, EmailPreferences

CATEGORY_TEXT = {
    "account": "Account",
    "security": "Security",
    "wallet": "Wallet",
    "deliveries": "Deliveries",
    "webhooks": "Webhooks",
    "team": "Aerrand team",
}


def prefs_json(prefs):
    return {"wallet": prefs.wallet, "deliveries": prefs.deliveries, "webhooks": prefs.webhooks}


class EmailPreferencesView(DashboardView):
    def get(self, request):
        prefs, _ = EmailPreferences.objects.get_or_create(business=request.user)
        return Response(prefs_json(prefs))

    def patch(self, request):
        prefs, _ = EmailPreferences.objects.get_or_create(business=request.user)
        body = request.data if isinstance(request.data, dict) else {}
        for field in ("wallet", "deliveries", "webhooks"):
            if isinstance(body.get(field), bool):
                setattr(prefs, field, body[field])
        prefs.save()
        return Response(prefs_json(prefs))


def log_row(log, names):
    return {
        "id": str(log.pk),
        "kind": log.kind,
        "title": CATALOG.get(log.kind, (None, None, log.kind))[2],
        "category": CATEGORY_TEXT.get(log.category, log.category),
        "business": names.get(log.business_id) if log.business_id else None,
        "to": log.to_address,
        "sentTo": log.sent_to or None,
        "subject": log.subject,
        "status": log.status,
        "detail": log.detail or None,
        "at": iso(log.created_at),
    }


class AdminEmailLogView(AdminView):
    def get(self, request):
        from accounts.models import AerrandUser

        logs = EmailLog.objects.all()
        if request.query_params.get("status") in ("sent", "failed", "skipped", "not_sent", "queued"):
            logs = logs.filter(status=request.query_params["status"])
        page, size = page_params(request)
        items, meta = paged(logs.order_by("-created_at"), page, size, logs.count())
        names = {p.user_id: p.business_name for p in AerrandUser.objects.all()}
        return Response(
            {
                **meta,
                "rows": [log_row(log, names) for log in items],
                "sending": settings.EMAILS_SEND,
                "testInbox": settings.EMAIL_TEST_INBOX or None,
                "from": settings.EMAIL_FROM,
            }
        )


class AdminEmailPreviewListView(AdminView):
    def get(self, request):
        return Response(
            [{"kind": kind, "title": title, "category": CATEGORY_TEXT[category]} for kind, (_, category, title, _) in CATALOG.items()]
        )


def find_kind(kind):
    if kind not in CATALOG:
        raise exceptions.NotFound("No email with that name.")
    return CATALOG[kind]


class AdminEmailPreviewView(AdminView):
    def get(self, request, kind):
        _, category, title, sample = find_kind(kind)
        subject, html, text = sender.render(kind, sample)
        return Response({"kind": kind, "title": title, "category": CATEGORY_TEXT[category], "subject": subject, "html": html, "text": text})


class AdminEmailPreviewSendView(AdminView):
    def post(self, request, kind):
        _, _, _, sample = find_kind(kind)
        to = settings.EMAIL_TEST_INBOX or settings.AERRAND_TEAM_EMAIL
        if not to:
            return Response({"detail": "Set EMAIL_TEST_INBOX or AERRAND_TEAM_EMAIL first."}, status=400)
        log = sender.send(kind, to, sample)
        return Response({"status": log.status, "to": log.sent_to or to, "detail": log.detail or None}, status=201)
