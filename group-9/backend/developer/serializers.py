from rest_framework import serializers

from .models import SCOPES

EXPIRY_CHOICES = [30, 90, 365]  # days; None means "never"
MAX_ACTIVE_KEYS_PER_ENVIRONMENT = 10


class CreateKeySerializer(serializers.Serializer):
    name = serializers.CharField(max_length=64, trim_whitespace=True)
    environment = serializers.ChoiceField(choices=["test", "live"])
    scopes = serializers.ListField(child=serializers.ChoiceField(choices=SCOPES), allow_empty=False)
    expires_in_days = serializers.ChoiceField(choices=EXPIRY_CHOICES, allow_null=True, required=False, default=None)

    def validate_scopes(self, value):
        # Remove duplicates but keep the order the user picked.
        return list(dict.fromkeys(value))


def key_to_dict(api_key):
    """What the dashboard sees about a key. Never includes the secret or the hash."""
    return {
        "id": str(api_key.pk),
        "name": api_key.name,
        "prefix": api_key.prefix,
        "environment": api_key.environment,
        "scopes": api_key.scopes,
        "status": api_key.display_status(),
        "createdAt": api_key.created_at,
        "lastUsedAt": api_key.last_used_at,
        "expiresAt": api_key.expires_at,
    }
