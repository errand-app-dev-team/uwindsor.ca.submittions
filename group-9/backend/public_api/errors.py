"""Every public API error has the same shape (Aerrand API document, section 11):

    { "error": { "code": "...", "message": "...", "details": {} } }
"""

from rest_framework.response import Response


class ApiError(Exception):
    """Raise this anywhere in the public API to stop and send an error response."""

    def __init__(self, status, code, message, details=None, headers=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details or {}
        self.headers = headers or {}  # e.g. {"Retry-After": "20"}


def error_response(status, code, message, details=None, headers=None):
    body = {"error": {"code": code, "message": message, "details": details or {}}}
    return Response(body, status=status, headers=headers)


def validation_failed(details):
    """400 with details mapping each field to its error messages, e.g. {"pickup.lat": ["..."]}."""
    return ApiError(400, "validation_failed", "Some fields are missing or invalid. See details.", details)
