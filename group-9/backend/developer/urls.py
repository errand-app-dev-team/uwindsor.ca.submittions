from django.urls import path

from .views import ApiKeyListCreateView, ApiKeyRevokeView, ApiKeyRotateView, ApiLogListView, MeView

urlpatterns = [
    # Dashboard (login token)
    path("api-keys/", ApiKeyListCreateView.as_view()),
    path("api-keys/<str:key_id>/rotate/", ApiKeyRotateView.as_view()),
    path("api-keys/<str:key_id>/", ApiKeyRevokeView.as_view()),
    path("api-logs/", ApiLogListView.as_view()),
    # Public API (API key)
    path("me/", MeView.as_view()),
]
