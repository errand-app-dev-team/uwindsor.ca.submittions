import hmac
import uuid

from django.conf import settings
from django.contrib.auth.hashers import check_password, identify_hasher, make_password
from django.db import models
from django.utils import timezone


class AerrandUser(models.Model):
    """Aerrand details for each registered user. Stored in the `aerrand_users` collection.

    Login and password stay in Django's `auth_user`; this holds everything else.
    """

    APPROVAL_CHOICES = [
        ("pending", "Pending"),
        ("approved", "Approved"),
        ("rejected", "Rejected"),
        ("suspended", "Suspended"),  # an Aerrand admin switched off API access (admin Businesses page)
    ]

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="aerrand_user")
    full_name = models.CharField(max_length=150)
    email = models.EmailField(max_length=150)
    business_name = models.CharField(max_length=150, blank=True)
    # New businesses start as "pending". They become "approved" only when an Aerrand admin
    # approves their business verification (see BusinessVerification.save). API keys,
    # webhooks and logs stay locked until then.
    approval_status = models.CharField(max_length=20, choices=APPROVAL_CHOICES, default="pending")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "aerrand_users"

    def __str__(self):
        return f"{self.full_name} ({self.business_name})"


class BusinessVerification(models.Model):
    """A business's request to be verified. Stored in the `business_verifications` collection.

    The business fills the form in the dashboard. Aerrand admins review it on the admin
    page (/admin in the frontend) and change the status. Approving or rejecting also updates the user's
    approval_status in aerrand_users.
    """

    STATUS_CHOICES = [
        ("pending", "Pending review"),
        ("more_info", "Needs more info"),
        ("approved", "Approved"),
        ("rejected", "Rejected"),
    ]

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="verification")
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="pending")

    # About the business
    business_name = models.CharField(max_length=150)
    website = models.CharField(max_length=300, blank=True)
    business_type = models.CharField(max_length=60, blank=True)
    city = models.CharField(max_length=100, blank=True)
    monthly_volume = models.CharField(max_length=60, blank=True)
    description = models.TextField(max_length=500)

    # About the person applying
    applicant_name = models.CharField(max_length=150)
    applicant_title = models.CharField(max_length=150, blank=True)
    linkedin_url = models.CharField(max_length=300)
    phone = models.CharField(max_length=40, blank=True)

    # Written by Aerrand staff
    message_to_business = models.TextField(
        blank=True, help_text="Shown to the business. Required when rejecting or asking for more info."
    )
    # Review data for the admin page. Never shown to the business.
    checks = models.JSONField(default=dict, blank=True)  # {"nameMatches": true, ...}
    notes = models.JSONField(default=list, blank=True)  # [{"id", "author", "text", "at"}, ...] newest first
    activity = models.JSONField(default=list, blank=True)  # [{"id", "kind", "text", "actor", "at"}, ...] newest first
    reviewed_by = models.CharField(max_length=150, blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)

    submitted_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "business_verifications"
        ordering = ["-submitted_at"]

    def __str__(self):
        return f"{self.business_name} ({self.get_status_display()})"

    def log(self, kind, text, actor):
        """Add an entry to the top of the activity history (call save() afterwards)."""
        self.activity = [
            {"id": uuid.uuid4().hex[:12], "kind": kind, "text": text, "actor": actor, "at": timezone.now().isoformat()}
        ] + list(self.activity or [])

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        # Keep the user's access in step with the decision:
        #   approved             -> approved (API keys unlock)
        #   rejected             -> rejected
        #   pending / more_info  -> pending (also undoes an old "rejected" when the business resubmits)
        access = self.status if self.status in ("approved", "rejected") else "pending"
        AerrandUser.objects.filter(user=self.user).update(approval_status=access)


class AerrandAdmin(models.Model):
    """Aerrand staff who can log in to the admin page (/admin). Stored in `aerrand_admins`.

    You can add an admin straight in MongoDB Atlas with a plain password:
        { "username": "pruthvi", "password": "MyPassword123", "full_name": "Pruthviraj", "is_active": true }
    The first time they log in, the password is replaced with a secure hash.
    """

    is_authenticated = True  # lets Django REST Framework treat a signed-in admin as logged in

    username = models.CharField(max_length=150, unique=True)
    password = models.CharField(max_length=256)  # stored hashed after the first login or save
    full_name = models.CharField(max_length=150, blank=True)
    is_active = models.BooleanField(default=True)  # set to false to block this admin
    created_at = models.DateTimeField(auto_now_add=True, null=True)
    last_login = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "aerrand_admins"

    def __str__(self):
        return self.username

    def password_is_hashed(self):
        try:
            identify_hasher(self.password)
            return True
        except ValueError:
            return False

    def check_password(self, raw_password):
        if self.password_is_hashed():
            return check_password(raw_password, self.password)
        # Plain password typed into the database: compare, then hash it on save().
        return hmac.compare_digest(str(raw_password).encode(), self.password.encode())

    def save(self, *args, **kwargs):
        if self.password and not self.password_is_hashed():
            self.password = make_password(self.password)
        super().save(*args, **kwargs)