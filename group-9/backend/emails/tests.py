"""Tests for the email system. Nothing is really sent: EMAILS_SEND is off while testing, so every
email is written to EmailLog with status "not_sent". Tests that need "sending" turn it on and
replace the background sender with a fake."""

from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APITestCase

from accounts.models import AerrandAdmin, AerrandUser
from accounts.tokens import make_token
from public_api import wallet

from . import sender
from .catalog import CATALOG
from .models import EmailLog, EmailPreferences

User = get_user_model()


def make_business(email="owner@acme.test", name="Acme Store"):
    user = User.objects.create_user(username=email, email=email, password="pass-12345")
    AerrandUser.objects.create(user=user, full_name="Jordan Lee", email=email, business_name=name, approval_status="approved")
    return user


def kinds():
    return list(EmailLog.objects.order_by("created_at").values_list("kind", flat=True))


@override_settings(EMAIL_TEST_INBOX="", AERRAND_TEAM_EMAIL="team@aerrand.test")
class TemplateTests(APITestCase):
    def test_every_email_renders_with_its_sample_data(self):
        for kind, (_, _, title, sample) in CATALOG.items():
            with self.subTest(kind):
                subject, html, text = sender.render(kind, sample)
                self.assertTrue(subject)
                self.assertIn("<html", html)
                self.assertIn("Aerrand Developer API", html)
                self.assertNotIn("{{", html)  # no template tag left unfilled
                self.assertIn(CATALOG[kind][0](sample)["headline"], text)

    def test_optional_emails_link_to_email_settings(self):
        _, html, _ = sender.render("low_balance", CATALOG["low_balance"][3])
        self.assertIn("/dashboard/settings", html)
        _, html, _ = sender.render("welcome", CATALOG["welcome"][3])
        self.assertNotIn("Email settings", html)  # account emails can't be switched off

    def test_key_email_never_contains_a_full_key(self):
        data = {**CATALOG["api_key_event"][3], "prefix": "aer_test_7Kc2Qm"}
        _, html, text = sender.render("api_key_event", data)
        self.assertIn("aer_test_7Kc2Qm", html)
        self.assertNotRegex(html + text, r"aer_(test|live)_[A-Za-z0-9]{40}")


@override_settings(EMAIL_TEST_INBOX="", AERRAND_TEAM_EMAIL="team@aerrand.test")
class SendRuleTests(APITestCase):
    def setUp(self):
        self.business = make_business()

    def test_logged_but_not_sent_while_testing(self):
        log = sender.to_business("low_balance", self.business, {"environment": "test", "balance": 4.5})
        self.assertEqual(log.status, "not_sent")
        self.assertEqual(log.to_address, "owner@acme.test")
        self.assertEqual(log.category, "wallet")

    def test_business_can_switch_optional_emails_off(self):
        EmailPreferences.objects.create(business=self.business, wallet=False)
        self.assertEqual(sender.to_business("low_balance", self.business, {"environment": "test", "balance": 4.5}).status, "skipped")
        # Security emails ignore the settings.
        data = CATALOG["api_key_event"][3]
        self.assertEqual(sender.to_business("api_key_event", self.business, data).status, "not_sent")

    @override_settings(EMAIL_TEST_INBOX="inbox@team.test")
    def test_test_inbox_gets_everything_with_a_note(self):
        with patch.object(sender, "render", wraps=sender.render) as render:
            log = sender.to_business("low_balance", self.business, {"environment": "test", "balance": 4.5})
        self.assertEqual((log.to_address, log.sent_to), ("owner@acme.test", "inbox@team.test"))
        self.assertEqual(render.call_args.kwargs["redirected_from"], "owner@acme.test")
        _, html, _ = sender.render("low_balance", {"environment": "test", "balance": 4.5}, redirected_from="owner@acme.test")
        self.assertIn("owner@acme.test", html)

    @override_settings(EMAILS_SEND=True, RESEND_API_KEY="re_test")
    def test_once_per_stops_repeats(self):
        with patch.object(sender, "run_in_background") as background:
            first = sender.to_business("webhook_failing", self.business, CATALOG["webhook_failing"][3], dedupe_key="ep1", once_per=sender.ONE_DAY)
            again = sender.to_business("webhook_failing", self.business, CATALOG["webhook_failing"][3], dedupe_key="ep1", once_per=sender.ONE_DAY)
            other = sender.to_business("webhook_failing", self.business, CATALOG["webhook_failing"][3], dedupe_key="ep2", once_per=sender.ONE_DAY)
        self.assertEqual((first.status, again.status, other.status), ("queued", "skipped", "queued"))
        self.assertEqual(background.call_count, 2)

    @override_settings(EMAILS_SEND=True, RESEND_API_KEY="re_test")
    def test_resend_answer_updates_the_log(self):
        with patch.object(sender, "run_in_background") as background:
            log = sender.to_business("welcome", self.business, CATALOG["welcome"][3])
        args = background.call_args.args[1:]

        class Ok:
            status_code, content = 200, b"1"

            def json(self):
                return {"id": "email_123"}

        with patch("emails.sender.requests.post", return_value=Ok()) as post:
            sender.deliver(*args)
        self.assertEqual(post.call_args.kwargs["json"]["to"], ["owner@acme.test"])
        log.refresh_from_db()
        self.assertEqual((log.status, log.provider_id), ("sent", "email_123"))

    def test_no_address_sends_nothing(self):
        with override_settings(AERRAND_TEAM_EMAIL=""):
            self.assertIsNone(sender.to_team("team_new_business", CATALOG["team_new_business"][3]))


@override_settings(EMAIL_TEST_INBOX="", AERRAND_TEAM_EMAIL="team@aerrand.test")
class HookTests(APITestCase):
    """The actions that send an email really do."""

    def test_register_sends_welcome(self):
        response = self.client.post(
            "/v1/auth/register/", {"name": "Jordan Lee", "business": "Acme", "email": "new@acme.test", "password": "long-pass-123"}, format="json"
        )
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(kinds(), ["welcome"])

    def test_api_key_changes_send_security_emails(self):
        business = make_business()
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(business)}")
        body = {"name": "Storefront", "environment": "test", "scopes": ["quotes:read"], "expires_in_days": None}
        key_id = self.client.post("/v1/api-keys/", body, format="json").data["key"]["id"]
        self.client.delete(f"/v1/api-keys/{key_id}/")
        self.client.delete(f"/v1/api-keys/{key_id}/")  # already revoked: no second email
        self.assertEqual(kinds(), ["api_key_event", "api_key_event"])

    def test_wallet_changes_send_emails(self):
        business = make_business()
        top_up = wallet.start_top_up(business, "test", 3000)
        wallet.finish_top_up(top_up)
        wallet.charge(business, "test", 1500)  # $30 -> $15: crosses the $20 line
        wallet.adjust(business, "test", 500, "Goodwill credit")
        wallet.insufficient_funds(wallet.get_wallet(business, "test"), 99999)
        self.assertEqual(kinds(), ["topup_receipt", "low_balance", "balance_adjusted", "booking_refused"])


@override_settings(EMAIL_TEST_INBOX="", AERRAND_TEAM_EMAIL="team@aerrand.test")
class EndpointTests(APITestCase):
    def as_admin(self):
        from accounts.admin_api import make_admin_token

        admin, _ = AerrandAdmin.objects.get_or_create(username="ops", defaults={"password": "admin-pass-123"})
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_admin_token(admin)}")

    def test_business_reads_and_changes_email_settings(self):
        business = make_business()
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(business)}")
        self.assertEqual(self.client.get("/v1/dashboard/email-preferences/").data, {"wallet": True, "deliveries": True, "webhooks": True})
        changed = self.client.patch("/v1/dashboard/email-preferences/", {"webhooks": False, "wallet": "nope"}, format="json").data
        self.assertEqual(changed, {"wallet": True, "deliveries": True, "webhooks": False})

    def test_email_pages_need_an_admin(self):
        self.assertIn(self.client.get("/v1/admin/emails/").status_code, (401, 403))
        business = make_business()
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(business)}")
        self.assertIn(self.client.get("/v1/admin/emails/previews/").status_code, (401, 403))

    def test_admin_sees_the_log_and_previews(self):
        sender.to_team("team_new_business", CATALOG["team_new_business"][3])
        self.as_admin()
        log = self.client.get("/v1/admin/emails/").data
        self.assertEqual(log["total"], 1)
        self.assertEqual(log["rows"][0]["kind"], "team_new_business")
        self.assertEqual(self.client.get("/v1/admin/emails/?status=failed").data["total"], 0)

        templates = self.client.get("/v1/admin/emails/previews/").data
        self.assertEqual(len(templates), len(CATALOG))
        preview = self.client.get("/v1/admin/emails/previews/welcome/").data
        self.assertIn("<html", preview["html"])
        self.assertEqual(self.client.get("/v1/admin/emails/previews/nope/").status_code, 404)

        sent = self.client.post("/v1/admin/emails/previews/welcome/send/").data
        self.assertEqual((sent["status"], sent["to"]), ("not_sent", "team@aerrand.test"))
