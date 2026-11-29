# Testing the public API with curl

A copy-paste walk through the happy path: quote, book, track, change the drop-off, cancel.
Field names follow `docs/aerrand-api-shapes.pdf`.

## Before you start

1. Start the backend: `cd backend`, then `python manage.py runserver`.
2. Sign in to the dashboard with an **approved** business and create a **Test** key with all permissions.
3. Open **Wallet** in the dashboard and top up the **test wallet** (for example $50). Bookings are paid from it
   straight away. It's fake money: the top-up uses a test payment page.
4. Set two variables. On Windows, run these in **Git Bash** (PowerShell quotes JSON differently).

```bash
export API=http://127.0.0.1:8000/v1
export KEY=aer_test_paste-your-key-here
```

## 1. Check the service area

```bash
curl -s $API/service-areas -H "Authorization: Bearer $KEY"
```

## 2. Get a quote

```bash
curl -s -X POST $API/quotes \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"pickup":{"lat":42.3149,"lng":-83.0364},
       "stops":[{"lat":42.3201,"lng":-83.0187,"parcels":{"small":2}}]}'
```

Copy `quote_id` from the answer. It lasts 15 minutes and can be used once.

```bash
export QUOTE=qt_paste-the-quote-id
```

## 3. Book the delivery

`lat` and `lng` are strings here. Sending the same `Idempotency-Key` again returns the same errand instead of booking twice
(and charges the wallet only once).

With no `payment`, the price is taken from your wallet (`"payment": {"method": "wallet"}`). The answer has
`"status": "broadcasted"` and `"payment": {"status": "paid", "method": "wallet"}`. Other methods: `invoice` (an Aerrand admin
marks it paid) and `checkout_link` (the answer has a `checkout_url` to a test payment page).

Aerrand then offers the delivery to its test drivers, one at a time. When one accepts, they deliver it step by step
(about half a minute). If nobody accepts, the errand is cancelled and the money goes back to the wallet. Admins can
watch and answer offers on the admin **Drivers** page.

```bash
curl -s -X POST $API/errands \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001" \
  -d '{"quote_id":"'$QUOTE'","reference":"SHOP-1001",
       "pickup":{"label":"500 Ouellette Ave, Windsor, ON","lat":"42.3149","lng":"-83.0364",
                 "contact":{"name":"Store 14","phone_number":"+15195550137","preference":"pickup"}},
       "dropoff":{"label":"1823 Wyandotte St E, Windsor, ON","lat":"42.3201","lng":"-83.0187",
                  "contact":{"name":"Jordan Alvarez","phone_number":"+15195550188","preference":"leave_at_door"}}}'
```

Copy `errand_id` from the answer.

```bash
export ERRAND=paste-the-errand-id
```

## 4. Track it

The booking's `tracking.public_url` opens the **customer tracking page** (`/track/<errand_id>` on the dashboard site):
a live map with the driver moving along the road, the stage, and an arrival estimate. No login: the errand id is the token.

To book for later, send `"scheduled_at": "2026-11-14T15:00:00Z"`. It's paid straight away but waits ("pending") until
15 minutes before that time, then goes to drivers.

```bash
curl -s $API/errands/$ERRAND/tracking -H "Authorization: Bearer $KEY"
curl -s $API/errands/$ERRAND -H "Authorization: Bearer $KEY"
```

The customer-safe version needs no key:

```bash
curl -s $API/errands/$ERRAND/public
```

## 5. Change the drop-off instructions

Send only the fields you're changing.

```bash
curl -s -X PUT $API/errands/$ERRAND/dropoff \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"instructions":"Leave with the concierge in the lobby."}'
```

## 6. Check the wallet

```bash
curl -s $API/wallet -H "Authorization: Bearer $KEY"
```

The balance for your key's mode (test or live) and the latest top-ups, charges and refunds. Needs the "Read wallet" permission.

## 7. Cancel

Cancelling an errand paid from the wallet puts its price back in the wallet (once).

```bash
curl -s -X POST $API/errands/$ERRAND/cancel \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: cancel-1001" \
  -d '{"reason":"Customer cancelled the order"}'
```

## Errors you can try on purpose

| Try this | You get |
|---|---|
| Leave out the `Authorization` header | `401 invalid_api_key` |
| Use a key without "Create and update aerrands" to book | `403 insufficient_scope` |
| Book with a quote older than 15 minutes | `409 quote_expired` |
| Ask for a quote with the drop-off in Toronto (`"lat":"43.6532","lng":"-79.3832"`) | `412 service_area_unavailable` (it is never priced) |
| Quote 2 Large parcels with `"vehicle_type":"car"` | `400 validation_failed` (they need a van or truck) |
| Send `"lat":"0","lng":"0"` | `400 validation_failed` |
| Cancel the same errand twice | `409 cancel_not_allowed` |
| Book when the wallet has less than the price (try a live key with an empty live wallet) | `402 insufficient_funds` |

Every error looks like `{"error": {"code": "...", "message": "...", "details": {}}}`.
