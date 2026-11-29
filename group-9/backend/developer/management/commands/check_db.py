"""Smoke test for the MongoDB connection: python manage.py check_db"""

from datetime import datetime, timezone

from django.core.management.base import BaseCommand
from django.db import connection


class Command(BaseCommand):
    help = "Ping MongoDB, write one test document to `connection_checks`, and read it back."

    def handle(self, *args, **options):
        connection.ensure_connection()
        db = connection.database
        db.command("ping")
        self.stdout.write(self.style.SUCCESS(f"Connected to database '{db.name}'"))

        doc = {"source": "check_db", "message": "hello from Team PortKey", "created_at": datetime.now(timezone.utc)}
        inserted_id = db["connection_checks"].insert_one(doc).inserted_id
        found = db["connection_checks"].find_one({"_id": inserted_id})
        self.stdout.write(self.style.SUCCESS(f"Wrote and read back test document {inserted_id}: {found['message']}"))
        self.stdout.write(f"Collections: {', '.join(sorted(db.list_collection_names()))}")
