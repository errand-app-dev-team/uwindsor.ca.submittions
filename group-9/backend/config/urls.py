from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path("django-admin/", admin.site.urls),  # Django's built-in admin (backup data tool)
    path("v1/admin/", include("accounts.admin_urls")),  # API for the Aerrand admin page (/admin)
    path("v1/auth/", include("accounts.urls")),
    path("v1/", include("developer.urls")),
    path("v1/", include("public_api.urls")),  # public API: quotes, errands, tracking (API key)
    path("v1/", include("emails.urls")),  # email settings for businesses
]
