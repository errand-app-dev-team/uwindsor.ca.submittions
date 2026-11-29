from django.apps import AppConfig


class DeveloperConfig(AppConfig):
    name = "developer"
    default_auto_field = "django_mongodb_backend.fields.ObjectIdAutoField"
