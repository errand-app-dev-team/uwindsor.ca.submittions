from io import StringIO

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import connection
from django.test import TestCase
from rest_framework.test import APITestCase

from .models import AerrandAdmin, AerrandUser, BusinessVerification
from .tokens import make_token

User = get_user_model()

FORM = {
    "business_name": "Acme Store",
    "website": "https://acme.example",
    "business_type": "E-commerce store",
    "city": "Windsor, ON",
    "monthly_volume": "50–200 a month",
    "description": "We sell home goods online and want same-day delivery.",
    "applicant_name": "Jordan Lee",
    "applicant_title": "Operations lead",
    "linkedin_url": "https://www.linkedin.com/in/jordan-lee",
    "phone": "519-555-0100",
    "confirmed": True,
}


class DjangoAdminPanelTests(TestCase):
    def add_admin_in_database(self, username, password, is_active=True):
        """Inserts a row the way you would in MongoDB Atlas: plain password, no Django code."""
        connection.database["aerrand_admins"].insert_one(
            {"username": username, "password": password, "full_name": "Ops Person", "is_active": is_active}
        )

    def admin_login(self, username, password):
        return self.client.post("/django-admin/login/", {"username": username, "password": password, "next": "/django-admin/"})

    def test_admin_added_in_database_can_log_in_and_password_gets_hashed(self):
        self.add_admin_in_database("pruthvi", "plain-pass-123")
        response = self.admin_login("pruthvi", "plain-pass-123")
        self.assertEqual(response.status_code, 302)
        self.assertEqual(self.client.get("/django-admin/accounts/businessverification/").status_code, 200)

        stored = AerrandAdmin.objects.get(username="pruthvi")
        self.assertNotEqual(stored.password, "plain-pass-123")
        self.assertTrue(stored.password.startswith("pbkdf2_sha256$"))
        self.assertIsNotNone(stored.last_login)

        # Logging in again works with the now-hashed password.
        self.client.logout()
        self.assertEqual(self.admin_login("pruthvi", "plain-pass-123").status_code, 302)

    def test_wrong_password_is_rejected(self):
        self.add_admin_in_database("pruthvi", "plain-pass-123")
        self.assertEqual(self.admin_login("pruthvi", "wrong-pass").status_code, 200)  # form shown again
        self.assertEqual(self.client.get("/django-admin/").status_code, 302)

    def test_blocked_admin_cannot_log_in(self):
        self.add_admin_in_database("old-staff", "plain-pass-123", is_active=False)
        self.assertEqual(self.admin_login("old-staff", "plain-pass-123").status_code, 200)

    def test_create_admin_command(self):
        call_command("create_admin", "ops", "command-pass-1", "--name", "Ops", stdout=StringIO())
        self.assertTrue(AerrandAdmin.objects.get(username="ops").password.startswith("pbkdf2_sha256$"))
        self.assertEqual(self.admin_login("ops", "command-pass-1").status_code, 302)

    def test_business_users_cannot_open_the_admin_panel(self):
        User.objects.create_user(username="biz@test.dev", email="biz@test.dev", password="biz-pass-123",
                                 is_staff=True)  # even if someone marks them as staff
        self.assertEqual(self.admin_login("biz@test.dev", "biz-pass-123").status_code, 200)

    def test_admin_credentials_do_not_work_on_the_business_login(self):
        self.add_admin_in_database("pruthvi", "plain-pass-123")
        response = self.client.post("/v1/auth/login/", {"email": "pruthvi@x.dev", "password": "plain-pass-123"},
                                    content_type="application/json")
        self.assertEqual(response.status_code, 401)


class VerificationTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="biz@test.dev", email="biz@test.dev", password="biz-pass-123")
        AerrandUser.objects.create(user=self.user, full_name="Jordan Lee", email="biz@test.dev",
                                   business_name="Acme Store", approval_status="pending")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.user)}")

    def test_no_request_yet_is_404(self):
        self.assertEqual(self.client.get("/v1/auth/verification/").status_code, 404)

    def test_business_submits_and_reads_it_back(self):
        response = self.client.post("/v1/auth/verification/", FORM, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["status"], "pending")
        self.assertEqual(response.data["applicant"]["email"], "biz@test.dev")

        mine = self.client.get("/v1/auth/verification/").data
        self.assertEqual(mine["business"]["name"], "Acme Store")
        self.assertNotIn("admin_notes", str(mine))

    def test_bad_form_is_rejected(self):
        for bad in [{"linkedin_url": "https://facebook.com/me"}, {"confirmed": False},
                    {"description": "too short"}, {"website": "acme.example"}]:
            self.assertEqual(self.client.post("/v1/auth/verification/", {**FORM, **bad}, format="json").status_code, 400)
        self.assertFalse(BusinessVerification.objects.exists())

    def test_approving_gives_the_user_access(self):
        self.client.post("/v1/auth/verification/", FORM, format="json")
        verification = BusinessVerification.objects.get(user=self.user)
        verification.status = "approved"
        verification.save()
        self.assertEqual(AerrandUser.objects.get(user=self.user).approval_status, "approved")
        self.assertEqual(self.client.get("/v1/auth/me/").data["approvalStatus"], "approved")

    def test_resubmitting_after_more_info_goes_back_to_pending(self):
        self.client.post("/v1/auth/verification/", FORM, format="json")
        BusinessVerification.objects.filter(user=self.user).update(status="more_info", message_to_business="Add your website")
        response = self.client.post("/v1/auth/verification/", {**FORM, "website": "https://acme.example/about"}, format="json")
        self.assertEqual(response.data["status"], "pending")
        self.assertIsNone(response.data["messageToBusiness"])

    def test_cannot_resubmit_once_approved(self):
        self.client.post("/v1/auth/verification/", FORM, format="json")
        BusinessVerification.objects.filter(user=self.user).update(status="approved")
        self.assertEqual(self.client.post("/v1/auth/verification/", FORM, format="json").status_code, 409)


class AdminPageApiTests(APITestCase):
    """The API behind the Aerrand admin page (/admin in the frontend)."""

    def setUp(self):
        connection.database["aerrand_admins"].insert_one(
            {"username": "pruthvi", "password": "plain-pass-123", "full_name": "Pruthviraj", "is_active": True}
        )
        self.business = User.objects.create_user(username="biz@test.dev", email="biz@test.dev", password="biz-pass-123")
        AerrandUser.objects.create(user=self.business, full_name="Jordan Lee", email="biz@test.dev",
                                   business_name="Acme Store", approval_status="pending")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        self.client.post("/v1/auth/verification/", FORM, format="json")
        self.request_id = str(BusinessVerification.objects.get(user=self.business).pk)
        self.client.credentials()

    def log_in(self, username="pruthvi", password="plain-pass-123"):
        response = self.client.post("/v1/admin/login/", {"username": username, "password": password}, format="json")
        if response.status_code == 200:
            self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.data['token']}")
        return response

    def test_admin_logs_in_with_aerrand_admins_credentials(self):
        response = self.log_in()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["admin"]["name"], "Pruthviraj")
        self.assertTrue(AerrandAdmin.objects.get(username="pruthvi").password.startswith("pbkdf2_sha256$"))
        self.assertEqual(self.client.get("/v1/admin/me/").data["username"], "pruthvi")

    def test_wrong_password_and_blocked_admin_are_rejected(self):
        self.assertEqual(self.log_in(password="nope-nope").status_code, 401)
        AerrandAdmin.objects.filter(username="pruthvi").update(is_active=False)
        self.assertEqual(self.log_in().status_code, 401)

    def test_business_token_cannot_use_admin_api(self):
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        self.assertEqual(self.client.get("/v1/admin/verifications/").status_code, 401)
        self.client.credentials()
        self.assertEqual(self.client.get("/v1/admin/verifications/").status_code, 401)

    def test_admin_token_cannot_use_business_api(self):
        self.log_in()
        self.assertEqual(self.client.get("/v1/auth/me/").status_code, 401)

    def test_admin_reviews_and_approves(self):
        self.log_in()
        listed = self.client.get("/v1/admin/verifications/").data
        self.assertEqual(len(listed), 1)
        self.assertEqual(listed[0]["activity"][0]["kind"], "submitted")

        url = f"/v1/admin/verifications/{self.request_id}/"
        self.assertTrue(self.client.patch(url, {"checks": {"nameMatches": True}}, format="json").data["checks"]["nameMatches"])
        self.assertEqual(self.client.post(url + "notes/", {"text": "Looked fine"}, format="json").data["notes"][0]["author"], "Pruthviraj")

        approved = self.client.post(url + "approve/")
        self.assertEqual(approved.data["status"], "approved")
        self.assertEqual(approved.data["activity"][0]["actor"], "Pruthviraj")
        self.assertEqual(AerrandUser.objects.get(user=self.business).approval_status, "approved")

    def test_reject_needs_a_reason_and_business_never_sees_notes(self):
        self.log_in()
        url = f"/v1/admin/verifications/{self.request_id}/"
        self.assertEqual(self.client.post(url + "reject/", {"reason": "no"}, format="json").status_code, 400)
        self.client.post(url + "notes/", {"text": "Secret staff note"}, format="json")
        self.client.post(url + "reject/", {"reason": "We could not match your LinkedIn profile."}, format="json")

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.business)}")
        mine = self.client.get("/v1/auth/verification/").data
        self.assertEqual(mine["status"], "rejected")
        self.assertEqual(mine["messageToBusiness"], "We could not match your LinkedIn profile.")
        self.assertNotIn("Secret staff note", str(mine))
