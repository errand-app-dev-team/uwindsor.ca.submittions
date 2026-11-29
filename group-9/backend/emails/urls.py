"""Email routes for the business dashboard. Admin email routes are in accounts/admin_urls.py."""

from django.urls import re_path

from . import views

urlpatterns = [
    re_path(r"^dashboard/email-preferences/?$", views.EmailPreferencesView.as_view()),
]
