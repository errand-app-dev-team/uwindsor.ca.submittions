from datetime import timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AerrandUser
from accounts.tokens import TokenAuthentication

from .authentication import ApiKeyAuthentication
from .keys import generate_key, hash_key
from .models import ApiKey, ApiRequestLog
from .permissions import HasApiScope
from .request_log import RequestLogMixin
from .serializers import MAX_ACTIVE_KEYS_PER_ENVIRONMENT, CreateKeySerializer, key_to_dict


def key_alert(user, api_key, action):
    """Security email for every key change. Shows the prefix only, never the key."""
    from emails import sender

    sender.to_business(
        "api_key_event",
        user,
        {"action": action, "name": api_key.name, "prefix": api_key.prefix, "environment": api_key.environment, "when": sender.when()},
    )

ROTATE_GRACE = timedelta(hours=24)  # old key keeps working this long after a rotate


def error(message, code):
    return Response({"detail": message}, status=code)


def create_api_key(owner, name, environment, scopes, expires_at):
    """Make a new key, save only its hash, and return (ApiKey, full_key)."""
    full_key, prefix = generate_key(environment)
    api_key = ApiKey.objects.create(
        owner=owner,
        name=name,
        environment=environment,
        prefix=prefix,
        key_hash=hash_key(full_key),
        scopes=scopes,
        expires_at=expires_at,
    )
    return api_key, full_key


def get_own_key(user, key_id):
    """Find a key that belongs to this user. Someone else's key behaves as if it doesn't exist."""
    try:
        return ApiKey.objects.get(pk=key_id, owner=user)
    except (ApiKey.DoesNotExist, DjangoValidationError, ValueError, TypeError):
        return None


# ---------------------------------------------------------------------------
# Dashboard endpoints: the user is signed in with their normal login token.
# ---------------------------------------------------------------------------


class DashboardView(APIView):
    authentication_classes = [TokenAuthentication]
    permission_classes = [IsAuthenticated]


class ApiKeyListCreateView(DashboardView):
    def get(self, request):
        keys = ApiKey.objects.filter(owner=request.user).order_by("-created_at")
        return Response([key_to_dict(k) for k in keys])

    def post(self, request):
        serializer = CreateKeySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        active_keys = ApiKey.objects.filter(owner=request.user, status="active")
        if active_keys.filter(name__iexact=data["name"]).exists():
            return error("You already have a key with this name. Pick a different name.", status.HTTP_400_BAD_REQUEST)
        if active_keys.filter(environment=data["environment"]).count() >= MAX_ACTIVE_KEYS_PER_ENVIRONMENT:
            return error(
                f"You can have up to {MAX_ACTIVE_KEYS_PER_ENVIRONMENT} active {data['environment']} keys. Revoke one first.",
                status.HTTP_400_BAD_REQUEST,
            )

        days = data["expires_in_days"]
        expires_at = timezone.now() + timedelta(days=days) if days else None

        api_key, full_key = create_api_key(request.user, data["name"], data["environment"], data["scopes"], expires_at)
        key_alert(request.user, api_key, "created")
        # The only time the full key ever leaves the server.
        return Response({"key": key_to_dict(api_key), "secret": full_key}, status=status.HTTP_201_CREATED)


class ApiKeyRotateView(DashboardView):
    def post(self, request, key_id):
        old = get_own_key(request.user, key_id)
        if old is None:
            return error("That key no longer exists.", status.HTTP_404_NOT_FOUND)
        if old.status != "active" or old.is_expired():
            return error("Only active keys can be rotated.", status.HTTP_400_BAD_REQUEST)

        # The old key keeps working for 24 hours (or until it was due to expire, if sooner).
        grace_end = timezone.now() + ROTATE_GRACE
        new_expiry = old.expires_at
        old.status = "rotating"
        old.expires_at = min(grace_end, old.expires_at) if old.expires_at else grace_end
        old.save(update_fields=["status", "expires_at"])

        api_key, full_key = create_api_key(request.user, old.name, old.environment, old.scopes, new_expiry)
        key_alert(request.user, api_key, "rotated")
        return Response({"key": key_to_dict(api_key), "secret": full_key}, status=status.HTTP_201_CREATED)


class ApiKeyRevokeView(DashboardView):
    def delete(self, request, key_id):
        api_key = get_own_key(request.user, key_id)
        if api_key is None:
            return error("That key no longer exists.", status.HTTP_404_NOT_FOUND)
        if api_key.status != "revoked":
            api_key.status = "revoked"
            api_key.revoked_at = timezone.now()
            api_key.save(update_fields=["status", "revoked_at"])
            key_alert(request.user, api_key, "revoked")
        return Response(status=status.HTTP_204_NO_CONTENT)


LOG_DAYS = 7  # how long API request logs are kept
MAX_LOG_ROWS = 500


class ApiLogListView(DashboardView):
    """GET /v1/api-logs/: this business's API requests from the last 7 days, newest first.

    Optional filters:
      ?environment=test|live
      ?errors=true                only failed requests (status 400 or higher)
      ?key=aer_test_7Kc2Qm        only requests made with this key (its prefix)
      ?from=<ISO time>&to=<ISO time>   only requests in this time range (the dashboard sends one day)
    """

    def get(self, request):
        week_ago = timezone.now() - timedelta(days=LOG_DAYS)
        ApiRequestLog.objects.filter(created_at__lt=week_ago).delete()  # keep only 7 days

        logs = ApiRequestLog.objects.filter(business=request.user, created_at__gte=week_ago)
        params = request.query_params
        if params.get("environment") in ("test", "live"):
            logs = logs.filter(environment=params["environment"])
        if params.get("errors") == "true":
            logs = logs.filter(status_code__gte=400)
        if params.get("key"):
            logs = logs.filter(key_prefix=params["key"])
        start, end = parse_datetime(params.get("from") or ""), parse_datetime(params.get("to") or "")
        if start:
            logs = logs.filter(created_at__gte=start)
        if end:
            logs = logs.filter(created_at__lt=end)

        return Response(
            [
                {
                    "id": log.request_id,
                    "at": log.created_at,
                    "method": log.method,
                    "path": log.path,
                    "status": log.status_code,
                    "errorCode": log.error_code or None,
                    "latencyMs": log.duration_ms,
                    "keyPrefix": log.key_prefix,
                    "environment": log.environment,
                }
                for log in logs.order_by("-created_at")[:MAX_LOG_ROWS]
            ]
        )


# ---------------------------------------------------------------------------
# Public API endpoints: called by the business's software with an API key.
# ---------------------------------------------------------------------------


class PublicApiView(RequestLogMixin, APIView):
    """Base for every public endpoint. Set `required_scope` on a view to need a permission."""

    authentication_classes = [ApiKeyAuthentication]
    permission_classes = [IsAuthenticated, HasApiScope]
    required_scope = None


class MeView(PublicApiView):
    """GET /v1/me: lets a developer check their key works. Any valid key may call it."""

    def get(self, request):
        api_key = request.auth
        profile = AerrandUser.objects.filter(user=request.user).first()
        return Response(
            {
                "key": {
                    "name": api_key.name,
                    "prefix": api_key.prefix,
                    "environment": api_key.environment,
                    "scopes": api_key.scopes,
                },
                "business": profile.business_name if profile else "",
                "approval_status": profile.approval_status if profile else "pending",
                "test_mode": api_key.environment == "test",
            }
        )