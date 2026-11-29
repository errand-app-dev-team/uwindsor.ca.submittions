"""Which API key permission (scope) each public endpoint needs.

The scope strings are the ones already stored on API keys (developer/models.py SCOPES).
"""

# What each scope is called in the dashboard, so error messages use words people recognise.
SCOPE_LABELS = {
    "quotes:read": "Get quotes",
    "aerrands:write": "Create and update aerrands",
    "aerrands:read": "Read aerrands",
    "aerrands:cancel": "Cancel aerrands",
    "wallet:read": "Read wallet",
    "webhooks:manage": "Manage webhooks",
}

# Every endpoint and the permission it needs. None = no API key needed at all.
ENDPOINT_SCOPES = {
    "GET /v1/service-areas": "quotes:read",
    "POST /v1/quotes": "quotes:read",
    "POST /v1/errands": "aerrands:write",
    "PUT /v1/errands/{id}/dropoff": "aerrands:write",
    "PUT /v1/errands/{id}/pickup": "aerrands:write",
    "POST /v1/errands/{id}/checklist": "aerrands:write",
    "POST /v1/errands/{id}/tags": "aerrands:write",
    "POST /v1/checklists/generate": "aerrands:write",
    "GET /v1/errands/{id}": "aerrands:read",
    "GET /v1/errands/{id}/tracking": "aerrands:read",
    "POST /v1/errands/{id}/cancel": "aerrands:cancel",
    "GET /v1/wallet": "wallet:read",
    "GET /v1/errands/{id}/public": None,  # the errand id is the token
}
