from rest_framework import exceptions, permissions

from accounts.models import AerrandUser

from .models import ApiKey


class BusinessNotApproved(exceptions.APIException):
    """412, same code the TRD uses for an account that is still under review."""

    status_code = 412
    default_code = "business_not_approved"
    default_detail = "Your business is not approved yet. Submit the verification form and wait for approval."


def approval_status(user):
    profile = AerrandUser.objects.filter(user=user).first()
    return profile.approval_status if profile else "pending"


def ensure_approved(user):
    """Raise 412 unless an Aerrand admin has approved this business."""
    status = approval_status(user)
    if status != "approved":
        raise BusinessNotApproved(
            {"detail": BusinessNotApproved.default_detail, "code": "business_not_approved", "approval_status": status}
        )


class IsApprovedForWrites(permissions.BasePermission):
    """Reads are always allowed (so integrators can see /v1/me). Anything that changes data needs approval."""

    def has_permission(self, request, view):
        if request.method not in permissions.SAFE_METHODS:
            ensure_approved(request.user)
        return True


class HasApiScope(permissions.BasePermission):
    """Checks the key has the permission the view needs.

    On a view:  required_scope = "aerrands:write"
    Missing permission -> 403.
    """

    message = "This API key does not have the permission needed for this request."

    def has_permission(self, request, view):
        required = getattr(view, "required_scope", None)
        if required is None:
            return True  # any valid key may call this endpoint
        api_key = request.auth
        if not isinstance(api_key, ApiKey):
            return False
        if required not in api_key.scopes:
            self.message = f"This API key is missing the '{required}' permission."
            return False
        return True