"""Add an admin to the aerrand_admins collection, or change an existing admin's password.

    python manage.py create_admin pruthvi "MyStrongPassword" --name "Pruthviraj Rathod"

You can also add the admin directly in MongoDB Atlas (see AerrandAdmin in accounts/models.py).
"""

from django.core.management.base import BaseCommand, CommandError

from accounts.models import AerrandAdmin


class Command(BaseCommand):
    help = "Create (or update) an Aerrand admin who can log in at /admin/."

    def add_arguments(self, parser):
        parser.add_argument("username")
        parser.add_argument("password")
        parser.add_argument("--name", default="", help='Full name, e.g. --name "Pruthviraj Rathod"')

    def handle(self, *args, **options):
        username = options["username"].strip()
        if not username:
            raise CommandError("Give a username.")
        if len(options["password"]) < 8:
            raise CommandError("Use a password of at least 8 characters.")

        admin, created = AerrandAdmin.objects.get_or_create(username=username)
        admin.password = options["password"]  # hashed by AerrandAdmin.save()
        if options["name"]:
            admin.full_name = options["name"]
        admin.is_active = True
        admin.save()

        action = "Created" if created else "Updated"
        self.stdout.write(self.style.SUCCESS(f"{action} admin '{username}'. Log in at http://127.0.0.1:8000/admin/"))
