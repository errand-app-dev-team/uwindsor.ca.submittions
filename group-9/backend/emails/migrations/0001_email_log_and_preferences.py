import django.db.models.deletion
import django_mongodb_backend.fields
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    initial = True

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="EmailLog",
            fields=[
                ("id", django_mongodb_backend.fields.ObjectIdAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("kind", models.CharField(max_length=40)),
                ("category", models.CharField(max_length=20)),
                ("to_address", models.CharField(max_length=255)),
                ("sent_to", models.CharField(blank=True, max_length=255)),
                ("subject", models.CharField(max_length=255)),
                ("status", models.CharField(default="queued", max_length=12)),
                ("detail", models.CharField(blank=True, max_length=300)),
                ("provider_id", models.CharField(blank=True, max_length=80)),
                ("dedupe_key", models.CharField(blank=True, max_length=120)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "business",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="email_log",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "db_table": "email_log",
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="EmailPreferences",
            fields=[
                ("id", django_mongodb_backend.fields.ObjectIdAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("wallet", models.BooleanField(default=True)),
                ("deliveries", models.BooleanField(default=True)),
                ("webhooks", models.BooleanField(default=True)),
                (
                    "business",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="email_preferences",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "db_table": "email_preferences",
            },
        ),
    ]
