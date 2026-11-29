"""Creating and hashing API keys.

A key looks like:  aer_test_7Kc2QmXv9pT4RbLw8ZsE1nHyU3aDfGjM0oPqIiVx
                   ^^^ ^^^^ ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
                   brand env  40 random letters/digits (about 238 bits)
"""

import hashlib
import hmac
import secrets
import string

from django.conf import settings

ALPHABET = string.ascii_letters + string.digits  # 62 characters
RANDOM_LENGTH = 40
PREFIX_LENGTH = 6  # how many random characters we show in the dashboard


def generate_key(environment):
    """Return (full_key, prefix). Show full_key once; store only its hash and the prefix."""
    random_part = "".join(secrets.choice(ALPHABET) for _ in range(RANDOM_LENGTH))
    full_key = f"aer_{environment}_{random_part}"
    prefix = f"aer_{environment}_{random_part[:PREFIX_LENGTH]}"
    return full_key, prefix


def hash_key(full_key):
    """One-way hash of a key, mixed with a server secret (the "pepper") from .env.

    Even with a copy of the database, nobody can work out the real keys.
    """
    pepper = settings.API_KEY_HASH_PEPPER
    if not pepper:
        raise RuntimeError("API_KEY_HASH_PEPPER is missing from backend/.env")
    return hmac.new(pepper.encode(), full_key.encode(), hashlib.sha256).hexdigest()
