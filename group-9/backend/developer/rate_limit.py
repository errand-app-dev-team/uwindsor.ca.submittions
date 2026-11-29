"""Limits how many requests one API key can make per minute (settings.API_RATE_LIMIT_PER_MINUTE).

Counts are kept in Django's cache, one counter per key per clock minute. With the default
cache each server process counts on its own; set up a shared cache (e.g. Redis) to count
across processes.
"""

import time

from django.conf import settings
from django.core.cache import cache


def seconds_until_allowed(api_key):
    """Count this request. Returns None if the key is under the limit, otherwise how many
    seconds until the next minute starts and requests are allowed again."""
    now = time.time()
    minute = int(now // 60)
    counter = f"api-rate:{api_key.pk}:{minute}"

    cache.add(counter, 0, timeout=60)  # start at 0 if this is the key's first request this minute
    try:
        count = cache.incr(counter)
    except ValueError:  # the counter expired between add() and incr()
        cache.set(counter, 1, timeout=60)
        count = 1

    if count <= settings.API_RATE_LIMIT_PER_MINUTE:
        return None
    return max(1, 60 - int(now % 60))
