import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chip, EmptyState, ErrorBox, Modal, PageHeader, Skeleton, clock, money, timeAgo, useLoad } from '../dashboard/ui';
import { CardPayment, CardPaymentStatus, getCardPayment, listCardPayments } from './adminApi';
import { Pager } from './adminShared';

// Every wallet top-up from every business (card payments through Stripe), with each payment's full log.

const STATUS: Record<CardPaymentStatus, { label: string; tone: 'good' | 'brand' | 'neutral' }> = {
  paid: { label: 'Paid', tone: 'good' },
  pending: { label: 'Waiting for card', tone: 'brand' },
  processing: { label: 'Processing', tone: 'brand' },
  expired: { label: 'Expired', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};
const FILTERS: { id: '' | CardPaymentStatus; label: string }[] = [
  { id: '', label: 'All' },
  { id: 'paid', label: 'Paid' },
  { id: 'pending', label: 'Waiting' },
  { id: 'expired', label: 'Expired' },
  { id: 'cancelled', label: 'Cancelled' },
];
const SOURCE: Record<string, string> = { server: 'Aerrand', stripe: 'Stripe webhook', browser: 'Business’s browser' };
const PAGE_SIZE = 20;

export default function CardPaymentsPage() {
  const [status, setStatus] = useState<'' | CardPaymentStatus>('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const list = useLoad(() => listCardPayments({ status: status || undefined, page, pageSize: PAGE_SIZE }), [status, page]);
  useEffect(() => setPage(1), [status]);

  // Refresh while a payment is still open, so the admin sees it finish or expire.
  const { reload } = list;
  const live = list.data?.rows.some((r) => r.status === 'pending' || r.status === 'processing');
  useEffect(() => {
    if (!live) return;
    const timer = setTimeout(reload, 5000);
    return () => clearTimeout(timer);
  }, [live, reload, list.data]);

  const d = list.data;
  return (
    <>
      <PageHeader
        title="Card payments"
        description={`Wallet top-ups paid by credit or debit card through Stripe. Each one must be paid within ${d?.windowMinutes ?? 5} minutes, then it expires. Click a payment to see its full log.`}
      />

      {d && !d.stripe && (
        <p className="db-callout db-callout--warn">
          Stripe isn’t set up on this server (no STRIPE_SECRET_KEY / STRIPE_PUBLISHABLE_KEY), so top-ups use the test payment page.
        </p>
      )}

      <section className="db-stats" aria-label="Card payments">
        {[
          { label: 'Paid in total', value: d ? money(d.paidTotal) : '—', note: d ? `${d.counts.paid} payments` : '' },
          { label: 'Waiting for a card', value: d ? String(d.counts.pending + d.counts.processing) : '—', note: 'Open right now' },
          { label: 'Expired', value: d ? String(d.counts.expired) : '—', note: 'Not paid in time' },
          { label: 'Cancelled', value: d ? String(d.counts.cancelled) : '—', note: 'Closed by the business' },
        ].map((tile) => (
          <div className="db-stat" key={tile.label}>
            <span>{tile.label}</span>
            <strong>{tile.value}</strong>
            <small>{tile.note}</small>
          </div>
        ))}
      </section>

      <section className="db-card">
        <div className="db-tabs adm-filter-tabs" role="tablist" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.id || 'all'} type="button" role="tab" aria-selected={status === f.id} onClick={() => setStatus(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
        {!d && list.loading && <Skeleton rows={6} />}
        {d && d.rows.length === 0 && (
          <EmptyState image="money" title="No card payments yet">
            {status ? 'No payment has this status.' : 'Top-ups appear here as soon as a business starts one.'}
          </EmptyState>
        )}
        {d && d.rows.length > 0 && (
          <div className={`db-table-wrap${list.loading ? ' is-loading' : ''}`}>
            <table className="db-table db-table--click">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Business</th>
                  <th>Card</th>
                  <th>Status</th>
                  <th className="db-num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => {
                  const s = STATUS[r.status] ?? { label: r.status, tone: 'neutral' as const };
                  return (
                    <tr key={r.id} onClick={() => setOpen(r.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(r.id)}>
                      <td className="adm-nowrap">
                        {clock(r.createdAt)}
                        <span className="adm-sub">{timeAgo(r.createdAt)}</span>
                      </td>
                      <td>
                        <strong>{r.business}</strong>
                        <span className="adm-sub">{r.environment === 'live' ? 'Live wallet' : 'Test wallet'}</span>
                      </td>
                      <td>{r.card ?? <span className="db-muted">{r.provider === 'test' ? 'Test page' : '—'}</span>}</td>
                      <td>
                        <Chip tone={s.tone}>{s.label}</Chip>
                        {r.failureReason && r.status !== 'paid' && <span className="adm-sub">{r.failureReason}</span>}
                      </td>
                      <td className="db-num">
                        <strong>{money(r.amount)}</strong>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {d && <Pager {...d} onPage={setPage} noun="payments" />}
      </section>

      {open && <PaymentLog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PaymentLog({ id, onClose }: { id: string; onClose: () => void }) {
  const payment = useLoad(() => getCardPayment(id), [id]);
  const p: CardPayment | null = payment.data;
  return (
    <Modal title={p ? `${money(p.amount)} top-up` : 'Card payment'} onClose={onClose} wide>
      {payment.error && <ErrorBox message={payment.error} onRetry={payment.reload} />}
      {!p && payment.loading && <Skeleton rows={6} />}
      {p && (
        <div className="adm-pay-log">
          <dl className="db-dl">
            <div>
              <dt>Business</dt>
              <dd>
                <Link to={`/admin/businesses/${p.businessId}?tab=wallet`}>{p.business}</Link>
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <Chip tone={(STATUS[p.status] ?? STATUS.cancelled).tone}>{(STATUS[p.status] ?? { label: p.status }).label}</Chip>
              </dd>
            </div>
            <div>
              <dt>Card</dt>
              <dd>{p.card ?? '—'}</dd>
            </div>
            <div>
              <dt>Wallet</dt>
              <dd>{p.environment === 'live' ? 'Live' : 'Test'}</dd>
            </div>
            {p.paymentIntent && (
              <div>
                <dt>Stripe payment</dt>
                <dd>
                  <code>{p.paymentIntent}</code>{' '}
                  {p.stripeUrl && (
                    <a href={p.stripeUrl} target="_blank" rel="noreferrer">
                      Open in Stripe ↗
                    </a>
                  )}
                </dd>
              </div>
            )}
          </dl>
          <h3>Log</h3>
          <ol className="tu-log">
            {(p.events ?? []).map((e, i) => (
              <li key={i} className={`tu-log-${e.kind}`}>
                <span className="tu-log-time">{clock(e.at)}</span>
                <span className="tu-log-text">
                  {e.text}
                  <small>{SOURCE[e.source] ?? e.source}</small>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Modal>
  );
}
