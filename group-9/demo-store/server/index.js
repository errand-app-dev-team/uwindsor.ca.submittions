// The store's tiny backend. It holds the Aerrand API key and makes every Aerrand call,
// so the key never reaches the browser.
//
//   GET  /store-api/addresses?q=...     address suggestions (Google Places if a Google key is set, else Photon)
//   GET  /store-api/addresses/place/:id the chosen Google suggestion's full address and coordinates
//   GET  /store-api/addresses/reverse   the address at a lat/lng ("Use my current location")
//   GET  /store-api/settings            masked key + base URL
//   POST /store-api/settings            save the key (once) and base URL
//   POST /store-api/test-connection     calls GET /v1/service-areas
//   POST /store-api/quote               calls POST /v1/quotes
//   POST /store-api/orders              calls POST /v1/errands
//   GET  /store-api/orders/:id/tracking calls GET /v1/errands/{id}/tracking
//   GET  /store-api/orders/:id/public   calls GET /v1/errands/{id}/public (for the live map; no key needed)

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { STORE, cartToParcel, cartToParcels } from "../shared/catalog.js";

// Secrets such as GOOGLE_MAPS_API_KEY live in demo-store/.env (ignored by git). Restart after changing it.
const ENV_FILE = new URL("../.env", import.meta.url);
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const PORT = Number(process.env.PORT) || 4000; // a host like Render sets PORT
const DIST = fileURLToPath(new URL("../dist", import.meta.url)); // the built shop (npm run build)
const SETTINGS_FILE = new URL("./settings.local.json", import.meta.url); // in .gitignore
const DEFAULT_BASE_URL = "http://localhost:8000/v1";
const KEY_FORMAT = /^aer_(test|live)_[A-Za-z0-9]{40}$/;
// Free OpenStreetMap geocoder. Results near the store come first (lat/lon), but it doesn't filter.
const PHOTON_URL = "https://photon.komoot.io";
const PHOTON_HEADERS = { "User-Agent": "RiversideGoods-AerrandDemo/0.1" };
// Photon only searches Windsor-Essex (minLon,minLat,maxLon,maxLat), so it never suggests a US street.
const PHOTON_BBOX = "-83.20,42.00,-82.40,42.40";
// Google Places API (New). The key stays on this server, like the Aerrand key.
const SEARCH_RADIUS_M = 30000; // prefer places within 30 km of the store
const LOOKUP_TIMEOUT_MS = 5000; // give up on a slow address service after 5 s

// ---------------------------------------------------------------------------
// Settings: the API key and base URL.
//
// On your computer they're saved from Profile into a local file that is never committed.
// When deployed, set AERRAND_API_KEY (and AERRAND_BASE_URL) as environment variables instead. Then
// the settings are locked: nobody on the internet can change the key or point the shop elsewhere.
// ---------------------------------------------------------------------------

const ENV_KEY = (process.env.AERRAND_API_KEY || "").trim();
const SETTINGS_LOCKED = Boolean(ENV_KEY);

function loadSettings() {
  if (SETTINGS_LOCKED) return { apiKey: ENV_KEY, baseUrl: (process.env.AERRAND_BASE_URL || DEFAULT_BASE_URL).trim() };
  if (!existsSync(SETTINGS_FILE)) return { apiKey: "", baseUrl: DEFAULT_BASE_URL };
  const saved = JSON.parse(readFileSync(SETTINGS_FILE, "utf8"));
  delete saved.googleMapsKey; // older versions saved the Google key here; it now lives in .env
  return saved;
}

// The Google Maps key, from demo-store/.env (GOOGLE_MAPS_API_KEY). Never typed into a page.
const googleKey = () => (process.env.GOOGLE_MAPS_API_KEY || "").trim();

let settings = loadSettings();

function saveSettings(next) {
  settings = next;
  writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

// aer_test_••••1234 - enough to recognise the key, never the whole thing.
function maskKey(key) {
  if (!key) return null;
  const environment = key.startsWith("aer_live_") ? "aer_live_" : "aer_test_";
  return `${environment}••••${key.slice(-4)}`;
}

function publicSettings() {
  return {
    configured: Boolean(settings.apiKey),
    maskedKey: maskKey(settings.apiKey),
    environment: settings.apiKey.startsWith("aer_live_") ? "live" : settings.apiKey ? "test" : null,
    baseUrl: settings.baseUrl,
    locked: SETTINGS_LOCKED, // set by the host's environment variables; Profile can't change them
    addressSearch: googleKey() ? "google" : "photon",
    maskedGoogleKey: googleKey() ? `AIza••••${googleKey().slice(-4)}` : null,
  };
}

// ---------------------------------------------------------------------------
// Calling Aerrand
// ---------------------------------------------------------------------------

// Our own errors use the same shape as Aerrand's, so the shop shows them the same way.
function storeError(res, status, code, message) {
  return res.status(status).json({ error: { code, message, details: {} } });
}

// Call the Aerrand API with the saved key, and send Aerrand's answer (or error) back to the shop.
async function callAerrand(res, method, path, body, extraHeaders = {}) {
  if (!settings.apiKey) {
    return storeError(res, 400, "not_configured", "Add your Aerrand API key in Profile → Delivery settings first.");
  }
  let response;
  try {
    response = await fetch(settings.baseUrl.replace(/\/$/, "") + path, {
      method,
      headers: {
        Authorization: `Bearer ${settings.apiKey}`,
        "Content-Type": "application/json",
        ...extraHeaders,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    return storeError(res, 502, "aerrand_unreachable", `Couldn't reach the Aerrand API at ${settings.baseUrl}. Is it running?`);
  }
  const data = await response.json().catch(() => null);
  if (data === null) {
    return storeError(res, 502, "bad_response", `Aerrand answered with status ${response.status} but no JSON. Check the API base URL.`);
  }
  return res.status(response.status).json(data);
}

// ---------------------------------------------------------------------------
// Addresses: Google Places when a Google key is set, otherwise Photon (free, OpenStreetMap)
// ---------------------------------------------------------------------------

// Google: autocomplete gives a place id and text; the coordinates come from a second call once the
// customer picks one (place details). Both carry the same session token, so Google bills it as one search.
async function googleSuggestions(q, session) {
  const response = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": googleKey() },
    body: JSON.stringify({
      input: q,
      sessionToken: session || undefined,
      includedRegionCodes: ["ca"],
      languageCode: "en",
      locationBias: { circle: { center: { latitude: Number(STORE.lat), longitude: Number(STORE.lng) }, radius: SEARCH_RADIUS_M } },
    }),
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `Google answered ${response.status}`);
  return (data.suggestions || [])
    .filter((s) => s.placePrediction)
    .slice(0, 5)
    .map((s) => ({ id: s.placePrediction.placeId, label: s.placePrediction.text.text }));
}

async function googlePlace(placeId, session) {
  const token = session ? `&sessionToken=${encodeURIComponent(session)}` : "";
  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=en${token}`;
  const response = await fetch(url, {
    headers: { "X-Goog-Api-Key": googleKey(), "X-Goog-FieldMask": "formattedAddress,location" },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `Google answered ${response.status}`);
  return { label: data.formattedAddress, lat: data.location.latitude.toFixed(6), lng: data.location.longitude.toFixed(6) };
}

async function googleReverse(lat, lng) {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(googleKey())}`;
  const data = await (await fetch(url, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })).json();
  if (data.status !== "OK") throw new Error(data.error_message || data.status);
  return [{ label: data.results[0].formatted_address, lat: lat.toFixed(6), lng: lng.toFixed(6) }];
}

async function photonAddresses(url) {
  const response = await fetch(url, { headers: PHOTON_HEADERS, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Photon answered ${response.status}`);
  const data = await response.json();
  // Drop duplicates (Photon sometimes returns the same place twice).
  const addresses = [];
  for (const feature of data.features) {
    const address = photonToAddress(feature);
    if (!addresses.some((a) => a.label === address.label)) addresses.push(address);
  }
  return addresses;
}

function searchFailed(res, err) {
  console.warn("Address search failed:", err.message);
  const slow = err.name === "TimeoutError";
  return storeError(
    res,
    502,
    "address_search_failed",
    slow ? "Address search is slow right now. Try again, or use your current location." : "Address search isn't working right now. Try again in a moment.",
  );
}

// Turn a Photon result into { label, lat, lng }, e.g. "1823 Wyandotte St E, Windsor, Ontario N8Y 1E3, Canada".
function photonToAddress(feature) {
  const p = feature.properties;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const first = p.name && p.name !== p.street ? [p.name, street].filter(Boolean).join(", ") : street || p.name;
  const region = [p.state, p.postcode].filter(Boolean).join(" ");
  const label = [first, p.city || p.district, region, p.country].filter(Boolean).join(", ");
  const [lng, lat] = feature.geometry.coordinates;
  return { label, lat: lat.toFixed(6), lng: lng.toFixed(6) };
}

// The address the shop sent: { label, lat, lng }. Returns null if anything is missing or not a number.
function readAddress(address) {
  if (!address || typeof address.label !== "string" || !address.label.trim()) return null;
  const lat = Number(address.lat);
  const lng = Number(address.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  return { label: address.label.trim().slice(0, 255), lat: lat.toFixed(6), lng: lng.toFixed(6) };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const app = express();
app.use(express.json());

app.get("/store-api/addresses", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 200);
  if (q.length < 3) return res.json({ addresses: [] });
  try {
    if (googleKey()) return res.json({ provider: "google", addresses: await googleSuggestions(q, String(req.query.session || "")) });
    const url = `${PHOTON_URL}/api/?q=${encodeURIComponent(q)}&lat=${STORE.lat}&lon=${STORE.lng}&bbox=${PHOTON_BBOX}&limit=5`;
    res.json({ provider: "photon", addresses: await photonAddresses(url) });
  } catch (err) {
    searchFailed(res, err);
  }
});

app.get("/store-api/addresses/place/:placeId", async (req, res) => {
  if (!googleKey()) return storeError(res, 400, "no_google_key", "Google address search isn't set up.");
  try {
    res.json(await googlePlace(req.params.placeId, String(req.query.session || "")));
  } catch (err) {
    searchFailed(res, err);
  }
});

app.get("/store-api/addresses/reverse", async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return storeError(res, 400, "bad_location", "That location isn't valid.");
  try {
    if (googleKey()) return res.json({ addresses: await googleReverse(lat, lng) });
    res.json({ addresses: await photonAddresses(`${PHOTON_URL}/reverse?lat=${lat}&lon=${lng}&limit=1`) });
  } catch (err) {
    searchFailed(res, err);
  }
});

// The key for drawing Google maps in the shop's browser. A Maps key is meant to be used in browsers;
// in Google Cloud, restrict it to your site's address so nobody else can use it.
app.get("/store-api/maps-config", (req, res) => {
  res.json({ googleMapsKey: googleKey() || null });
});

app.get("/store-api/settings", (req, res) => {
  res.json(publicSettings());
});

app.post("/store-api/settings", (req, res) => {
  if (SETTINGS_LOCKED) {
    return storeError(res, 403, "settings_locked", "This shop's settings come from its host's environment variables and can't be changed here.");
  }
  const apiKey = (req.body.apiKey || "").trim();
  const baseUrl = (req.body.baseUrl || "").trim() || DEFAULT_BASE_URL;
  if (apiKey && !KEY_FORMAT.test(apiKey)) {
    return storeError(res, 400, "invalid_key_format", "That doesn't look like an Aerrand key. It starts with aer_test_ or aer_live_.");
  }
  if (!/^https?:\/\//.test(baseUrl)) {
    return storeError(res, 400, "invalid_base_url", "The API base URL must start with http:// or https://.");
  }
  // An empty key field means "keep the key I already saved".
  saveSettings({ apiKey: apiKey || settings.apiKey, baseUrl });
  res.json(publicSettings());
});

app.post("/store-api/test-connection", (req, res) => {
  callAerrand(res, "GET", "/service-areas");
});

// The pickup and drop-off the shop sent, checked. Sends an error and returns null if one is missing.
function readBothAddresses(req, res) {
  const pickup = readAddress(req.body.pickup);
  const dropoff = readAddress(req.body.dropoff);
  if (!pickup) {
    storeError(res, 400, "no_pickup", "Search for the pickup address and pick one from the list.");
    return null;
  }
  if (!dropoff) {
    storeError(res, 400, "no_address", "Search for the delivery address and pick one from the list.");
    return null;
  }
  return { pickup, dropoff };
}

app.post("/store-api/quote", (req, res) => {
  const addresses = readBothAddresses(req, res);
  if (!addresses) return;
  const parcels = cartToParcels(req.body.cart || {});
  if (Object.keys(parcels).length === 0) return storeError(res, 400, "empty_cart", "Your cart is empty.");

  const body = {
    pickup: { lat: Number(addresses.pickup.lat), lng: Number(addresses.pickup.lng) },
    stops: [{ lat: Number(addresses.dropoff.lat), lng: Number(addresses.dropoff.lng), parcels }],
  };
  // Optional: the vehicle the customer chose. Without it, Aerrand recommends one.
  if (req.body.vehicleType) body.vehicle_type = req.body.vehicleType;
  callAerrand(res, "POST", "/quotes", body);
});

app.post("/store-api/orders", (req, res) => {
  const { quoteId, vehicleType, customerName, customerPhone, instructions } = req.body;
  const addresses = readBothAddresses(req, res);
  if (!addresses) return;
  const { pickup, dropoff } = addresses;
  if (!quoteId) return storeError(res, 400, "no_quote", "Get a delivery price first.");

  const orderNumber = `RG-${Date.now().toString().slice(-6)}`;
  callAerrand(
    res,
    "POST",
    "/errands",
    {
      quote_id: quoteId,
      reference: orderNumber,
      vehicle_type: vehicleType || undefined, // empty = let Aerrand use the recommended vehicle
      parcel: cartToParcel(req.body.cart || {}), // what the customer bought, shown in the Aerrand dashboard
      pickup: {
        label: pickup.label,
        lat: pickup.lat,
        lng: pickup.lng,
        contact: { name: STORE.name, phone_number: STORE.phone, preference: "pickup" },
      },
      dropoff: {
        label: dropoff.label,
        lat: dropoff.lat,
        lng: dropoff.lng,
        contact: {
          name: customerName,
          phone_number: customerPhone,
          instructions: instructions || "",
          preference: "leave_at_door",
        },
      },
      payment: { method: "wallet" }, // paid from the shop's prepaid Aerrand wallet; 402 insufficient_funds if it's too low
      metadata: { store: "riverside-goods", order_number: orderNumber },
    },
    // A fresh key per click. If the request is retried, Aerrand won't book twice.
    { "Idempotency-Key": req.body.idempotencyKey || randomUUID() },
  );
});

app.get("/store-api/orders/:errandId/tracking", (req, res) => {
  callAerrand(res, "GET", `/errands/${encodeURIComponent(req.params.errandId)}/tracking`);
});

// The customer-safe view of a delivery, for the live map. Aerrand needs no key for this one.
app.get("/store-api/orders/:errandId/public", async (req, res) => {
  try {
    const response = await fetch(`${settings.baseUrl.replace(/\/$/, "")}/errands/${encodeURIComponent(req.params.errandId)}/public`);
    res.status(response.status).json(await response.json());
  } catch {
    storeError(res, 502, "aerrand_unreachable", `Couldn't reach the Aerrand API at ${settings.baseUrl}. Is it running?`);
  }
});

// The public tracking link needs no key, so the shop can open it directly.
app.get("/store-api/orders/:errandId/public-url", (req, res) => {
  res.json({ url: `${settings.baseUrl.replace(/\/$/, "")}/errands/${encodeURIComponent(req.params.errandId)}/public` });
});

// When deployed, this server also serves the built shop pages (npm run build makes dist/).
// Any page that isn't a file (a refresh on /cart, for example) gets the shop's index.html.
if (existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get(/^(?!\/store-api).*/, (req, res) => res.sendFile(`${DIST}/index.html`));
}

app.listen(PORT, () => {
  console.log(`Store server on http://localhost:${PORT} (Aerrand API: ${settings.baseUrl}, key ${maskKey(settings.apiKey) || "not set"})`);
  console.log(`Address search: ${googleKey() ? "Google Places" : "Photon (set GOOGLE_MAPS_API_KEY in demo-store/.env for faster, exact results)"}`);
});
