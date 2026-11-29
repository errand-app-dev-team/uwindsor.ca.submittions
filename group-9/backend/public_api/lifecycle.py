"""Moving an errand from one status to the next. Everything that changes a status uses this file,
so the timeline, the webhook and the business's notification always happen together.

Statuses (Aerrand API document, section 7b):
  pending_payment -> pending -> broadcasted -> accepted -> arrived -> picked_up
  -> in_transit -> arrived_dropoff -> delivered      (or cancelled at any point before the door)

Once an errand is paid and "broadcasted", the fake drivers take over (drivers.py).
A cancelled errand that was paid from the wallet gets its money back (wallet.py).
"""

from django.utils import timezone

from . import wallet
from .events import emit_event
from .shapes import iso


def add_to_timeline(errand, state, status):
    """Add one timeline row, e.g. {"at": "...", "state": "AERRANDER_ASSIGNED", "status": "accepted"}."""
    entry = {"at": iso(timezone.now()), "state": state, "status": status}
    errand.timeline = list(errand.timeline or []) + [entry]


def move_to(errand, status, state, event=None):
    """Set the new status, record it on the timeline, save, and fire its webhook event (if it has one)."""
    errand.status = status
    add_to_timeline(errand, state, status)
    errand.save()
    if event:
        emit_event(errand, event)


def broadcast(errands):
    """Paid: start looking for a driver (pending -> broadcasted), then hand the route to the fake drivers.

    A delivery scheduled for later stays "pending" (paid, awaiting dispatch) until 15 minutes before
    its time; drivers.release_scheduled() sends it then.
    """
    from .drivers import dispatch_time, start_dispatch  # imported here: drivers.py uses this file too

    if dispatch_time(errands[0]) > timezone.now():
        for errand in errands:
            emit_event(errand, "errand.payment_confirmed")
        return
    for errand in errands:
        move_to(errand, "broadcasted", "SEARCHING_FOR_AERRANDER", "errand.payment_confirmed")
    start_dispatch(errands[0])


def mark_paid(errands, reference):
    """Payment received: pending_payment -> pending -> broadcasted (looking for an Aerrander)."""
    for errand in errands:
        errand.payment_status = True
        errand.payment_reference = reference
        move_to(errand, "pending", "PAYMENT_CONFIRMED")
    broadcast(errands)


def cancel(errand, reason, cancelled_by):
    """Cancel one errand. If it was paid from the wallet, its share goes back to the wallet."""
    errand.cancellation = {
        "reason": reason or None,
        "cancelled_by": cancelled_by,
        "cancelled_at": iso(timezone.now()),
    }
    by_aerrand = cancelled_by == "aerrand"  # e.g. no driver accepted it
    refunded = wallet.refund(errand, reason or "Cancelled", send_email=not by_aerrand)
    move_to(errand, "cancelled", "CANCELLED", "errand.cancelled")
    if by_aerrand:
        from emails import sender

        sender.to_business(
            "delivery_no_driver",
            errand.business,
            {
                "reference": errand.reference,
                "dropoff": errand.dropoff.get("label"),
                "refunded": refunded.amount_cents / 100 if refunded else None,
                "test_mode": errand.test_mode,
            },
            dedupe_key=str(errand.batch_id or errand.errand_id),
            once_per=sender.ONE_DAY,
        )


def errands_paid_together(errand):
    """One payment covers every stop of a route, so payment actions apply to all of them."""
    if not errand.batch_id:
        return [errand]
    return list(errand.__class__.objects.filter(batch_id=errand.batch_id, business=errand.business).order_by("batch_index"))
