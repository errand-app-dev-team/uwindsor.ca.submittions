import { useEffect, useState } from "react";
import { money, storeApi } from "../api.js";
import DeliveryMap from "../DeliveryMap.jsx";
import ErrorBox from "../ErrorBox.jsx";

const STATUS_TEXT = {
  pending_payment: "Waiting for payment",
  pending: "Paid, waiting for a driver",
  broadcasted: "Looking for a driver",
  accepted: "Driver on the way to the store",
  arrived: "Driver at the store",
  picked_up: "Picked up",
  in_transit: "On the way to you",
  arrived_dropoff: "Driver at your door",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const STEPS = ["broadcasted", "accepted", "picked_up", "in_transit", "delivered"];
const STEP_OF = { pending_payment: 0, pending: 0, broadcasted: 0, accepted: 1, arrived: 1, picked_up: 2, in_transit: 3, arrived_dropoff: 3, delivered: 4 };
const FINISHED = ["delivered", "cancelled"];
const REFRESH_MS = 4000;

export default function OrderConfirmation({ order, onShop }) {
  const [tracking, setTracking] = useState(null);
  const [live, setLive] = useState(null); // the customer-safe view, for the map
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const [result, view] = await Promise.all([
        storeApi(`/orders/${order.errand_id}/tracking`),
        storeApi(`/orders/${order.errand_id}/public`).catch(() => null),
      ]);
      setTracking(result.data);
      if (view?.data) setLive(view.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  const status = tracking?.status ?? order.status;

  // Follow the delivery by itself until it's done.
  useEffect(() => {
    refresh();
  }, [order.errand_id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (FINISHED.includes(status)) return;
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [status, order.errand_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = STEP_OF[status] ?? 0;
  const publicUrl = order.tracking?.public_url;

  return (
    <section className="confirmation">
      <div className="card">
        <p className="eyebrow">Order {order.reference}</p>
        <h1>Thanks, your order is booked</h1>
        <p className="muted">Aerrand will deliver it to {order.address?.label}.</p>

        <div className="map-box">
          {live ? <DeliveryMap data={live} /> : <div className="dm dm-loading" />}
          {!FINISHED.includes(status) && (
            <span className="live-badge">
              <i aria-hidden="true" /> Live
            </span>
          )}
        </div>

        {status !== "cancelled" && (
          <ol className="progress" aria-label="Delivery progress">
            {STEPS.map((s, i) => (
              <li key={s} className={i < step ? "done" : i === step ? "now" : ""}>
                <span />
                {["Finding driver", "Driver assigned", "Picked up", "On the way", "Delivered"][i]}
              </li>
            ))}
          </ol>
        )}

        <div className="status">
          <span className={`pill pill-${status}`} key={status}>
            {STATUS_TEXT[status] || status}
          </span>
          <button type="button" className="btn small" onClick={refresh} disabled={loading}>
            {loading ? "Checking…" : "Refresh status"}
          </button>
        </div>
        <ErrorBox error={error} />

        <dl className="facts">
          <div>
            <dt>Errand ID</dt>
            <dd>
              <code>{order.errand_id}</code>
            </dd>
          </div>
          <div>
            <dt>Driver</dt>
            <dd>
              {tracking?.driver ? `${tracking.driver.name} · ${tracking.driver.vehicle_model} (${tracking.driver.plate_number})` : "Not assigned yet"}
            </dd>
          </div>
          <div>
            <dt>Delivery code</dt>
            <dd>
              <code>{order.delivery_code}</code> <span className="muted small">the customer gives this to the driver</span>
            </dd>
          </div>
          <div>
            <dt>Paid</dt>
            <dd>
              {money(order.itemsTotal)} items + {money(order.pricing.charge_total)} delivery ({order.payment.status}
              {order.payment.method === "wallet" ? ", from the shop's Aerrand wallet" : ""})
            </dd>
          </div>
        </dl>

        <div className="actions">
          {publicUrl && (
            <a className="btn" href={publicUrl} target="_blank" rel="noreferrer">
              Open the customer tracking page ↗
            </a>
          )}
          <button type="button" className="btn primary" onClick={onShop}>
            Keep shopping
          </button>
        </div>
      </div>
    </section>
  );
}
