# Riverside Goods: Aerrand demo store

A pretend shop that books its deliveries through the Aerrand API, so you can test API keys the way a real business would.

- **Shop** (React + Vite, port 5174): products, cart, checkout, order confirmation, delivery settings.
- **Store server** (Express, port 4000): holds the Aerrand API key and makes every Aerrand call.

The API key never stays in the browser. You paste it once in **Profile → Delivery settings**. The shop sends it to the store server, which saves it in `server/settings.local.json` (git-ignored) and adds `Authorization: Bearer <key>` to every Aerrand request. The browser only ever sees a masked version like `aer_test_••••1234`.

## Run it

You need the Aerrand backend running first (`cd backend`, then `python manage.py runserver`, on port 8000).

```bash
cd demo-store
npm install
npm run dev
```

Open http://localhost:5174. `npm run dev` starts both the shop and the store server.

## Test it with a test key

1. In the Aerrand dashboard (http://localhost:5173), sign in with an **approved** business and create a **Test** key with all permissions. Copy it.
   Then open **Wallet** and top up the **test wallet** (fake money). The shop's deliveries are paid from it.
2. In the shop, open **Profile**, paste the key, keep the base URL `http://localhost:8000/v1`, and click **Save**.
3. Click **Test connection**. You should see a green "Connected. Aerrand delivers in: Windsor."
4. Add a few products and open **Cart**. Type an address (for example `401 Sunset Ave Windsor`) and pick a suggestion, or click **Use my current location**. The Aerrand delivery price appears (`POST /v1/quotes`).
5. Click **Place order** (`POST /v1/errands`). The confirmation page shows the errand ID, the status from `GET /v1/errands/{id}/tracking`, and a link to the public tracking page.

The delivery is paid from the shop's test wallet as soon as the order is placed (no real money). Aerrand's test drivers
then get the offer: one accepts and delivers it, and **Refresh status** on the confirmation page follows along. If the
wallet is too low, the order fails with `insufficient_funds`.

## Try the errors

| Do this | You see |
|---|---|
| Pick an address outside Windsor (e.g. type `Toronto`), then place the order | "Aerrand isn't available at drop-off #1 yet…" (`service_area_unavailable`) |
| Use a key with only "Get quotes", then place an order | "This key doesn't have the 'Create and update aerrands' permission…" |
| Revoke the key in the dashboard, then click Test connection | `invalid_api_key` |
| Use a key from a business that isn't approved | `business_not_approved` |
| Wait 15 minutes on the checkout page, then place the order | `quote_expired`, with a "Get a new price" button |
| Stop the Aerrand backend, then click Test connection | "Couldn't reach the Aerrand API…" |

## Files

| File | What it does |
|---|---|
| `shared/catalog.js` | Products and the store's pickup address |
| `src/AddressSearch.jsx` | The address search box and "Use my current location" |
| `server/index.js` | The store server: saves the key, calls Aerrand, and searches addresses with the free [Photon](https://photon.komoot.io) geocoder |
| `src/App.jsx` | Switches between the four screens and holds the cart |
| `src/pages/` | Shop, Checkout, OrderConfirmation, Settings |
| `src/api.js` | The one function the shop uses to call its server |

If `npm install` fails with `Cannot read properties of null (reading 'edgesOut')`, that's an npm 10.8 bug with Vite's optional packages. The `.npmrc` in this folder already works around it.

## Address search

As the customer types, the store server suggests up to 5 addresses. It uses **Google Places** when the store has a
Google Maps key, and the free **Photon** search (OpenStreetMap) otherwise.

- **Google Places** (recommended): fast, exact street numbers, Canada only, nearest to the store first. The key stays on
  the store server, like the Aerrand key.
- **Photon** (no key): limited to the Windsor area, but slower, often without house numbers, and sometimes down. A search
  that takes more than 5 seconds stops with a message.

**Use my current location** asks the browser for your position (it works on `localhost`) and turns it into an address
with the same service.

### Set up Google Places

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and turn on billing. Google gives a
   free monthly allowance; a class demo stays well inside it.
2. Under **APIs & Services → Library**, enable **Places API (New)** and **Geocoding API**.
3. Under **APIs & Services → Credentials**, create an **API key**. Restrict it to those two APIs.
4. Enable **Maps JavaScript API** too (for the live map on the order page).
5. Copy `demo-store/.env.example` to `demo-store/.env`, put the key after `GOOGLE_MAPS_API_KEY=`, and restart
   `npm run dev`. Profile → Address search then says "Using Google Places".

Each address costs one search: the suggestions and the pick share a session token, so Google bills them together.
Never commit the key: `.env` is ignored by git. The address search runs on the store server, so the key isn't
needed in the page for it. The live map does load the key in the browser (Google Maps can't draw a map
otherwise), so in Google Cloud restrict the key to your site's addresses.

## Deploy it (Render)

The store runs as one Node web service: the server serves the built shop pages and its `/store-api`.

1. In Render, **New → Web Service**, pick this repo, and set:
   - **Root directory:** `demo-store`
   - **Build command:** `npm install --include=dev && npm run build`
   - **Start command:** `npm start`
2. Add these **environment variables**:
   - `AERRAND_API_KEY`: a **test** key created in the deployed Aerrand dashboard
   - `AERRAND_BASE_URL`: the deployed API, e.g. `https://aerrand-developer-api.onrender.com/v1`
   - `GOOGLE_MAPS_API_KEY`: optional, for Google address search and maps
3. Deploy. With `AERRAND_API_KEY` set, the Profile page is read-only, so nobody visiting the shop can change the key
   or point it at another server.

Anyone who finds the shop's address can place test orders, which spend the test wallet of the key's business.
Use a test key only, never a live one.
