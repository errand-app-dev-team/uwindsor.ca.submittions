"""Runs slow work (fake drivers, sending webhooks) without making the API caller wait.

We use a plain background thread: no extra services to install or run. The catch is that work in
progress is lost if the server restarts. Driver jobs notice and carry on (drivers.check_jobs),
and failed or unsent webhooks are retried by the scheduled check (see webhooks.py).

In tests (settings.BACKGROUND_TASKS_INLINE) the work runs right away instead, so tests are predictable.
"""

import logging
import threading

from django.conf import settings
from django.db import close_old_connections

logger = logging.getLogger(__name__)


def run_in_background(function, *args):
    if settings.BACKGROUND_TASKS_INLINE:
        function(*args)
        return

    def run():
        try:
            function(*args)
        except Exception:
            logger.exception("Background task %s failed", function.__name__)
        finally:
            close_old_connections()  # threads must close their own database connections

    threading.Thread(target=run, daemon=True).start()
