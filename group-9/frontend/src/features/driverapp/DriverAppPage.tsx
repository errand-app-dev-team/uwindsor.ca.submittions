import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import LiveMap from '../../components/map/LiveMap';
import AdminLoginPage from '../admin/AdminLoginPage';
import {
  AdminUser,
  DriverAppState,
  DriverChoice,
  answerOffer,
  currentAdmin,
  driverNextStep,
  getDriverApp,
  listDriverChoices,
  takeOverDriver,
} from '../admin/adminApi';
import SlideToConfirm from './SlideToConfirm';
import './driverapp.css';

const POLL_MS = 1_500;
const STORAGE_KEY = 'aerrand-driver-app-driver';

const PREFERENCE: Record<string, string> = {
  leave_at_door: 'Leave at the door, take a photo',
  meet_at_door: 'Hand it over at the door',
  meet_at_curb: 'Meet at the curb',
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

function remember(id: string | null) {
  try {
    if (id) sessionStorage.setItem(STORAGE_KEY, id);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private window: the app still works, it just won't remember the driver */
  }
}

function remembered() {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/*
  The driver app: play one of the test drivers on a phone-sized screen. Taking a driver over makes
  them wait for you: you accept or reject offers, and each delivery step happens when you slide.
  Leaving hands the driver back, and any delivery in progress carries on by itself.
*/
export default function DriverAppPage() {
  const [admin, setAdmin] = useState<AdminUser | null | undefined>(undefined);
  const [driverId, setDriverId] = useState<string | null>(remembered);

  useEffect(() => {
    currentAdmin().then(setAdmin);
  }, []);
  useEffect(() => {
    document.title = 'Driver app · Aerrand';
  }, []);

  if (admin === undefined) return <div className="da-boot" aria-busy="true" />;
  if (admin === null) return <AdminLoginPage onSignedIn={setAdmin} />;

  return (
    <div className="da">
      <aside className="da-intro">
        <span className="da-eyebrow">Aerrand · test drivers</span>
        <h1>Drive a delivery yourself</h1>
        <p>
          Pick a driver and they’re yours: new offers wait for you to accept or reject them, and each step of the delivery happens when you
          slide. Book something in the demo store, then watch it arrive here.
        </p>
        <ol>
          <li>Choose a driver</li>
          <li>Accept the offer</li>
          <li>Slide through pickup and drop-off</li>
        </ol>
        <p className="da-note">Leaving hands the driver back. A delivery in progress carries on by itself.</p>
      </aside>
      <div className="da-phone">
        <div className="da-screen">
          {driverId ? (
            <DriverScreen
              driverId={driverId}
              onLeave={() => {
                remember(null);
                setDriverId(null);
              }}
            />
          ) : (
            <Chooser
              onPick={(id) => {
                remember(id);
                setDriverId(id);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Choose a driver ---------------- */

function Chooser({ onPick }: { onPick: (id: string) => void }) {
  const [drivers, setDrivers] = useState<DriverChoice[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    listDriverChoices()
      .then(setDrivers)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load drivers.'));
  }, []);

  async function pick(d: DriverChoice) {
    setBusy(d.id);
    try {
      await takeOverDriver(d.id, true);
      onPick(d.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not take over this driver.');
      setBusy(null);
    }
  }

  return (
    <div className="da-chooser">
      <header className="da-chooser-head">
        <span className="da-logo" aria-hidden="true">
          <svg viewBox="0 0 32 32">
            <path d="M6 22c4-10 9-15 15-16-3 4-4 8-2 12 2 5 6 6 8 5-3 4-9 5-13 2-3-2-5-3-8-3z" />
            <circle cx="22" cy="10" r="3" />
          </svg>
        </span>
        <h2>Who’s driving?</h2>
        <p>Choose a driver to go online as.</p>
      </header>
      {error && <p className="da-error">{error}</p>}
      <ul className="da-drivers">
        {(drivers ?? Array.from({ length: 6 }, () => null)).map((d, i) =>
          d ? (
            <li key={d.id} style={{ animationDelay: `${i * 50}ms` }}>
              <button type="button" onClick={() => pick(d)} disabled={busy !== null}>
                <span className="da-avatar">{initials(d.name)}</span>
                <span className="da-driver-text">
                  <strong>{d.name}</strong>
                  <span>
                    {d.vehicleModel} · <span className="da-cap">{d.vehicleType}</span> · ★ {d.rating}
                  </span>
                </span>
                {busy === d.id ? <span className="da-spin" aria-hidden="true" /> : d.busy ? <span className="da-tag">On a delivery</span> : <span className="da-chevron" aria-hidden="true">›</span>}
              </button>
            </li>
          ) : (
            <li key={i} className="da-skel" aria-hidden="true" />
          ),
        )}
      </ul>
    </div>
  );
}

/* ---------------- Driving ---------------- */

function DriverScreen({ driverId, onLeave }: { driverId: string; onLeave: () => void }) {
  const [state, setState] = useState<DriverAppState | null>(null);
  const [error, setError] = useState('');
  const [celebrate, setCelebrate] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [now, setNow] = useState(Date.now());
  const lastJob = useRef<string | null>(null);
  const stopped = useRef(false); // set when leaving, so a late refresh can't change anything

  const refresh = useCallback(async () => {
    try {
      const next = await getDriverApp(driverId);
      if (stopped.current) return;
      setState(next);
      setError('');
    } catch (e) {
      if (!stopped.current) setError(e instanceof Error ? e.message : 'Lost connection.');
    }
  }, [driverId]);

  useEffect(() => {
    stopped.current = false;
    // Take the driver over once when the app opens (also after a page reload), then keep the screen fresh.
    takeOverDriver(driverId, true)
      .then((first) => !stopped.current && setState(first))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not take over this driver.'));
    const poll = setInterval(refresh, POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [refresh, driverId]);

  // When the last stop is delivered, celebrate for a moment.
  useEffect(() => {
    const ref = state?.job ? state.job.stops[0]?.reference ?? 'Delivery' : null;
    if (lastJob.current && !state?.job) {
      setCelebrate(lastJob.current);
      const t = setTimeout(() => setCelebrate(null), 2200);
      lastJob.current = null;
      return () => clearTimeout(t);
    }
    if (ref) lastJob.current = ref;
  }, [state?.job]);

  async function leave() {
    setLeaving(true);
    stopped.current = true;
    try {
      await takeOverDriver(driverId, false);
    } finally {
      onLeave();
    }
  }

  async function next() {
    const updated = await driverNextStep(driverId);
    setState(updated);
  }

  async function respond(accept: boolean) {
    if (!state?.offer) return;
    await answerOffer(state.offer.id, accept);
    await refresh();
  }

  if (!state) {
    return (
      <div className="da-loading">
        <span className="da-spin" aria-hidden="true" />
        {error && <p className="da-error">{error}</p>}
      </div>
    );
  }

  const { driver, offer, job } = state;
  const stop = job?.phase === 'dropoff' ? job.stops[0] : null;
  const where = job?.driverLocation ?? (driver.location ? { ...driver.location } : null);
  const sheet = offer ? 'offer' : job ? 'job' : 'idle';

  return (
    <div className="da-app">
      <div className="da-map">
        <LiveMap
          pickup={job ? job.pickupPoint : null}
          dropoff={stop ? stop.dropoffPoint : job ? job.stops[0]?.dropoffPoint ?? null : null}
          routeLine={stop?.routeLine ?? job?.stops[0]?.routeLine}
          driver={where}
          vehicleType={driver.vehicleType}
          height="100%"
          follow
          inset={{ top: 70, bottom: sheet === 'idle' ? 170 : 300 }}
          zoomButtons={false}
          className="da-lm"
          label="Your position"
        />
      </div>

      <header className="da-bar">
        <span className="da-avatar da-avatar--sm">{initials(driver.name)}</span>
        <span className="da-bar-text">
          <strong>{driver.name}</strong>
          <span>
            {driver.plate} · ★ {driver.rating}
          </span>
        </span>
        <span className="da-online">
          <i aria-hidden="true" />
          Online
        </span>
        <button type="button" className="da-leave" onClick={leave} disabled={leaving} aria-label="Leave and hand the driver back">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />
          </svg>
        </button>
      </header>

      {error && <p className="da-toast da-toast--bad">{error}</p>}

      <section className={`da-sheet da-sheet--${sheet}`} key={sheet + (job?.stops[0]?.errandId ?? '') + (job?.phase ?? '')}>
        {sheet === 'idle' && (
          <div className="da-idle">
            <span className="da-radar" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <div>
              <h2>You’re online</h2>
              <p>Waiting for a delivery nearby…</p>
            </div>
            <dl className="da-stats">
              <div>
                <dt>Deliveries</dt>
                <dd>{driver.totalDeliveries}</dd>
              </div>
              <div>
                <dt>Vehicle</dt>
                <dd className="da-cap">{driver.vehicleType}</dd>
              </div>
            </dl>
          </div>
        )}

        {sheet === 'offer' && offer && <OfferCard offer={offer} now={now} onRespond={respond} />}

        {sheet === 'job' && job && (
          <div className="da-job">
            <div className="da-job-top">
              <span className="da-step-pill">{job.phase === 'pickup' ? 'Pickup' : `Drop-off${job.stops.length > 1 ? ` · ${job.stops.length} left` : ''}`}</span>
              {job.testMode && <span className="da-tag">Test</span>}
              <span className="da-business">{job.business}</span>
            </div>
            {job.phase === 'pickup' ? (
              <>
                <h2>{job.pickup}</h2>
                <p className="da-sub">{job.pickupContact ? `Ask for ${job.pickupContact}` : 'Collect the order'}</p>
                {job.pickupInstructions && <p className="da-note-box">{job.pickupInstructions}</p>}
                <ul className="da-items">
                  {job.stops.map((s) => (
                    <li key={s.errandId}>
                      <strong>{s.reference ?? 'Order'}</strong>
                      <span>{s.items ?? 'Parcel'}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              stop && (
                <>
                  <h2>{stop.dropoff}</h2>
                  <p className="da-sub">
                    {stop.receiver ?? 'Receiver'} · {PREFERENCE[stop.preference ?? ''] ?? 'Hand it over'}
                  </p>
                  {(stop.instructions || stop.deliveryNote) && <p className="da-note-box">{[stop.instructions, stop.deliveryNote].filter(Boolean).join(' · ')}</p>}
                  {stop.status === 'arrived_dropoff' && (
                    <p className="da-code">
                      Ask for their delivery code <b>{stop.deliveryCode}</b>
                    </p>
                  )}
                </>
              )
            )}
            {job.nextAction && (
              <SlideToConfirm label={job.nextAction} tone={job.nextAction === 'Delivered' ? 'green' : 'purple'} onConfirm={next} />
            )}
          </div>
        )}
      </section>

      {celebrate && (
        <div className="da-celebrate" role="status">
          <svg viewBox="0 0 52 52" aria-hidden="true">
            <circle cx="26" cy="26" r="24" />
            <path d="M15 27l7 7 15-16" />
          </svg>
          <strong>Job finished</strong>
          <span>{celebrate}</span>
          {Array.from({ length: 14 }, (_, i) => (
            <i key={i} style={{ '--i': i } as React.CSSProperties} aria-hidden="true" />
          ))}
        </div>
      )}
    </div>
  );
}

function OfferCard({ offer, now, onRespond }: { offer: NonNullable<DriverAppState['offer']>; now: number; onRespond: (accept: boolean) => Promise<void> }) {
  const total = new Date(offer.expiresAt).getTime() - new Date(offer.createdAt).getTime();
  const left = Math.max(0, new Date(offer.expiresAt).getTime() - now);
  const share = total > 0 ? left / total : 0;
  const R = 22;
  const C = 2 * Math.PI * R;
  const [declining, setDeclining] = useState(false);

  return (
    <div className="da-offer">
      <div className="da-offer-top">
        <div>
          <span className="da-eyebrow-sm">New delivery</span>
          <strong className="da-price">${(offer.total ?? 0).toFixed(2)}</strong>
          <span className="da-sub">
            {offer.stops && offer.stops > 1 ? `${offer.stops} stops` : '1 stop'}
            {offer.distanceKm ? ` · ${Number(offer.distanceKm).toFixed(1)} km` : ''} · <span className="da-cap">{offer.vehicleType}</span>
          </span>
        </div>
        <svg className="da-ring" viewBox="0 0 52 52" role="img" aria-label={`${Math.ceil(left / 1000)} seconds to answer`}>
          <circle cx="26" cy="26" r={R} className="da-ring-track" />
          <circle cx="26" cy="26" r={R} className="da-ring-fill" style={{ strokeDasharray: C, strokeDashoffset: C * (1 - share) }} />
          <text x="26" y="26" dy="0.35em" textAnchor="middle">
            {Math.ceil(left / 1000)}
          </text>
        </svg>
      </div>
      <ol className="da-route">
        <li>
          <span className="da-dot" aria-hidden="true" />
          <div>
            <small>Pick up</small>
            <span>{offer.pickup}</span>
          </div>
        </li>
        <li>
          <span className="da-dot da-dot--to" aria-hidden="true" />
          <div>
            <small>Deliver to</small>
            <span>{offer.dropoff}</span>
          </div>
        </li>
      </ol>
      <p className="da-sub">
        {offer.business}
        {offer.reference ? ` · ${offer.reference}` : ''}
        {offer.testMode ? ' · test' : ''}
      </p>
      <SlideToConfirm label="Slide to accept" onConfirm={() => onRespond(true)} />
      <button
        type="button"
        className="da-decline"
        disabled={declining}
        onClick={async () => {
          setDeclining(true);
          try {
            await onRespond(false);
          } finally {
            setDeclining(false);
          }
        }}
      >
        {declining ? 'Declining…' : 'Decline'}
      </button>
    </div>
  );
}
