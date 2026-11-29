import { useEffect, useMemo, useState } from 'react';
import LiveMap from '../../../components/map/LiveMap';
import { listAerrands } from '../dashboardApi';
import { useDashboard } from '../DashboardLayout';
import { Aerrand, AerrandStatus } from '../types';
import { Chip, EmptyState, ErrorBox, Modal, PageHeader, Skeleton, clock, money, useLoad } from '../ui';

const REFRESH_MS = 10_000; // check for new deliveries and status changes every 10 seconds
const OPEN_REFRESH_MS = 3_000; // while a delivery's detail (and map) is open

export const STATUS_LABEL: Record<AerrandStatus, string> = {
  pending_payment: 'Waiting for payment',
  pending: 'Paid, waiting for dispatch',
  broadcasted: 'Finding a driver',
  accepted: 'Driver on the way to pickup',
  arrived: 'Driver at pickup',
  picked_up: 'Picked up',
  in_transit: 'On the way',
  arrived_dropoff: 'Driver at the door',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export const STATUS_TONE: Record<AerrandStatus, 'good' | 'warn' | 'bad' | 'brand' | 'neutral'> = {
  pending_payment: 'warn',
  pending: 'warn',
  broadcasted: 'warn',
  accepted: 'brand',
  arrived: 'brand',
  picked_up: 'brand',
  in_transit: 'brand',
  arrived_dropoff: 'brand',
  delivered: 'good',
  cancelled: 'neutral',
};

const FILTERS: { id: 'all' | 'active' | 'delivered' | 'cancelled'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'In progress' },
  { id: 'delivered', label: 'Delivered' },
  { id: 'cancelled', label: 'Cancelled' },
];

const statusLabel = (status: string) => STATUS_LABEL[status as AerrandStatus] ?? status;
const statusTone = (status: string) => STATUS_TONE[status as AerrandStatus] ?? 'neutral';

export default function AerrandsPage() {
  const { showTest } = useDashboard();
  const { data, loading, error, reload } = useLoad(() => listAerrands(showTest), [showTest]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  // Keep the list (and an open detail panel) up to date.
  useEffect(() => {
    // Faster while a delivery is open, so its map moves smoothly.
    const timer = setInterval(reload, openId ? OPEN_REFRESH_MS : REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload, openId]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter((a) => {
      const finished = a.status === 'delivered' || a.status === 'cancelled';
      if (filter === 'active' && finished) return false;
      if (filter === 'delivered' && a.status !== 'delivered') return false;
      if (filter === 'cancelled' && a.status !== 'cancelled') return false;
      if (q && !`${a.id} ${a.reference ?? ''} ${a.dropoff} ${a.items ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, filter, query]);

  const open = data?.find((a) => a.id === openId) ?? null;

  return (
    <>
      <PageHeader
        title="Aerrands"
        description="Deliveries booked through your API keys. This page checks for updates every 10 seconds."
        action={
          <button type="button" className="db-btn db-btn--ghost" onClick={reload} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      <div className="db-toolbar">
        <div className="db-tabs" role="tablist" aria-label="Filter by status">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        <label className="db-search">
          <span className="db-sr">Search aerrands</span>
          <input id="aerrand-search" type="search" placeholder="Search by reference, address or item" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      {loading && !data && <Skeleton rows={4} />}
      {error && <ErrorBox message={error} onRetry={reload} />}

      {data && rows.length === 0 && (
        <div className="db-card">
          <EmptyState image="package" title={data.length ? 'Nothing matches' : 'No deliveries yet'}>
            {data.length
              ? 'Try a different filter or search.'
              : showTest
                ? 'Book one with an API key (for example from the demo store) and it appears here.'
                : 'Turn on “Show test data” to see test bookings.'}
          </EmptyState>
        </div>
      )}

      {rows.length > 0 && (
        <div className="db-card db-table-wrap">
          <table className="db-table db-table--click">
            <thead>
              <tr>
                <th>Delivery</th>
                <th>Reference</th>
                <th>Drop-off</th>
                <th>Driver</th>
                <th>Status</th>
                <th>Total</th>
                <th>Booked</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} onClick={() => setOpenId(a.id)}>
                  <td data-label="Delivery">
                    <button type="button" className="db-row-link" onClick={() => setOpenId(a.id)}>
                      <code>{a.id.slice(0, 8)}</code>
                    </button>
                    <span className="db-badges">
                      <Chip tone="brand">API</Chip>
                      {a.testMode && <Chip tone="test">Test</Chip>}
                    </span>
                    {a.items && <small className="db-sub">{a.items}</small>}
                  </td>
                  <td data-label="Reference">{a.reference ?? <span className="db-muted">—</span>}</td>
                  <td data-label="Drop-off">
                    {a.dropoff}
                    {a.stops > 1 && <small className="db-sub">Part of a {a.stops}-stop route</small>}
                  </td>
                  <td data-label="Driver">{a.driver ? a.driver.name : <span className="db-muted">Not yet</span>}</td>
                  <td data-label="Status">
                    <Chip tone={statusTone(a.status)}>{statusLabel(a.status)}</Chip>
                  </td>
                  <td data-label="Total">{money(a.total)}</td>
                  <td data-label="Booked">{clock(a.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && <DeliveryDetail delivery={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

const PAYMENT_METHOD: Record<string, string> = { wallet: 'wallet', invoice: 'invoice', checkout_link: 'payment link' };

const ON_THE_ROAD = ['accepted', 'arrived', 'picked_up', 'in_transit', 'arrived_dropoff'];

function DeliveryDetail({ delivery: a, onClose }: { delivery: Aerrand; onClose: () => void }) {
  const moving = ON_THE_ROAD.includes(a.status);
  return (
    <Modal title={a.reference ?? `Delivery ${a.id.slice(0, 8)}`} onClose={onClose} wide>
      <div className="db-detail">
        <div className="db-detail-map">
          <LiveMap
            pickup={a.pickupPoint}
            dropoff={a.dropoffPoint}
            routeLine={a.routeLine}
            driver={moving ? a.driverLocation : null}
            vehicleType={a.driver?.vehicleType}
            height={240}
            label={`Map of ${a.reference ?? 'this delivery'}`}
          />
          {moving && <span className="db-map-live">Live</span>}
          <a className="db-map-link" href={`/track/${a.id}`} target="_blank" rel="noreferrer">
            Customer tracking page ↗
          </a>
        </div>
        <div className="db-detail-grid">
          <div>
            <span>Status</span>
            <Chip tone={statusTone(a.status)}>{statusLabel(a.status)}</Chip>
          </div>
          <div>
            <span>Driver and vehicle</span>
            <strong>{a.driver ? `${a.driver.name} · ${a.driver.vehicleModel} (${a.driver.vehicleType}), ${a.driver.plate}` : 'Not assigned yet'}</strong>
          </div>
          <div>
            <span>Pickup</span>
            <strong>{a.pickup}</strong>
          </div>
          <div>
            <span>Drop-off</span>
            <strong>{a.dropoff}</strong>
          </div>
          <div>
            <span>Items</span>
            <strong>{a.items ?? '—'}</strong>
          </div>
          <div>
            <span>Price</span>
            <strong>
              {money(a.total)} {a.stops > 1 && <small className="db-muted">({money(a.price)} for this stop)</small>}
            </strong>
          </div>
          <div>
            <span>Payment</span>
            <strong>
              {a.paid ? 'Paid' : 'Not paid yet'} · {PAYMENT_METHOD[a.paymentMethod] ?? a.paymentMethod}
              {a.refunded && <small className="db-sub">Refunded to your wallet</small>}
            </strong>
          </div>
          <div>
            <span>Booked with key</span>
            <code>{a.keyPrefix ? `${a.keyPrefix}…` : '—'}</code>
          </div>
        </div>

        {a.status === 'pending' && a.scheduledAt && (
          <p className="db-callout">
            Scheduled for {new Date(a.scheduledAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.
            Drivers get the offer 15 minutes before.
          </p>
        )}
        {a.status === 'broadcasted' && (
          <p className="db-callout">Aerrand is offering this delivery to nearby drivers, one at a time. It updates as soon as one accepts.</p>
        )}
        {a.status === 'cancelled' && a.cancelReason && (
          <p className="db-callout db-callout--warn">
            Cancelled: {a.cancelReason}.{a.refunded && ' The money went back to your wallet.'}
          </p>
        )}

        <h3 className="db-h3">Timeline</h3>
        <ol className="db-timeline">
          {a.timeline.map((t, i) => (
            <li key={`${t.status}-${i}`}>
              <strong>{statusLabel(t.status)}</strong>
              <span className="db-muted">{clock(t.at)}</span>
            </li>
          ))}
        </ol>

        {a.proofPhotoUrl && (
          <>
            <h3 className="db-h3">Proof of delivery</h3>
            <img className="db-proof" src={a.proofPhotoUrl} alt="Proof of delivery photo" />
          </>
        )}
      </div>
    </Modal>
  );
}
