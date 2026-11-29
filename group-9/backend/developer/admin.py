from django.contrib import admin

from .models import ApiKey


@admin.register(ApiKey)
class ApiKeyAdmin(admin.ModelAdmin):
    """Staff can see keys and revoke one (set status to revoked). The secret is never stored, so it can't be shown."""

    list_display = ("name", "prefix", "environment", "owner", "status", "created_at", "last_used_at")
    list_filter = ("environment", "status")
    search_fields = ("name", "prefix", "owner__email")
    fields = ("name", "prefix", "environment", "owner", "scopes", "status", "expires_at", "created_at", "last_used_at", "revoked_at")
    readonly_fields = ("name", "prefix", "environment", "owner", "scopes", "created_at", "last_used_at", "revoked_at")

    def has_add_permission(self, request):
        return False  # keys are created by businesses in the dashboard
