"""Read an errand (Aerrand API document, section 7)."""

import uuid

from django.http import HttpResponse
from rest_framework.response import Response

from .base import PublicView, errand_not_found, get_own_errand
from .models import Errand
from .shapes import full_errand, public, tracking


class ErrandDetailView(PublicView):
    endpoint = "GET /v1/errands/{id}"

    def get(self, request, errand_id):
        return Response(full_errand(request, get_own_errand(request, errand_id)))
        # Get one errand. get_own_errand makes sure it belongs to this business, otherwise it returns 404.


class TrackingView(PublicView):
    endpoint = "GET /v1/errands/{id}/tracking"
        # Send back only the live tracking details for this errand.

    def get(self, request, errand_id):
        return Response({"status": True, "data": tracking(get_own_errand(request, errand_id))})


class PublicTrackingView(PublicView):
    """No API key: the errand id is the token. Only the safe subset is returned."""

    endpoint = "GET /v1/errands/{id}/public"
        # Turn the id into a UUID. If it isn't a valid id, treat it as not found.

    def get(self, request, errand_id):
        try:
            errand = Errand.objects.filter(errand_id=uuid.UUID(str(errand_id))).first()
                    # Unknown errand: send back 404 not found.

        except ValueError:
            errand = None
        if errand is None:
            raise errand_not_found()
        return Response({"success": True, "data": public(errand)})


# The placeholder "photo" a fake driver leaves as proof of delivery.
TEST_PROOF_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
<rect width="640" height="420" fill="#efeaff"/>
<rect x="250" y="150" width="140" height="110" rx="10" fill="#c9a36b" stroke="#8a6a3a" stroke-width="4"/>
<path d="M250 190h140M320 150v110" stroke="#8a6a3a" stroke-width="4"/>
<text x="320" y="320" font-family="system-ui, sans-serif" font-size="26" font-weight="700" fill="#4b2bd6" text-anchor="middle">Proof of delivery</text>
<text x="320" y="355" font-family="system-ui, sans-serif" font-size="18" fill="#625c86" text-anchor="middle">Test photo from a fake driver</text>
</svg>"""


# Sends the fake proof-of-delivery photo as an image, used in test mode.
def test_proof_photo(request):
    return HttpResponse(TEST_PROOF_SVG, content_type="image/svg+xml")
