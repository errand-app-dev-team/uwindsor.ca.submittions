from django.contrib.auth import get_user_model
from django.core import signing
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import authentication, exceptions

SALT = "accounts.auth-token"
MAX_AGE = 60 * 60 * 24 * 7  # 7 days


def make_token(user):
    return signing.dumps({"uid": str(user.pk)}, salt=SALT)


class TokenAuthentication(authentication.BaseAuthentication):
    """Reads 'Authorization: Bearer <token>'."""

    def authenticate(self, request):
        parts = authentication.get_authorization_header(request).split()
        if not parts or parts[0].lower() != b"bearer":
            return None
        if len(parts) != 2:
            raise exceptions.AuthenticationFailed("Invalid token header.")
        token = parts[1].decode()
        try:
            data = signing.loads(token, salt=SALT, max_age=MAX_AGE)
        except signing.BadSignature:
            raise exceptions.AuthenticationFailed("Invalid or expired token.")

        User = get_user_model()
        try:
            user = User.objects.get(pk=data["uid"])
        except (User.DoesNotExist, ValueError, TypeError, DjangoValidationError):
            raise exceptions.AuthenticationFailed("User not found.")
        if not user.is_active:
            raise exceptions.AuthenticationFailed("User is inactive.")
        return (user, token)

    def authenticate_header(self, request):
        return "Bearer"