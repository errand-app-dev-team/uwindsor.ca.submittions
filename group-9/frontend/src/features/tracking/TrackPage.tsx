import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { useParams } from 'react-router-dom';
import LiveMap from '../../components/map/LiveMap';
import { PublicErrand, getPublicErrand } from './trackingApi';
import './track.css';

const POLL_MS = 3_000;
const AVERAGE_KMH = 30; // city driving, for the "arriving in" estimate

// The five stages the customer sees, and which statuses belong to each.
const STAGES = [
  { label: 'Confirmed', statuses: ['pending_payment', 'pending', 'broadcasted'] },
  { label: 'Driver assigned', statuses: ['accepted', 'arrived'] },
  { label: 'Picked up', statuses: ['picked_up'] },
  { label: 'On the way', statuses: ['in_transit', 'arrived_dropoff'] },
  { label: 'Delivered', statuses: ['delivered'] },
];

const HEADLINE: Record<string, { title: string; text: string }> = {
  pending_payment: { title: 'Order received', text: 'The store is confirming your order.' },
  pending: { title: 'Order confirmed', text: 'We’ll find a driver when it’s time.' },
  broadcasted: { title: 'Finding your driver', text: 'We’re matching your order with a driver nearby.' },
  accepted: { title: 'Driver on the way to the store', text: 'Your driver is heading to pick up your order.' },
  arrived: { title: 'Driver at the store', text: 'Your order is being handed over.' },
  picked_up: { title: 'Order picked up', text: 'Your driver has your order.' },
  in_transit: { title: 'On the way to you', text: 'Your driver is heading your way.' },
  arrived_dropoff: { title: 'Your driver is here', text: 'Your driver is at your door.' },
  delivered: { title: 'Delivered', text: 'Your order was delivered. Enjoy!' },
  cancelled: { title: 'Delivery cancelled', text: 'This delivery was cancelled. The store will be in touch.' },
};

const TIMELINE_TEXT: Record<string, string> = {
  pending_payment: 'Order placed',
  pending: 'Payment confirmed',
  broadcasted: 'Looking for a driver',
  accepted: 'Driver assigned',
  arrived: 'Driver arrived at the store',
  picked_up: 'Order picked up',
  in_transit: 'On the way',
  arrived_dropoff: 'Driver at your door',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

const FINISHED = ['delivered', 'cancelled'];

/** The space the card covers (measured): the bottom of the screen on phones, the left side on wider screens. */
function useCardInset(card: React.RefObject<HTMLElement | null>) {
  const [inset, setInset] = useState<{ top: number; right?: number; bottom?: number; left?: number }>({ top: 60 });
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const measure = () => {
      const wide = window.innerWidth >= 760;
      // Leave room on the right for the zoom and recenter buttons.
      setInset(wide ? { top: 60, right: 56, left: el.offsetWidth + 24 } : { top: 70, right: 56, bottom: el.offsetHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [card]);
  return inset;
}

function km(a: [number, number], b: [number, number]) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const x = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(x));
}

/** Road distance left: from the point on the route closest to the driver, to the end. */
function kmLeft(route: [number, number][], driver: [number, number]) {
  if (route.length < 2) return null;
  let nearest = 0;
  let best = Infinity;
  route.forEach((p, i) => {
    const d = km(p, driver);
    if (d < best) {
      best = d;
      nearest = i;
    }
  });
  let total = best;
  for (let i = nearest; i < route.length - 1; i++) total += km(route[i], route[i + 1]);
  return total;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/*
  The page a business's customer opens from their order email or SMS: /track/<errand_id>.
  No login: the errand id is the token (Aerrand API document, section 7d). It shows the safe
  subset only: status, the two addresses, the driver's first name, vehicle and plate, and the map.
*/
export default function TrackPage() {
  const { errandId = '' } = useParams();
  const [errand, setErrand] = useState<PublicErrand | null>(null);
  const [missing, setMissing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const finished = errand ? FINISHED.includes(errand.status) : false;
  const timer = useRef<number | null>(null);
  const card = useRef<HTMLElement>(null);
  const inset = useCardInset(card);

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const next = await getPublicErrand(errandId);
        if (!alive) return;
        setOffline(false);
        if (next === null) setMissing(true);
        else setErrand(next);
        if (next && FINISHED.includes(next.status)) return; // nothing more will change
      } catch {
        if (alive) setOffline(true);
      }
      if (alive) timer.current = window.setTimeout(load, POLL_MS);
    }
    load();
    return () => {
      alive = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [errandId]);

  useEffect(() => {
    if (errand) document.title = `${HEADLINE[errand.status]?.title ?? 'Your delivery'} · Aerrand`;
  }, [errand?.status]);

  const stage = errand ? STAGES.findIndex((s) => s.statuses.includes(errand.status)) : -1;
  const driverPoint = errand?.driver_lat && errand.driver_lng ? { lat: Number(errand.driver_lat), lng: Number(errand.driver_lng) } : null;
  const route = useMemo(() => (errand?.route_line ?? []) as [number, number][], [errand?.route_line?.length]);

  const eta = useMemo(() => {
    if (!errand || !driverPoint || !['picked_up', 'in_transit'].includes(errand.status)) return null;
    const left = kmLeft(route, [driverPoint.lat, driverPoint.lng]);
    if (left === null) return null;
    return Math.max(1, Math.round((left / AVERAGE_KMH) * 60));
  }, [errand?.status, driverPoint?.lat, driverPoint?.lng, route]);

  if (missing) {
    return (
      <div className="tr tr--center">
        <div className="tr-empty">
          <span className="tr-empty-icon" aria-hidden="true">?</span>
          <h1>We can’t find this delivery</h1>
          <p>Check the link in your order message. If it still doesn’t work, contact the store you ordered from.</p>
        </div>
      </div>
    );
  }

  const headline = errand ? HEADLINE[errand.status] ?? { title: 'Your delivery', text: '' } : null;
  const showDriver = errand?.driver && !['pending_payment', 'pending', 'broadcasted', 'cancelled'].includes(errand.status);

  return (
    <div className="tr">
      <div className="tr-map">
        {errand ? (
          <LiveMap
            pickup={{ lat: Number(errand.pickup.lat), lng: Number(errand.pickup.lng) }}
            dropoff={{ lat: Number(errand.dropoff.lat), lng: Number(errand.dropoff.lng) }}
            routeLine={route}
            driver={finished ? null : driverPoint}
            vehicleType={errand.driver?.vehicle_type}
            height="100%"
            follow={['in_transit', 'accepted'].includes(errand.status)}
            inset={inset}
            zoomButtons={false}
            className="tr-lm"
            label="Where your delivery is"
          />
        ) : (
          <div className="tr-map-skeleton" />
        )}
      </div>

      <header className="tr-top">
        <span className="tr-brand">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path d="M6 22c4-10 9-15 15-16-3 4-4 8-2 12 2 5 6 6 8 5-3 4-9 5-13 2-3-2-5-3-8-3z" />
            <circle cx="22" cy="10" r="3" />
          </svg>
          aerrand
        </span>
        {errand && !finished && (
          <span className={`tr-live${offline ? ' is-off' : ''}`}>
            <span aria-hidden="true" />
            {offline ? 'Reconnecting…' : 'Live'}
          </span>
        )}
      </header>

      <section className="tr-sheet" aria-live="polite" ref={card}>
        <span className="tr-grabber" aria-hidden="true" />
        {!errand || !headline ? (
          <div className="tr-skeleton" aria-busy="true">
            <span />
            <span />
            <span />
          </div>
        ) : (
          <>
            <div className="tr-head" key={errand.status}>
              {errand.status === 'delivered' && (
                <svg className="tr-check" viewBox="0 0 52 52" aria-hidden="true">
                  <circle cx="26" cy="26" r="24" />
                  <path d="M15 27l7 7 15-16" />
                </svg>
              )}
              <div>
                <h1>{headline.title}</h1>
                <p>
                  {errand.status === 'pending' && errand.scheduled_at ? `Scheduled for ${day(errand.scheduled_at)}.` : headline.text}
                  {errand.status === 'delivered' && errand.delivered_at ? ` ${clock(errand.delivered_at)}.` : ''}
                </p>
              </div>
              {eta !== null && (
                <div className="tr-eta">
                  <strong>{eta}</strong>
                  <span>min</span>
                </div>
              )}
            </div>

            {errand.status !== 'cancelled' && (
              <ol className="tr-steps" aria-label="Delivery progress">
                {STAGES.map((s, i) => (
                  <li key={s.label} className={i < stage ? 'is-done' : i === stage ? 'is-now' : ''}>
                    <span className="tr-step-bar">
                      <span style={{ transform: `scaleX(${i < stage ? 1 : i === stage ? (stage === STAGES.length - 1 ? 1 : 0.5) : 0})` }} />
                    </span>
                    <span className="tr-step-label">{s.label}</span>
                  </li>
                ))}
              </ol>
            )}

            {showDriver && errand.driver && (
              <div className="tr-driver">
                <span className="tr-avatar" aria-hidden="true">
                  {initials(errand.driver.name)}
                </span>
                <div>
                  <strong>{errand.driver.name}</strong>
                  <span>
                    {errand.driver.vehicle_model} · <span className="tr-cap">{errand.driver.vehicle_type}</span>
                  </span>
                </div>
                <span className="tr-plate">{errand.driver.plate_number}</span>
              </div>
            )}

            {errand.status === 'broadcasted' && (
              <div className="tr-searching" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            )}

            <div className="tr-places">
              <div>
                <span className="tr-dot tr-dot--from" aria-hidden="true" />
                <div>
                  <small>From</small>
                  <span>{errand.pickup.label}</span>
                </div>
              </div>
              <div>
                <span className="tr-dot tr-dot--to" aria-hidden="true" />
                <div>
                  <small>To</small>
                  <span>{errand.dropoff.label}</span>
                </div>
              </div>
            </div>

            <button type="button" className="tr-more" aria-expanded={showDetails} onClick={() => setShowDetails((v) => !v)}>
              {showDetails ? 'Hide updates' : 'Show all updates'}
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            <div className={`tr-details${showDetails ? ' is-open' : ''}`}>
              <div>
                <ol className="tr-timeline">
                  {[...errand.timeline].reverse().map((t, i) => (
                    <li key={`${t.at}-${i}`}>
                      <span>{TIMELINE_TEXT[t.status ?? ''] ?? t.state.replaceAll('_', ' ').toLowerCase()}</span>
                      <time dateTime={t.at}>{clock(t.at)}</time>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </>
        )}
        <p className="tr-foot">Delivered by Aerrand · Windsor, ON</p>
      </section>
    </div>
  );
}
