from django.apps import AppConfig


class PublicApiConfig(AppConfig):
    name = "public_api"
    verbose_name = "Public Aerrand API (/v1 with API keys)"
    default_auto_field = "django_mongodb_backend.fields.ObjectIdAutoField"
