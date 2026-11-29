from django.urls import path

from . import views
from . import auth_views

urlpatterns = [
    path("health", views.health, name="health"),
    path("service-areas", views.service_areas, name="service-areas"),

    # company accounts — sign up / sign in (Nikhil)
    path("auth/signup", auth_views.signup, name="auth-signup"),
    path("auth/login", auth_views.login, name="auth-login"),

    # API keys (Nikhil)
    path("keys", views.create_test_key, name="create-test-key"),
    path("keys/revoke", views.revoke_test_key, name="revoke-test-key"),
    path("keys/rotate", views.rotate_test_key, name="rotate-test-key"),
    path("keys/audit", views.audit_log, name="audit-log"),

    # pricing + booking (Sujith)
    path("geocode", views.geocode_address, name="geocode"),
    path("quotes", views.quotes, name="quotes"),
    path("addresses", views.addresses_collection, name="addresses"),
    path("addresses/<str:addr_id>", views.address_detail, name="address-detail"),
    path("errands", views.errands_collection, name="errands"),
    path("errands/<str:errand_id>", views.get_errand, name="get-errand"),

    # wallet (Charan)
    path("wallet", views.wallet_balance, name="wallet"),
    path("wallet/topup", views.wallet_topup, name="wallet-topup"),
    path("wallet/email", views.wallet_set_email, name="wallet-email"),
    path("wallet/confirm-topup", views.confirm_topup, name="wallet-confirm-topup"),
    path("wallet/statement.csv", views.wallet_statement_csv, name="wallet-statement"),

    # tracking + cancel + proof of delivery + live feed (Sai)
    path("errands/<str:errand_id>/tracking", views.track_errand, name="track-errand"),
    path("errands/<str:errand_id>/cancel", views.cancel_errand, name="cancel-errand"),
    path("errands/<str:errand_id>/advance", views.advance_errand, name="advance-errand"),
    path("errands/<str:errand_id>/proof", views.errand_proof, name="errand-proof"),
    path("livefeed", views.live_feed, name="live-feed"),

    # webhooks + delivery log (team)
    path("webhooks", views.webhooks_collection, name="webhooks"),
    path("webhooks/deliveries", views.webhook_deliveries, name="webhook-deliveries"),
    path("webhooks/test", views.webhook_send_test, name="webhook-send-test"),
    path("events", views.events_list, name="events"),

    # reporting (team)
    path("reports/summary", views.reports_summary, name="reports-summary"),
    path("reports/errands.csv", views.reports_errands_csv, name="reports-errands-csv"),
]
