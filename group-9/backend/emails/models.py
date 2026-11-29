from django.conf import settings
from django.db import models


class EmailLog(models.Model):
    """Every email we tried to send, for the admin's Emails page. Stored in `email_log`."""

    business = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE, related_name="email_log")
    kind = models.CharField(max_length=40)  # which email, e.g. "topup_receipt" (see catalog.py)
    category = models.CharField(max_length=20)  # account, security, wallet, deliveries, webhooks, team
    to_address = models.CharField(max_length=255)  # who it was for
    sent_to = models.CharField(max_length=255, blank=True)  # where it really went (the test inbox while testing)
    subject = models.CharField(max_length=255)
    status = models.CharField(max_length=12, default="queued")  # queued, sent, failed, skipped, not_sent
    detail = models.CharField(max_length=300, blank=True)  # why it was skipped, or the error
    provider_id = models.CharField(max_length=80, blank=True)  # Resend's id for the email
    dedupe_key = models.CharField(max_length=120, blank=True)  # e.g. a webhook endpoint id, so we don't repeat ourselves
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "email_log"
        ordering = ["-created_at"]


class EmailPreferences(models.Model):
    """Which optional emails a business wants. Account and security emails are always sent."""

    business = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="email_preferences")
    wallet = models.BooleanField(default=True)  # top-up receipts, low balance, refunds
    deliveries = models.BooleanField(default=True)  # a delivery was cancelled because no driver accepted it
    webhooks = models.BooleanField(default=True)  # a webhook endpoint keeps failing

    class Meta:
        db_table = "email_preferences"
