import { useEffect, useState } from 'react';
import { Chip, EmptyState, ErrorBox, PageHeader, Skeleton, Toggle, clock, money, timeAgo, useLoad, useToast } from '../dashboard/ui';
import { AdminDriver, DriverOffer, answerOffer, listDrivers, updateDriver } from './adminApi';

const REFRESH_MS = 3_000; // offers come and go quickly, so check often

const STATE: Record<AdminDriver['state'], { label: string; tone: 'good' | 'warn' | 'brand' | 'neutral' }> = {
  available: { label: 'Available', tone: 'good' },
  offered: { label: 'Has an offer', tone: 'warn' },
  busy: { label: 'Delivering', tone: 'brand' },
  offline: { label: 'Offline', tone: 'neutral' },
};

const OFFER: Record<DriverOffer['status'], { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }> = {
  pending: { label: 'Waiting', tone: 'warn' },
  accepted: { label: 'Accepted', tone: 'good' },
  rejected: { label: 'Rejected', tone: 'bad' },
  expired: { label: 'No answer', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

const CHANCES = [0, 25, 50, 80, 100];

function answeredBy(offer: DriverOffer) {
  if (!offer.answeredBy) return '—';
  if (offer.answeredBy === 'driver') return 'The driver';
  if (offer.answeredBy === 'timeout') return 'Timed out';
  if (offer.answeredBy.startsWith('admin:')) return `Admin (${offer.answeredBy.slice(6)})`;
  return offer.answeredBy;
}

function secondsLeft(iso: string) {
  return Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000));
}

// The fake drivers. Paid deliveries are offered to one free driver at a time; if they reject,
// the next one gets it, and if nobody accepts, the delivery is cancelled and refunded.
export default function DriversPage() {
  const toast = useToast();
  const { data, setData, loading, error, reload } = useLoad(listDrivers);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  async function change(driver: AdminDriver, changes: Parameters<typeof updateDriver>[1]) {
    try {
      const updated = await updateDriver(driver.id, changes);
      if (data) setData({ ...data, drivers: data.drivers.map((d) => (d.id === driver.id ? updated : d)) });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not change the driver.', 'bad');
    }
  }

  async function answer(offer: DriverOffer, accept: boolean) {
    setBusy(offer.id);
    try {
      await answerOffer(offer.id, accept);
      toast(accept ? `${offer.driverName} accepted ${offer.reference ?? 'the delivery'}.` : `${offer.driverName} rejected it. It goes to the next driver.`);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not answer the offer.', 'bad');
      reload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Drivers"
        description="Test drivers. A paid delivery is offered to one free driver with a big enough vehicle. If they reject it, the next driver gets it. If nobody accepts, the delivery is cancelled and the business is refunded."
        action={
          <a className="db-btn db-btn--primary" href="/driver" target="_blank" rel="noreferrer">
            Open the driver app ↗
          </a>
        }
      />

      {loading && !data && <Skeleton rows={5} />}
      {error && <ErrorBox message={error} onRetry={reload} />}

      {data && (
        <>
          <section className="db-card">
            <div className="db-card-head">
              <h2>Waiting for an answer</h2>
            </div>
            {data.pendingOffers.length === 0 ? (
              <p className="db-muted">No offers right now. When a business books and pays, the offer appears here.</p>
            ) : (
              <div className="db-table-wrap">
                <table className="db-table">
                  <thead>
                    <tr>
                      <th>Driver</th>
                      <th>Delivery</th>
                      <th>Answer in</th>
                      <th>
                        <span className="db-sr">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pendingOffers.map((o) => (
                      <tr key={o.id}>
                        <td data-label="Driver">
                          <strong>{o.driverName}</strong>
                        </td>
                        <td data-label="Delivery">
                          <span className="db-badges">
                            <strong>{o.reference ?? 'No reference'}</strong>
                            {o.testMode && <Chip tone="test">Test</Chip>}
                          </span>
                          <small className="db-sub">
                            {o.business} · {o.pickup} → {o.dropoff} · {o.vehicleType} · {money(o.total ?? 0)}
                          </small>
                        </td>
                        <td data-label="Answer in">{secondsLeft(o.expiresAt)} s</td>
                        <td className="db-row-actions">
                          <button type="button" className="db-btn db-btn--primary db-btn--sm" disabled={busy === o.id} onClick={() => answer(o, true)}>
                            Accept
                          </button>
                          <button type="button" className="db-btn db-btn--danger-ghost db-btn--sm" disabled={busy === o.id} onClick={() => answer(o, false)}>
                            Reject
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="db-card db-table-wrap">
            <table className="db-table">
              <thead>
                <tr>
                  <th>Driver</th>
                  <th>Status</th>
                  <th>Current delivery</th>
                  <th>Deliveries</th>
                  <th>Online</th>
                  <th>Answers offers</th>
                </tr>
              </thead>
              <tbody>
                {data.drivers.map((d) => (
                  <tr key={d.id}>
                    <td data-label="Driver">
                      <strong>{d.name}</strong>
                      <small className="db-sub">
                        {d.vehicleModel} ({d.vehicleType}) · {d.plate} · ★ {d.rating}
                      </small>
                    </td>
                    <td data-label="Status">
                      <Chip tone={STATE[d.state].tone}>{STATE[d.state].label}</Chip>
                    </td>
                    <td data-label="Current delivery">
                      {d.job ? (
                        <>
                          {d.job.reference ?? 'No reference'} · {d.job.status.replace('_', ' ')}
                          <small className="db-sub">
                            {d.job.business} · {d.job.stops > 1 ? `${d.job.stops} stops` : d.job.dropoff}
                          </small>
                        </>
                      ) : (
                        <span className="db-muted">—</span>
                      )}
                    </td>
                    <td data-label="Deliveries" className="db-num">
                      {d.totalDeliveries}
                    </td>
                    <td data-label="Online">
                      <Toggle checked={d.online} onChange={(online) => change(d, { online })} label={d.online ? 'Online' : 'Offline'} />
                    </td>
                    <td data-label="Answers offers">
                      <Toggle checked={d.autoAnswer} onChange={(autoAnswer) => change(d, { autoAnswer })} label={d.autoAnswer ? 'By itself' : 'You decide'} />
                      {d.autoAnswer && (
                        <label className="adm-chance">
                          <span className="db-sr">Chance of accepting</span>
                          <select value={d.acceptChance} onChange={(e) => change(d, { acceptChance: Number(e.target.value) })}>
                            {CHANCES.map((c) => (
                              <option key={c} value={c}>
                                Accepts {c}% of offers
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="db-card">
            <div className="db-card-head">
              <h2>Latest answers</h2>
            </div>
            {data.recentOffers.length === 0 ? (
              <EmptyState image="truck" title="No offers yet" />
            ) : (
              <div className="db-table-wrap">
                <table className="db-table db-table--compact">
                  <thead>
                    <tr>
                      <th>Offered</th>
                      <th>Driver</th>
                      <th>Delivery</th>
                      <th>Answer</th>
                      <th>Answered by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentOffers.map((o) => (
                      <tr key={o.id}>
                        <td data-label="Offered">
                          {clock(o.createdAt)}
                          <small className="db-sub">{timeAgo(o.createdAt)}</small>
                        </td>
                        <td data-label="Driver">{o.driverName}</td>
                        <td data-label="Delivery">
                          {o.reference ?? '—'}
                          <small className="db-sub">{o.business}</small>
                        </td>
                        <td data-label="Answer">
                          <Chip tone={OFFER[o.status].tone}>{OFFER[o.status].label}</Chip>
                        </td>
                        <td data-label="Answered by">{answeredBy(o)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
