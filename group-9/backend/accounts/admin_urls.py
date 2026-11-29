from django.urls import path

from emails import views as email_views
from public_api import views_admin, views_admin_business, views_admin_pricing, views_admin_wallet, views_driver_app

from .admin_api import AdminLoginView, AdminMeView, VerificationActionView, VerificationChecksView, VerificationListView

urlpatterns = [
    path("login/", AdminLoginView.as_view()),
    path("me/", AdminMeView.as_view()),
    path("verifications/", VerificationListView.as_view()),
    path("verifications/<str:verification_id>/", VerificationChecksView.as_view()),
    path("verifications/<str:verification_id>/<str:action>/", VerificationActionView.as_view()),
    # Payments (deliveries paid by invoice)
    path("payments/", views_admin.UnpaidInvoicesView.as_view()),
    path("payments/<str:errand_id>/mark-paid/", views_admin.MarkPaidView.as_view()),
    # Businesses and the admin overview
    path("businesses/", views_admin.BusinessListView.as_view()),
    path("businesses/<str:user_id>/", views_admin_business.AdminBusinessDetailView.as_view()),
    path("businesses/<str:user_id>/deliveries/", views_admin_business.AdminBusinessDeliveriesView.as_view()),
    path("businesses/<str:user_id>/<str:action>/", views_admin.BusinessSuspendView.as_view()),
    path("overview/", views_admin.AdminOverviewView.as_view()),
    # Fake drivers
    path("drivers/", views_admin.DriverListView.as_view()),
    path("drivers/<str:driver_id>/", views_admin.DriverUpdateView.as_view()),
    path("driver-offers/<str:offer_id>/<str:action>/", views_admin.OfferAnswerView.as_view()),
    # Driver app (play a driver)
    path("driver-app/", views_driver_app.DriverAppListView.as_view()),
    path("driver-app/<str:driver_id>/", views_driver_app.DriverAppView.as_view()),
    path("driver-app/<str:driver_id>/take-over/", views_driver_app.DriverAppTakeOverView.as_view()),
    path("driver-app/<str:driver_id>/next/", views_driver_app.DriverAppNextView.as_view()),
    # Wallets and API usage
    path("wallet/", views_admin_wallet.AdminWalletView.as_view()),
    path("wallet/businesses/", views_admin_wallet.AdminWalletBusinessesView.as_view()),
    path("wallet/transactions/", views_admin_wallet.AdminWalletTransactionsView.as_view()),
    path("card-payments/", views_admin_wallet.AdminCardPaymentsView.as_view()),
    path("card-payments/<str:top_up_id>/", views_admin_wallet.AdminCardPaymentDetailView.as_view()),
    path("wallet/adjust/", views_admin_wallet.AdminAdjustView.as_view()),
    path("wallet/statement/", views_admin_wallet.AdminStatementView.as_view()),
    path("wallet/transactions/<str:transaction_id>/refund/", views_admin_wallet.AdminRefundView.as_view()),
    path("api-usage/", views_admin.AdminApiUsageView.as_view()),
    # Prices (Pricing Engine Spec v2.0), changeable without a deploy
    path("pricing/", views_admin_pricing.AdminPricingView.as_view()),
    # Emails: the log of everything sent, and previews of every template
    path("emails/", email_views.AdminEmailLogView.as_view()),
    path("emails/previews/", email_views.AdminEmailPreviewListView.as_view()),
    path("emails/previews/<str:kind>/", email_views.AdminEmailPreviewView.as_view()),
    path("emails/previews/<str:kind>/send/", email_views.AdminEmailPreviewSendView.as_view()),
]
