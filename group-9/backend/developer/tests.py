from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory, APITestCase

from accounts.models import AerrandUser
from accounts.tokens import make_token

from .keys import hash_key
from .models import SCOPES, ApiKey
from .views import PublicApiView

User = get_user_model()


def make_user(email, approval_status="approved"):
    user = User.objects.create_user(username=email, email=email, password="portkey-test-123")
    AerrandUser.objects.create(user=user, full_name="Test User", email=email,
                               business_name="Acme", approval_status=approval_status)
    return user


class KeyCreationTests(APITestCase):
    def setUp(self):
        self.user = make_user("owner@test.dev")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.user)}")

    def create(self, **overrides):
        body = {"name": "Storefront", "environment": "test", "scopes": ["quotes:read"], "expires_in_days": None}
        body.update(overrides)
        return self.client.post("/v1/api-keys/", body, format="json")

    def test_create_returns_key_once_and_stores_only_the_hash(self):
        response = self.create()
        self.assertEqual(response.status_code, 201)
        secret = response.data["secret"]
        self.assertTrue(secret.startswith("aer_test_"))
        self.assertEqual(len(secret), len("aer_test_") + 40)

        saved = ApiKey.objects.get(owner=self.user)
        self.assertEqual(saved.key_hash, hash_key(secret))
        self.assertNotIn(secret, str(saved.__dict__))  # the plain key is not stored anywhere
        self.assertEqual(saved.scopes, ["quotes:read"])
        self.assertEqual(saved.status, "active")

        listed = self.client.get("/v1/api-keys/").data
        self.assertEqual(len(listed), 1)
        self.assertNotIn("secret", listed[0])
        self.assertEqual(listed[0]["prefix"], secret[: len("aer_test_") + 6])

    def test_live_and_test_keys_get_different_prefixes(self):
        live = self.create(name="Live one", environment="live").data["secret"]
        test = self.create(name="Test one", environment="test").data["secret"]
        self.assertTrue(live.startswith("aer_live_"))
        self.assertTrue(test.startswith("aer_test_"))

    def test_expiry_is_saved(self):
        self.create(expires_in_days=30)
        expires_at = ApiKey.objects.get(owner=self.user).expires_at
        self.assertAlmostEqual(expires_at, timezone.now() + timedelta(days=30), delta=timedelta(minutes=1))

    def test_bad_input_is_rejected(self):
        self.assertEqual(self.create(scopes=[]).status_code, 400)
        self.assertEqual(self.create(scopes=["everything:admin"]).status_code, 400)
        self.assertEqual(self.create(environment="staging").status_code, 400)
        self.assertEqual(self.create(expires_in_days=7).status_code, 400)
        self.assertEqual(self.create(name="").status_code, 400)
        self.assertEqual(ApiKey.objects.count(), 0)

    def test_duplicate_name_is_rejected(self):
        self.create()
        self.assertEqual(self.create().status_code, 400)

    def test_must_be_signed_in(self):
        self.client.credentials()
        self.assertEqual(self.create().status_code, 401)

    def test_new_user_waits_for_approval_but_can_create_keys(self):
        register = self.client.post(
            "/v1/auth/register/",
            {"name": "New Person", "business": "New Biz", "email": "new@test.dev", "password": "portkey-test-123"},
            format="json",
        )
        # New businesses are reviewed by an Aerrand admin first. Their keys only work for the API once approved.
        self.assertEqual(register.data["user"]["approvalStatus"], "pending")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {register.data['token']}")
        self.assertEqual(self.create().status_code, 201)

    def test_cannot_revoke_someone_elses_key(self):
        key_id = self.create().data["key"]["id"]
        other = make_user("other@test.dev")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(other)}")
        self.assertEqual(self.client.delete(f"/v1/api-keys/{key_id}/").status_code, 404)


class NeedsWalletView(PublicApiView):
    required_scope = "wallet:read"

    def get(self, request):
        return Response({"ok": True})


class KeyUsageTests(APITestCase):
    def setUp(self):
        self.user = make_user("owner@test.dev")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.user)}")
        response = self.client.post(
            "/v1/api-keys/",
            {"name": "Server", "environment": "test", "scopes": ["quotes:read"]},
            format="json",
        )
        self.secret = response.data["secret"]
        self.key_id = response.data["key"]["id"]
        self.client.credentials()

    def call_me(self, key):
        return self.client.get("/v1/me/", HTTP_AUTHORIZATION=f"Bearer {key}")

    def test_valid_key_works(self):
        response = self.call_me(self.secret)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["key"]["environment"], "test")
        self.assertTrue(response.data["test_mode"])

    def test_x_api_key_header_also_works(self):
        self.assertEqual(self.client.get("/v1/me/", HTTP_X_API_KEY=self.secret).status_code, 200)

    def test_missing_or_wrong_key_is_401(self):
        self.assertEqual(self.client.get("/v1/me/").status_code, 401)
        self.assertEqual(self.call_me("aer_test_" + "x" * 40).status_code, 401)
        self.assertEqual(self.call_me("not-a-key").status_code, 401)

    def test_dashboard_login_token_is_not_an_api_key(self):
        self.assertEqual(self.call_me(make_token(self.user)).status_code, 401)

    def test_revoked_key_is_401(self):
        ApiKey.objects.filter(pk=self.key_id).update(status="revoked")
        self.assertEqual(self.call_me(self.secret).status_code, 401)

    def test_expired_key_is_401(self):
        ApiKey.objects.filter(pk=self.key_id).update(expires_at=timezone.now() - timedelta(minutes=1))
        self.assertEqual(self.call_me(self.secret).status_code, 401)

    def test_missing_permission_is_403(self):
        view = NeedsWalletView.as_view()
        factory = APIRequestFactory()
        response = view(factory.get("/v1/wallet/", HTTP_AUTHORIZATION=f"Bearer {self.secret}"))
        self.assertEqual(response.status_code, 403)

        ApiKey.objects.filter(pk=self.key_id).update(scopes=SCOPES)
        response = view(factory.get("/v1/wallet/", HTTP_AUTHORIZATION=f"Bearer {self.secret}"))
        self.assertEqual(response.status_code, 200)

    def test_rotated_key_keeps_working_then_old_one_expires(self):
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {make_token(self.user)}")
        new_secret = self.client.post(f"/v1/api-keys/{self.key_id}/rotate/").data["secret"]
        self.client.credentials()

        self.assertEqual(self.call_me(self.secret).status_code, 200)  # grace period
        self.assertEqual(self.call_me(new_secret).status_code, 200)
        ApiKey.objects.filter(pk=self.key_id).update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.call_me(self.secret).status_code, 401)
