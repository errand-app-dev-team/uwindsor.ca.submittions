"""What each email says. Every email uses the same layout (templates/emails/base.html).

Each builder takes a dict of facts and returns the pieces the layout shows:
subject, preheader (the grey preview line in the inbox), eyebrow, headline, paragraphs,
optional quote, details [(label, value)], one button, a small note, and the footer reason.

CATEGORY says which group an email belongs to. Businesses can switch off "wallet",
"deliveries" and "webhooks" emails on their Settings page; the others are always sent.
"""

from django.conf import settings


def link(path):
    return f"{settings.APP_BASE_URL}{path}"


def money(amount):
    return f"${amount:,.2f}"


def env_name(environment):
    return "live" if environment == "live" else "test"


# ---------------------------------------------------------------------------
# Account
# ---------------------------------------------------------------------------


def welcome(d):
    return {
        "subject": "Welcome to Aerrand Developers",
        "preheader": "Two steps and you can book your first test delivery.",
        "eyebrow": "Welcome",
        "headline": f"Welcome aboard, {d['first_name']}",
        "paragraphs": [
            f"Your account for {d['business']} is ready. Two steps and you can book your first test delivery from your own software:",
            "1. Tell us about your business so we can verify it. 2. Create a test API key and follow the quickstart. Test mode uses pretend drivers and pretend money.",
        ],
        "button_label": "Open your dashboard",
        "button_url": link("/dashboard"),
        "reason": "You're getting this because you created an Aerrand Developers account.",
    }


def verification_received(d):
    return {
        "subject": "We got your business details",
        "preheader": "Our team is reviewing them. We'll email you when it's done.",
        "eyebrow": "Verification",
        "headline": "Thanks, we're reviewing your business",
        "paragraphs": [
            f"We received the details for {d['business']}. Someone on the Aerrand team checks every business before it can book real deliveries.",
            "We'll email you as soon as it's reviewed. Meanwhile you can read the docs and plan your integration.",
        ],
        "details": [("Business", d["business"]), ("Submitted by", d["applicant"])],
        "button_label": "Read the docs",
        "button_url": link("/dashboard/docs"),
        "reason": "You're getting this because you submitted your business for verification.",
    }


def verification_approved(d):
    return {
        "subject": f"{d['business']} is approved",
        "preheader": "Your API access is on. Create a key and book your first test delivery.",
        "eyebrow": "Approved",
        "eyebrow_color": "#137a54",
        "headline": "You're approved. API access is on.",
        "paragraphs": [
            f"Good news: {d['business']} passed verification. You can now create API keys, add webhooks and book deliveries.",
            "Start with a test key. It books pretend deliveries with pretend money, so you can build safely.",
        ],
        "button_label": "Create your API key",
        "button_url": link("/dashboard/api-keys"),
        "reason": "You're getting this because your business verification was reviewed.",
    }


def verification_rejected(d):
    return {
        "subject": "We couldn't verify your business yet",
        "preheader": "Here's why, and how to try again.",
        "eyebrow": "Verification",
        "eyebrow_color": "#b3263f",
        "headline": "We couldn't verify your business yet",
        "paragraphs": [f"We reviewed {d['business']}, but couldn't approve it. Here's what our team said:"],
        "quote": d["message"],
        "button_label": "Update your details",
        "button_url": link("/dashboard/verification"),
        "note": "You can fix the details and resubmit at any time.",
        "reason": "You're getting this because your business verification was reviewed.",
    }


def verification_more_info(d):
    return {
        "subject": "We need a little more information",
        "preheader": "One more thing before we can approve your business.",
        "eyebrow": "Verification",
        "eyebrow_color": "#9a5b00",
        "headline": "One more thing before we approve you",
        "paragraphs": [f"We're reviewing {d['business']} and need a little more information:"],
        "quote": d["message"],
        "button_label": "Add the details",
        "button_url": link("/dashboard/verification"),
        "reason": "You're getting this because your business verification is being reviewed.",
    }


def business_suspended(d):
    return {
        "subject": "Your API access is paused",
        "preheader": "Your API keys stop working until access is turned back on.",
        "eyebrow": "Account",
        "eyebrow_color": "#b3263f",
        "headline": "Your API access is paused",
        "paragraphs": [
            f"An Aerrand admin paused API access for {d['business']}. Your API keys get an error until it's turned back on. Deliveries already booked carry on.",
            "If you think this is a mistake, reply to this email or contact the Aerrand team.",
        ],
        "reason": "You're getting this because the status of your Aerrand account changed.",
    }


def business_unsuspended(d):
    return {
        "subject": "Your API access is back on",
        "preheader": "Your API keys work again.",
        "eyebrow": "Account",
        "eyebrow_color": "#137a54",
        "headline": "Your API access is back on",
        "paragraphs": [f"API access for {d['business']} is on again. Your existing API keys work as before."],
        "button_label": "Open your dashboard",
        "button_url": link("/dashboard"),
        "reason": "You're getting this because the status of your Aerrand account changed.",
    }


# ---------------------------------------------------------------------------
# Security (always sent)
# ---------------------------------------------------------------------------

KEY_ACTIONS = {
    "created": ("A new API key was created", "was created"),
    "rotated": ("An API key was rotated", "was replaced with a new key. The old one keeps working for 24 hours"),
    "revoked": ("An API key was revoked", "was revoked and stops working immediately"),
}


def api_key_event(d):
    headline, verb = KEY_ACTIONS[d["action"]]
    return {
        "subject": f"Security alert: {headline[0].lower()}{headline[1:]}",  # "a new API key was created"
        "preheader": f"{d['name']} ({d['prefix']}…) {verb.split('.')[0]}.",
        "eyebrow": "Security alert",
        "eyebrow_color": "#b3263f",
        "headline": headline,
        "paragraphs": [f"Your {env_name(d['environment'])} API key {verb}."],
        "details": [("Key", d["name"]), ("Starts with", f"{d['prefix']}…"), ("Mode", env_name(d["environment"]).capitalize()), ("When", d["when"])],
        "button_label": "Review your API keys",
        "button_url": link("/dashboard/api-keys"),
        "note": "If this wasn't you, revoke the key right away and change your password. We never show or email the full key.",
        "reason": "You're getting this security alert because an API key on your account changed. These alerts can't be turned off.",
    }


# ---------------------------------------------------------------------------
# Wallet
# ---------------------------------------------------------------------------


def topup_receipt(d):
    return {
        "subject": f"Receipt: {money(d['amount'])} added to your wallet",
        "preheader": f"Your {env_name(d['environment'])} balance is now {money(d['balance'])}.",
        "eyebrow": "Wallet",
        "headline": f"{money(d['amount'])} added to your wallet",
        "paragraphs": ["Thanks. Your top-up went through and the money is ready for deliveries."],
        "details": [("Amount", money(d["amount"])), ("Wallet", env_name(d["environment"]).capitalize())]
        + ([("Paid with", d["card"])] if d.get("card") else [])  # e.g. "Visa •••• 4242"
        + [("New balance", money(d["balance"])), ("Date", d["when"])],
        "button_label": "Open your wallet",
        "button_url": link("/dashboard/wallet"),
        "test_mode": d["environment"] == "test",
        "reason": "You're getting this receipt because you topped up your Aerrand wallet.",
    }


def low_balance(d):
    return {
        "subject": f"Your {env_name(d['environment'])} wallet is running low",
        "preheader": f"{money(d['balance'])} left. Top up so deliveries keep booking.",
        "eyebrow": "Wallet",
        "eyebrow_color": "#9a5b00",
        "headline": f"Only {money(d['balance'])} left in your wallet",
        "paragraphs": [
            "Deliveries are paid from your wallet the moment they're booked. When the balance doesn't cover a delivery, the booking is refused.",
            "Top up now so your customers' orders keep going out.",
        ],
        "details": [("Wallet", env_name(d["environment"]).capitalize()), ("Balance", money(d["balance"]))],
        "button_label": "Top up your wallet",
        "button_url": link("/dashboard/wallet"),
        "test_mode": d["environment"] == "test",
        "reason": "You're getting this because your wallet balance dropped below $20.",
    }


def booking_refused(d):
    return {
        "subject": "A delivery couldn't be booked: wallet too low",
        "preheader": f"It cost {money(d['needed'])} and your wallet has {money(d['balance'])}.",
        "eyebrow": "Wallet",
        "eyebrow_color": "#b3263f",
        "headline": "A delivery couldn't be booked",
        "paragraphs": [
            "Your software tried to book a delivery, but your wallet didn't have enough money, so nothing was booked or charged.",
            "Top up, then book it again. The same price quote still works while it hasn't expired.",
        ],
        "details": [("Delivery price", money(d["needed"])), ("Wallet balance", money(d["balance"])), ("Wallet", env_name(d["environment"]).capitalize())],
        "button_label": "Top up your wallet",
        "button_url": link("/dashboard/wallet"),
        "test_mode": d["environment"] == "test",
        "note": "We send this at most once an hour, even if more bookings are refused.",
        "reason": "You're getting this because a booking was refused for not enough money.",
    }


def refund(d):
    return {
        "subject": f"Refund: {money(d['amount'])} back in your wallet",
        "preheader": f"{d['reference'] or 'A delivery'}: {d['why']}.",
        "eyebrow": "Wallet",
        "eyebrow_color": "#137a54",
        "headline": f"{money(d['amount'])} is back in your wallet",
        "paragraphs": [f"{d['reference'] or 'A delivery'} was refunded: {d['why']}."],
        "details": [("Delivery", d["reference"] or "—"), ("Refunded", money(d["amount"])), ("New balance", money(d["balance"]))],
        "button_label": "Open your wallet",
        "button_url": link("/dashboard/wallet"),
        "test_mode": d["environment"] == "test",
        "reason": "You're getting this because money was refunded to your Aerrand wallet.",
    }


def balance_adjusted(d):
    added = d["amount"] > 0
    return {
        "subject": f"{money(abs(d['amount']))} {'added to' if added else 'removed from'} your wallet by Aerrand",
        "preheader": d["reason_text"],
        "eyebrow": "Wallet",
        "headline": f"Aerrand {'added' if added else 'removed'} {money(abs(d['amount']))}",
        "paragraphs": ["The Aerrand team changed your wallet balance. Here's why:"],
        "quote": d["reason_text"],
        "details": [("Wallet", env_name(d["environment"]).capitalize()), ("New balance", money(d["balance"]))],
        "button_label": "Open your wallet",
        "button_url": link("/dashboard/wallet"),
        "test_mode": d["environment"] == "test",
        "reason": "You're getting this because the Aerrand team changed your wallet balance.",
    }


# ---------------------------------------------------------------------------
# Deliveries and webhooks
# ---------------------------------------------------------------------------


def delivery_no_driver(d):
    refunded = d.get("refunded")
    paragraphs = [f"We offered {d['reference'] or 'your delivery'} to every free driver nearby, but nobody accepted it, so it was cancelled."]
    paragraphs.append(f"{money(refunded)} went back to your wallet." if refunded else "If you paid another way, nothing more was charged for it.")
    return {
        "subject": f"{d['reference'] or 'A delivery'} was cancelled: no driver available",
        "preheader": "Nobody accepted it in time. " + (f"{money(refunded)} was refunded." if refunded else ""),
        "eyebrow": "Delivery",
        "eyebrow_color": "#b3263f",
        "headline": "No driver could take this delivery",
        "paragraphs": paragraphs,
        "details": [("Delivery", d["reference"] or "—"), ("Drop-off", d["dropoff"])],
        "button_label": "See your deliveries",
        "button_url": link("/dashboard/aerrands"),
        "test_mode": d["test_mode"],
        "note": "You can book it again: drivers may be free in a few minutes.",
        "reason": "You're getting this because one of your deliveries was cancelled.",
    }


def webhook_failing(d):
    return {
        "subject": "Your webhook endpoint isn't answering",
        "preheader": f"{d['url']} failed. We'll keep retrying for 24 hours.",
        "eyebrow": "Webhooks",
        "eyebrow_color": "#9a5b00",
        "headline": "Your webhook endpoint isn't answering",
        "paragraphs": [
            "We tried to send an event to your server, but it didn't accept it. We keep retrying each event for up to 24 hours, so nothing is lost yet.",
        ],
        "details": [("Endpoint", d["url"]), ("Event", d["event"]), ("Problem", d["problem"])],
        "button_label": "See what failed",
        "button_url": link("/dashboard/webhooks"),
        "note": "We send this at most once a day per endpoint.",
        "reason": "You're getting this because a webhook endpoint on your account is failing.",
    }


# ---------------------------------------------------------------------------
# Aerrand team
# ---------------------------------------------------------------------------


def team_new_business(d):
    return {
        "subject": f"New business to review: {d['business']}",
        "preheader": f"{d['applicant']} submitted {d['business']} for verification.",
        "eyebrow": "For the Aerrand team",
        "headline": "A business is waiting for approval",
        "paragraphs": [f"{d['business']} submitted its details. Check them and approve, reject or ask for more information."],
        "details": [("Business", d["business"]), ("Applicant", d["applicant"]), ("Email", d["email"]), ("Website", d["website"] or "Not provided")],
        "button_label": "Review it",
        "button_url": link("/admin/verification"),
        "reason": "You're getting this because you're on the Aerrand team's email list.",
    }


# ---------------------------------------------------------------------------
# Index: builder, category, title for the preview page, and sample data
# ---------------------------------------------------------------------------

CATALOG = {
    "welcome": (welcome, "account", "Welcome", {"first_name": "Jordan", "business": "Northwind Supply Co."}),
    "verification_received": (verification_received, "account", "Verification received", {"business": "Northwind Supply Co.", "applicant": "Jordan Reyes"}),
    "verification_approved": (verification_approved, "account", "Business approved", {"business": "Northwind Supply Co."}),
    "verification_rejected": (verification_rejected, "account", "Business rejected", {"business": "Northwind Supply Co.", "message": "We couldn't match the website to the business name. Please add a link to your official site."}),
    "verification_more_info": (verification_more_info, "account", "More information needed", {"business": "Northwind Supply Co.", "message": "Please add a phone number we can reach during business hours."}),
    "business_suspended": (business_suspended, "account", "API access paused", {"business": "Northwind Supply Co."}),
    "business_unsuspended": (business_unsuspended, "account", "API access back on", {"business": "Northwind Supply Co."}),
    "api_key_event": (api_key_event, "security", "API key created / rotated / revoked", {"action": "created", "name": "Shop server", "prefix": "aer_test_7Kc2Qm", "environment": "test", "when": "Nov 19, 2026, 2:14 PM"}),
    "topup_receipt": (topup_receipt, "wallet", "Top-up receipt", {"amount": 50.0, "environment": "test", "balance": 163.47, "when": "Nov 19, 2026, 2:14 PM", "card": "Visa •••• 4242"}),
    "low_balance": (low_balance, "wallet", "Low balance", {"environment": "live", "balance": 14.20}),
    "booking_refused": (booking_refused, "wallet", "Booking refused (wallet too low)", {"environment": "live", "balance": 4.10, "needed": 9.04}),
    "refund": (refund, "wallet", "Refund", {"amount": 9.04, "reference": "NW-1045", "why": "Customer changed their mind", "balance": 172.51, "environment": "test"}),
    "balance_adjusted": (balance_adjusted, "wallet", "Balance changed by Aerrand", {"amount": 25.0, "reason_text": "Goodwill credit for a late delivery", "balance": 188.47, "environment": "live"}),
    "delivery_no_driver": (delivery_no_driver, "deliveries", "Cancelled: no driver", {"reference": "NW-1048", "dropoff": "326 Randolph Ave, Windsor, ON", "refunded": 8.28, "test_mode": True}),
    "webhook_failing": (webhook_failing, "webhooks", "Webhook endpoint failing", {"url": "https://northwind.example/hooks/aerrand", "event": "errand.delivered", "problem": "Timed out after 10 seconds"}),
    "team_new_business": (team_new_business, "team", "Team: new business to review", {"business": "Northwind Supply Co.", "applicant": "Jordan Reyes", "email": "jordan@northwind.example", "website": "https://northwind.example"}),
}
