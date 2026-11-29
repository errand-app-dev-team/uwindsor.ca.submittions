from django.conf import settings
from django.db import models
from django.utils import timezone

# Every permission a key can have (TRD FR-AUTH-03). The dashboard shows the same list.
SCOPES = [
    "quotes:read",
    "aerrands:read",
    "aerrands:write",
    "aerrands:cancel",
    "wallet:read",
    "webhooks:manage",
]


class ApiKey(models.Model):
    """One developer API key. Stored in the `api_keys` collection.

    We never store the key itself, only its hash. The full key is shown to the user once.
    """

    ENVIRONMENT_CHOICES = [("test", "Test"), ("live", "Live")]
    STATUS_CHOICES = [("active", "Active"), ("rotating", "Rotating"), ("revoked", "Revoked")]

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="api_keys")
    name = models.CharField(max_length=64)
    environment = models.CharField(max_length=4, choices=ENVIRONMENT_CHOICES)
    prefix = models.CharField(max_length=24)  # e.g. "aer_test_7Kc2Qm", safe to show
    key_hash = models.CharField(max_length=64, unique=True)  # HMAC-SHA256 of the full key
    scopes = models.JSONField(default=list)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="active")
    expires_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "api_keys"

    def __str__(self):
        return f"{self.name} ({self.prefix}...)"

    def is_expired(self):
        return self.expires_at is not None and self.expires_at <= timezone.now()

    def display_status(self):
        """Status to show in the dashboard: an active key past its expiry shows as 'expired'."""
        if self.status != "revoked" and self.is_expired():
            return "expired"
        return self.status

class ApiRequestLog(models.Model):
    """One request made with an API key, shown on the dashboard's API logs page.

    Stored in `api_request_logs` and kept for 7 days. Never stores the full key, headers or bodies.
    """

    business = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="api_request_logs")
    request_id = models.CharField(max_length=40, unique=True)  # "req_...", also sent back as X-Request-Id
    key_prefix = models.CharField(max_length=24)  # e.g. "aer_test_7Kc2Qm", never the full key
    environment = models.CharField(max_length=4)  # "test" or "live"
    method = models.CharField(max_length=10)
    path = models.CharField(max_length=255)
    status_code = models.IntegerField()
    error_code = models.CharField(max_length=60, blank=True)  # e.g. "insufficient_scope"
    duration_ms = models.IntegerField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "api_request_logs"
        ordering = ["-created_at"]
