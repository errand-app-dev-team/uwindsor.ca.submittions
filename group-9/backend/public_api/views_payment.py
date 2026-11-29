"""The test payment page that checkout_url points to. No real money and no payment provider.

    GET  /v1/test-payments/<token>/   shows the booking and a Pay and a Cancel button
    POST /v1/test-payments/<token>/   with action=pay or action=cancel

The long random token in the link is what proves you may pay for this booking (like a real
checkout link), so the form doesn't need a login or a CSRF cookie.
"""

from django.http import Http404
from django.shortcuts import render
from django.views.decorators.csrf import csrf_exempt

from . import lifecycle
from .models import Errand
from .shapes import money_text


def find_errands(token):
        # Find every errand linked to this payment link. One booking can have several
    # errands (one per drop-off), so they are sorted in their original order.
    # If the link is empty or wrong, show a "not found" page.

    errands = list(Errand.objects.filter(checkout_token=token).select_related("business").order_by("batch_index"))
    if not token or not errands:
        # No CSRF check here: the long secret token in the link already proves the person may pay.

        raise Http404("This payment link doesn't exist.")
        # All errands in one booking share one payment, so the first one tells us the payment status.

    return errands

        # Stops double payments: if the booking is already paid or cancelled, change nothing.

@csrf_exempt
def test_payment_page(request, token):
                # Mark the whole booking as paid. This is test mode, so no real money moves.

    errands = find_errands(token)
                # Cancel every errand in the booking. Nothing was charged, so there is nothing to refund.

    first = errands[0]
    message = ""

    if request.method == "POST":
            # Get the business's name to show on the page. Falls back to "Aerrand business" if it has none.

        action = request.POST.get("action")
        if first.payment_status or first.status == "cancelled":
            message = "Nothing changed: this booking is already paid or cancelled."
        elif action == "pay":
            lifecycle.mark_paid(errands, reference=f"test_payment:{token[:12]}")
            message = "Payment received (test). Aerrand is now looking for a driver."
                        # Turn the total from cents into a money amount to show on the page.

        elif action == "cancel":
            for errand in errands:
                lifecycle.cancel(errand, "Payment cancelled on the test payment page", cancelled_by="customer")
            message = "Booking cancelled. Nothing was charged."
        errands = find_errands(token)  # show the new state
        first = errands[0]

    profile = getattr(first.business, "aerrand_user", None)
    return render(
        request,
        "public_api/test_payment.html",
        {
            "business": profile.business_name if profile else "Aerrand business",
            "errands": errands,
            "total": money_text(first.charge_total_cents),
            "paid": first.payment_status,
            "cancelled": first.status == "cancelled",
            "message": message,
        },
    )
