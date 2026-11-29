"""Creates the demo account used by the sign-in page: python manage.py create_demo_user"""

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand

from accounts.models import AerrandUser

EMAIL = "demo@acme.dev"
PASSWORD = "portkey123"


class Command(BaseCommand):
    help = "Create (or reset) the approved demo account demo@acme.dev."

    def handle(self, *args, **options):
        User = get_user_model()
        user, created = User.objects.get_or_create(
            username=EMAIL, defaults={"email": EMAIL, "first_name": "Demo", "last_name": "Developer"}
        )
        user.set_password(PASSWORD)
        user.save()

        AerrandUser.objects.update_or_create(
            user=user,
            defaults={
                "full_name": "Demo Developer",
                "email": EMAIL,
                "business_name": "Acme Store",
                "approval_status": "approved",
            },
        )
        action = "Created" if created else "Reset"
        self.stdout.write(self.style.SUCCESS(f"{action} demo account {EMAIL} (approved)."))
