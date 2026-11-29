"""Lets people in the `aerrand_admins` collection log in to the admin panel (/admin/).

Django admin's login page calls authenticate() on every backend in AUTHENTICATION_BACKENDS.
This one checks the username and password against aerrand_admins.
"""

from django.contrib.auth import get_user_model
from django.contrib.auth.backends import ModelBackend
from django.utils import timezone

from .models import AerrandAdmin

# Prefix for the behind-the-scenes Django user, so it can never clash with a business email.
LINKED_USER_PREFIX = "aerrand-admin:"


class AerrandAdminBackend:
    def authenticate(self, request, username=None, password=None, **kwargs):
        # Only for the admin panel login. Business logins (/v1/auth/login/) never use this.
        if request is None or not request.path.startswith("/django-admin/"):
            return None

        admin = AerrandAdmin.objects.filter(username=(username or "").strip(), is_active=True).first()
        if admin is None or not admin.check_password(password or ""):
            return None

        admin.last_login = timezone.now()
        admin.save()  # also hashes a plain password that was typed into the database

        # Django admin pages need a Django user. Keep one linked to this admin.
        User = get_user_model()
        user, created = User.objects.get_or_create(username=LINKED_USER_PREFIX + admin.username)
        if created:
            user.set_unusable_password()  # can only log in through this backend
        user.first_name = admin.full_name
        user.is_staff = True
        user.is_superuser = True
        user.is_active = True
        user.save()
        return user

    def get_user(self, user_id):
        User = get_user_model()
        user = User.objects.filter(pk=user_id).first()
        if user is None or not user.username.startswith(LINKED_USER_PREFIX):
            return None
        # If the admin was deleted or blocked in aerrand_admins, end their session.
        username = user.username[len(LINKED_USER_PREFIX):]
        if not AerrandAdmin.objects.filter(username=username, is_active=True).exists():
            return None
        return user


class BusinessUserBackend(ModelBackend):
    """Django's normal login check (auth_user), used for business logins.

    It is switched off on the admin panel, so only aerrand_admins can log in there.
    """

    def authenticate(self, request, username=None, password=None, **kwargs):
        if request is not None and request.path.startswith("/django-admin/"):
            return None
        return super().authenticate(request, username=username, password=password, **kwargs)
