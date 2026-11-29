"""Public API routes. Mounted at /v1/. The trailing slash is optional, so /v1/quotes and /v1/quotes/ both work."""

from django.urls import re_path

from . import card_payments, showcase, views_dashboard, views_errands, views_payment, views_quotes, views_tracking, views_wallet, views_webhooks

ID = r"(?P<errand_id>[^/]+)"

urlpatterns = [
    # Business dashboard (dashboard login)
    re_path(r"^dashboard/errands/?$", views_dashboard.DashboardErrandsView.as_view()),
    re_path(r"^dashboard/notifications/?$", views_dashboard.NotificationsView.as_view()),
    re_path(r"^dashboard/notifications/read/?$", views_dashboard.NotificationsReadView.as_view()),
    re_path(r"^dashboard/wallet/?$", views_wallet.DashboardWalletView.as_view()),
    re_path(r"^dashboard/wallet/top-up/?$", views_wallet.DashboardTopUpView.as_view()),
    re_path(r"^dashboard/wallet/top-ups/?$", views_wallet.DashboardTopUpListView.as_view()),
    re_path(r"^dashboard/wallet/top-ups/(?P<top_up_id>[0-9a-f]{24})/?$", views_wallet.DashboardTopUpDetailView.as_view()),
    re_path(r"^dashboard/wallet/top-ups/(?P<top_up_id>[0-9a-f]{24})/(?P<action>confirm|cancel|log)/?$", views_wallet.DashboardTopUpActionView.as_view()),
    # Stripe tells us about card payments here (signed; see card_payments.py)
    re_path(r"^stripe/webhook/?$", card_payments.stripe_webhook),
    re_path(r"^dashboard/wallet/statement/?$", views_wallet.DashboardStatementView.as_view()),
    re_path(r"^dashboard/webhooks/?$", views_webhooks.WebhookListView.as_view()),
    re_path(r"^dashboard/webhooks/attempts/(?P<attempt_id>[^/]+)/resend/?$", views_webhooks.WebhookResendView.as_view()),
    re_path(r"^dashboard/webhooks/(?P<endpoint_id>[^/]+)/?$", views_webhooks.WebhookDetailView.as_view()),
    re_path(r"^dashboard/webhooks/(?P<endpoint_id>[^/]+)/test/?$", views_webhooks.WebhookTestView.as_view()),
    re_path(r"^dashboard/webhooks/(?P<endpoint_id>[^/]+)/deliveries/?$", views_webhooks.WebhookDeliveriesView.as_view()),
    # Showcase page (/showcase), only while settings.DEMO_MODE is on
    re_path(r"^showcase/step/?$", showcase.StepView.as_view()),
    re_path(r"^showcase/state/?$", showcase.StateView.as_view()),
    re_path(r"^showcase/reset/?$", showcase.ResetView.as_view()),
    re_path(r"^showcase/webhook-receiver/?$", showcase.webhook_receiver),
    # Public API (API key)
    re_path(r"^test-payments/top-up/(?P<token>[A-Za-z0-9_-]+)/?$", views_wallet.top_up_page),
    re_path(r"^test-payments/(?P<token>[A-Za-z0-9_-]+)/?$", views_payment.test_payment_page),
    re_path(r"^wallet/?$", views_wallet.WalletView.as_view()),
    re_path(r"^service-areas/?$", views_quotes.ServiceAreasView.as_view()),
    re_path(r"^quotes/?$", views_quotes.QuotesView.as_view()),
    re_path(r"^checklists/generate/?$", views_errands.GenerateChecklistView.as_view()),
    re_path(r"^errands/?$", views_errands.CreateErrandView.as_view()),
    re_path(rf"^errands/{ID}/?$", views_tracking.ErrandDetailView.as_view()),
    re_path(rf"^errands/{ID}/tracking/?$", views_tracking.TrackingView.as_view()),
    re_path(rf"^errands/{ID}/public/?$", views_tracking.PublicTrackingView.as_view()),
    re_path(rf"^errands/{ID}/dropoff/?$", views_errands.UpdateDropoffView.as_view()),
    re_path(rf"^errands/{ID}/pickup/?$", views_errands.UpdatePickupView.as_view()),
    re_path(rf"^errands/{ID}/cancel/?$", views_errands.CancelErrandView.as_view()),
    re_path(r"^proof-photos/test-delivery\.svg$", views_tracking.test_proof_photo),
    re_path(rf"^errands/{ID}/checklist/?$", views_errands.AttachChecklistView.as_view()),
    re_path(rf"^errands/{ID}/tags/?$", views_errands.AttachTagsView.as_view()),
]
