"""Send webhook retries that are due.

    python manage.py send_webhook_retries          once (e.g. from a cron job every minute)
    python manage.py send_webhook_retries --loop   keep checking every 30 seconds
"""

import time

from django.core.management.base import BaseCommand

from public_api.webhooks import retry_due_webhooks


class Command(BaseCommand):
    help = "Send webhook retries that are due."

    def add_arguments(self, parser):
        parser.add_argument("--loop", action="store_true", help="Keep checking every 30 seconds.")

    def handle(self, *args, **options):
        while True:
            sent = retry_due_webhooks()
            self.stdout.write(f"Sent {sent} webhook retr{'y' if sent == 1 else 'ies'}.")
            if not options["loop"]:
                return
            time.sleep(30)
