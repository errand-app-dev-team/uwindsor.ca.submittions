import { useEffect, useState } from "react";
import { PRODUCTS, STORE } from "../../shared/catalog.js";
import AddressSearch from "../AddressSearch.jsx";
import { money, storeApi } from "../api.js";
import ErrorBox from "../ErrorBox.jsx";

const VEHICLE_NAMES = { scooter: "🛵 Scooter", motorcycle: "🏍️ Motorcycle", car: "🚗 Car", van: "🚐 Van", truck: "🚚 Truck" };

export default function Checkout({ cart, onQuantity, onPlaced, onSettings }) {
  // Addresses are { label, lat, lng }. The pickup starts as the store's own address.
  const [pickup, setPickup] = useState({ label: STORE.label, lat: STORE.lat, lng: STORE.lng });
  const [dropoff, setDropoff] = useState(null);
  // The vehicle the customer picked, and for which route. Changing an address or the cart
  // makes it "no choice" again, so the recommended vehicle is used.
  const [choice, setChoice] = useState({ route: "", vehicle: null });
  const [customerName, setCustomerName] = useState("Jordan Alvarez");
  const [customerPhone, setCustomerPhone] = useState("+15195550188");
  const [instructions, setInstructions] = useState("");
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState(null);

  const lines = PRODUCTS.filter((p) => cart[p.id]).map((p) => ({ ...p, quantity: cart[p.id] }));
  const itemsTotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const route = JSON.stringify([pickup, dropoff, cart]);
  const chosenVehicle = choice.route === route ? choice.vehicle : null;
  // What's selected on screen: the customer's choice, or else what Aerrand recommends.
  const vehicle = chosenVehicle || quote?.recommendedVehicle || null;

  function quoteBody() {
    return { pickup, dropoff, cart, vehicleType: chosenVehicle };
  }

  // Ask Aerrand for a delivery price whenever an address, the cart or the chosen vehicle changes.
  useEffect(() => {
    if (!pickup || !dropoff || lines.length === 0) {
      setQuote(null);
      return;
    }
    let current = true;
    setQuoting(true);
    setError(null);
    storeApi("/quote", { method: "POST", body: quoteBody() })
      .then((result) => current && setQuote(result))
      .catch((err) => {
        if (!current) return;
        setQuote(null);
        setError(err);
      })
      .finally(() => current && setQuoting(false));
    return () => {
      current = false; // a newer request replaced this one
    };
  }, [route, chosenVehicle]); // eslint-disable-line react-hooks/exhaustive-deps

  async function placeOrder(event) {
    event.preventDefault();
    setPlacing(true);
    setError(null);
    try {
      const booked = await storeApi("/orders", {
        method: "POST",
        body: {
          pickup,
          dropoff,
          vehicleType: vehicle,
          cart,
          quoteId: quote.quote_id,
          customerName,
          customerPhone,
          instructions,
          idempotencyKey: crypto.randomUUID(),
        },
      });
      onPlaced({ ...booked, itemsTotal, address: dropoff });
    } catch (err) {
      setError(err);
      setPlacing(false);
    }
  }

  async function newPrice() {
    setError(null);
    setQuoting(true);
    try {
      setQuote(await storeApi("/quote", { method: "POST", body: quoteBody() }));
    } catch (err) {
      setError(err);
    } finally {
      setQuoting(false);
    }
  }

  if (lines.length === 0) {
    return (
      <section>
        <h1>Cart</h1>
        <p className="muted">Your cart is empty. Add something from the shop first.</p>
      </section>
    );
  }

  const deliveryPrice = quote ? quote.chargeTotal : null;

  return (
    <section className="checkout">
      <div>
        <h1>Cart and checkout</h1>

        <div className="card">
          <h2>Your items</h2>
          <ul className="lines">
            {lines.map((line) => (
              <li key={line.id}>
                <span aria-hidden="true">{line.emoji}</span>
                <span className="line-name">{line.name}</span>
                <label className="qty">
                  <span className="sr-only">Quantity of {line.name}</span>
                  <input
                    id={`qty-${line.id}`}
                    type="number"
                    min="0"
                    max="20"
                    value={line.quantity}
                    onChange={(e) => onQuantity(line.id, Number(e.target.value))}
                  />
                </label>
                <span className="line-price">{money(line.price * line.quantity)}</span>
              </li>
            ))}
          </ul>
        </div>

        <form className="card form" onSubmit={placeOrder}>
          <h2>Delivery</h2>
          <AddressSearch
            id="pickup"
            label="Pick up from"
            placeholder="Where the driver collects the order"
            picked={pickup}
            onPick={setPickup}
          />
          <AddressSearch
            id="dropoff"
            label="Deliver to"
            placeholder="Start typing your address, e.g. 401 Sunset Ave Windsor"
            picked={dropoff}
            onPick={setDropoff}
          />

          {quote?.vehicleOptions && (
            <fieldset className="vehicles">
              <legend>Vehicle</legend>
              <div className="vehicle-list">
                {quote.vehicleOptions.map((option) => (
                  <label key={option.vehicle} className={`vehicle${option.fits ? "" : " is-off"}${vehicle === option.vehicle ? " is-on" : ""}`}>
                    <input
                      type="radio"
                      name="vehicle"
                      value={option.vehicle}
                      checked={vehicle === option.vehicle}
                      disabled={!option.fits || quoting}
                      onChange={() => setChoice({ route, vehicle: option.vehicle })}
                    />
                    <strong>{VEHICLE_NAMES[option.vehicle] || option.vehicle}</strong>
                    <small>
                      {!option.fits
                        ? quote.requiresCargoVehicle && !option.cargo
                          ? "Large items need a van or truck"
                          : "Too small for this order"
                        : option.vehicle === quote.recommendedVehicle
                          ? "Suggested"
                          : "Fits"}
                    </small>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="row">
            <label>
              <span>Name</span>
              <input id="customer-name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} required />
            </label>
            <label>
              <span>Phone</span>
              <input id="customer-phone" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} required />
            </label>
          </div>
          <label>
            <span>Note for the driver (optional)</span>
            <input id="instructions" value={instructions} placeholder="Buzzer 4B" onChange={(e) => setInstructions(e.target.value)} />
          </label>

          <ErrorBox error={error} />
          {error?.code === "insufficient_funds" && (
            <p className="muted">
              The shop pays for delivery from its prepaid Aerrand wallet. Top it up in the Aerrand dashboard (Wallet → Top up), then
              place the order again.
            </p>
          )}
          {error?.code === "not_configured" && (
            <button type="button" className="btn" onClick={onSettings}>
              Open delivery settings
            </button>
          )}
          {/* Pricing failed (or the price expired): let the customer ask again without changing anything. */}
          {error && dropoff && (!quote || error.code === "quote_expired") && error.code !== "not_configured" && (
            <button type="button" className="btn" onClick={newPrice} disabled={quoting}>
              {quoting ? "Trying again…" : "Get the delivery price again"}
            </button>
          )}

          <button type="submit" className="btn primary big" disabled={!quote || quoting || placing}>
            {placing ? "Booking delivery…" : "Place order"}
          </button>
        </form>
      </div>

      <aside className="card summary">
        <h2>Order summary</h2>
        <dl>
          <div>
            <dt>Items</dt>
            <dd>{money(itemsTotal)}</dd>
          </div>
          <div>
            <dt>Delivery by Aerrand</dt>
            <dd>{quoting ? "Pricing…" : deliveryPrice !== null ? money(deliveryPrice) : "Pick an address"}</dd>
          </div>
          <div className="total">
            <dt>Total</dt>
            <dd>{money(itemsTotal + (deliveryPrice || 0))}</dd>
          </div>
        </dl>
        {quote && (
          <p className="muted small">
            {quote.routeKm} km by {vehicle}. Price held until{" "}
            {new Date(quote.expires_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
            <br />
            Quote <code>{quote.quote_id}</code>
          </p>
        )}
      </aside>
    </section>
  );
}
