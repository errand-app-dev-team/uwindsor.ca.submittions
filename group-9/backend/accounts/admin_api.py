"""API for the Aerrand admin page (/admin in the frontend).

Admins come from the `aerrand_admins` collection. After logging in they get a token,
sent as "Authorization: Bearer <token>" on every admin request.

    POST  /v1/admin/login/                               {username, password}
    GET   /v1/admin/me/
    GET   /v1/admin/verifications/
    POST  /v1/admin/verifications/<id>/approve/
    POST  /v1/admin/verifications/<id>/reject/           {reason}
    POST  /v1/admin/verifications/<id>/request-info/     {message}
    POST  /v1/admin/verifications/<id>/notes/            {text}
    PATCH /v1/admin/verifications/<id>/                  {checks: {...}}
"""

import uuid

from django.core import signing
from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone
from rest_framework import authentication, exceptions, permissions, status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import AerrandAdmin, BusinessVerification
from .views import verification_data

ADMIN_SALT = "accounts.admin-token"  # different from business tokens, so they can't be swapped
ADMIN_TOKEN_MAX_AGE = 60 * 60 * 12  # 12 hours
CHECK_KEYS = ["nameMatches", "worksAtBusiness", "profileLooksReal", "websiteWorks"]


# ---------------------------------------------------------------------------
# Login token
# ---------------------------------------------------------------------------


def make_admin_token(admin):
    return signing.dumps({"aid": str(admin.pk)}, salt=ADMIN_SALT)


class AdminTokenAuthentication(authentication.BaseAuthentication):
    def authenticate(self, request):
        parts = authentication.get_authorization_header(request).split()
        if not parts or parts[0].lower() != b"bearer" or len(parts) != 2:
            return None
        try:
            data = signing.loads(parts[1].decode(), salt=ADMIN_SALT, max_age=ADMIN_TOKEN_MAX_AGE)
        except signing.BadSignature:
            raise exceptions.AuthenticationFailed("Your admin session has ended. Log in again.")
        try:
            admin = AerrandAdmin.objects.get(pk=data["aid"], is_active=True)
        except (AerrandAdmin.DoesNotExist, DjangoValidationError, ValueError, TypeError):
            raise exceptions.AuthenticationFailed("Your admin session has ended. Log in again.")
        return (admin, parts[1].decode())

    def authenticate_header(self, request):
        return "Bearer"


class IsAerrandAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return isinstance(request.user, AerrandAdmin)


class AdminView(APIView):
    """Base for every admin endpoint: must be logged in as someone in aerrand_admins."""

    authentication_classes = [AdminTokenAuthentication]
    permission_classes = [IsAerrandAdmin]


def admin_data(admin):
    return {"id": str(admin.pk), "username": admin.username, "name": admin.full_name or admin.username}


def admin_verification_data(v):
    """Everything the admin page shows, including the private review data."""
    data = verification_data(v)
    data["checks"] = {key: bool((v.checks or {}).get(key)) for key in CHECK_KEYS}
    data["notes"] = v.notes or []
    data["activity"] = v.activity or []
    return data


# ---------------------------------------------------------------------------
# Login
# ---------------------------------------------------------------------------


class AdminLoginView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        username = str(request.data.get("username", "")).strip()
        password = str(request.data.get("password", ""))
        admin = AerrandAdmin.objects.filter(username=username, is_active=True).first()
        if admin is None or not admin.check_password(password):
            return Response({"detail": "Wrong username or password."}, status=status.HTTP_401_UNAUTHORIZED)

        admin.last_login = timezone.now()
        admin.save()  # also hashes a plain password that was typed into the database
        return Response({"admin": admin_data(admin), "token": make_admin_token(admin)})


class AdminMeView(AdminView):
    def get(self, request):
        return Response(admin_data(request.user))


# ---------------------------------------------------------------------------
# Business verification review
# ---------------------------------------------------------------------------


def find_verification(verification_id):
    try:
        return BusinessVerification.objects.select_related("user").get(pk=verification_id)
    except (BusinessVerification.DoesNotExist, DjangoValidationError, ValueError, TypeError):
        raise exceptions.NotFound("That request no longer exists.")


def required_text(request, field, min_length, label):
    text = str(request.data.get(field, "")).strip()
    if len(text) < min_length:
        raise exceptions.ValidationError({field: [f"{label} must be at least {min_length} characters."]})
    return text


class VerificationListView(AdminView):
    def get(self, request):
        requests = BusinessVerification.objects.select_related("user").order_by("-updated_at")
        return Response([admin_verification_data(v) for v in requests])


class VerificationChecksView(AdminView):
    """PATCH: tick or untick the reviewer's checks."""

    def patch(self, request, verification_id):
        verification = find_verification(verification_id)
        new_checks = request.data.get("checks") or {}
        checks = dict(verification.checks or {})
        for key in CHECK_KEYS:
            if key in new_checks:
                checks[key] = bool(new_checks[key])
        verification.checks = checks
        verification.save()
        return Response(admin_verification_data(verification))


class VerificationActionView(AdminView):
    """POST approve / reject / request-info / notes."""

    def post(self, request, verification_id, action):
        verification = find_verification(verification_id)
        admin_name = request.user.full_name or request.user.username

        if action == "notes":
            text = required_text(request, "text", 1, "The note")
            note = {"id": uuid.uuid4().hex[:12], "author": admin_name, "text": text, "at": timezone.now().isoformat()}
            verification.notes = [note] + list(verification.notes or [])
            verification.log("note", "Added an internal note", admin_name)
            verification.save()
            return Response(admin_verification_data(verification))

        if verification.status == "approved":
            return Response({"detail": "This business is already approved."}, status=status.HTTP_409_CONFLICT)

        if action == "approve":
            verification.status = "approved"
            verification.message_to_business = ""
            verification.log("approved", "Approved. API access turned on.", admin_name)
        elif action == "reject":
            reason = required_text(request, "reason", 10, "The reason")
            verification.status = "rejected"
            verification.message_to_business = reason
            verification.log("rejected", f"Rejected: {reason}", admin_name)
        elif action == "request-info":
            message = required_text(request, "message", 10, "The message")
            verification.status = "more_info"
            verification.message_to_business = message
            verification.log("more_info", f"Asked for more info: {message}", admin_name)
        else:
            raise exceptions.NotFound()

        verification.reviewed_by = request.user.username
        verification.reviewed_at = timezone.now()
        verification.save()  # approving also gives the business access (see BusinessVerification.save)

        from emails import sender

        kind = {"approve": "verification_approved", "reject": "verification_rejected", "request-info": "verification_more_info"}[action]
        sender.to_business(kind, verification.user, {"business": verification.business_name, "message": verification.message_to_business})
        return Response(admin_verification_data(verification))