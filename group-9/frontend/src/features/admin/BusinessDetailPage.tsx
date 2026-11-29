import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import StatementModal from '../dashboard/StatementModal';
import { STATUS_LABEL, STATUS_TONE } from '../dashboard/pages/AerrandsPage';
import { AerrandStatus } from '../dashboard/types';
import { Chip, EmptyState, ErrorBox, Skeleton, clock, money, shortDate, timeAgo, useLoad, useToast } from '../dashboard/ui';
import { AdminWalletTransaction, BusinessDetail, downloadBusinessStatement, getBusinessDetail, listBusinessDeliveries, listWalletTransactions } from './adminApi';
import { AdjustModal, BusinessAvatar, Pager, RefundModal, StatusChip, TRANSACTION_TYPE, transactionType } from './adminShared';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'wallet', label: 'Wallet' },
  { id: 'deliveries', label: 'Deliveries' },
  { id: 'keys', label: 'API keys' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const PAGE_SIZE = 12;
const PAYMENT: Record<string, string> = { wallet: 'Wallet', invoice: 'Invoice', checkout_link: 'Payment link' };

// Everything about one business on one page: profile, wallet, deliveries, API keys and usage.
export default function BusinessDetailPage() {
  const { businessId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'overview') as Tab;
  const from = params.get('from') === 'wallets' ? { to: '/admin/wallets', label: 'Wallets' } : { to: '/admin/businesses', label: 'Businesses' };
  const toast = useToast();
  const { data: b, error, reload } = useLoad(() => getBusinessDetail(businessId), [businessId]);
  const [adjusting, setAdjusting] = useState(false);
  const [statement, setStatement] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0); // bumps the transaction list after a change

  function setTab(next: Tab) {
    const p = new URLSearchParams(params);
    p.set('tab', next);
    setParams(p, { replace: true });
  }

  function changed(text: string) {
    toast(text);
    reload();
    setRefreshKey((k) => k + 1);
  }

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!b) return <Skeleton rows={6} />;

  return (
    <>
      <Link to={from.to} className="adm-back">
        ‹ {from.label}
      </Link>

      <header className="db-card adm-biz-head">
        <BusinessAvatar name={b.business} size={58} />
        <div className="adm-biz-title">
          <h1>
            {b.business} <StatusChip status={b.status} />
          </h1>
          <p className="db-muted">
            {b.name} · <a href={`mailto:${b.email}`}>{b.email}</a> · joined {shortDate(b.joinedAt)}
          </p>
        </div>
        <div className="adm-biz-actions">
          <button type="button" className="db-btn db-btn--ghost" onClick={() => setStatement(true)}>
            Statement
          </button>
          <button type="button" className="db-btn db-btn--primary" onClick={() => setAdjusting(true)}>
            Adjust wallet
          </button>
        </div>
      </header>

      <div className="db-tabs adm-detail-tabs" role="tablist" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div key={tab} className="adm-tab-panel">
        {tab === 'overview' && <OverviewTab b={b} onTab={setTab} />}
        {tab === 'wallet' && <WalletTab b={b} refreshKey={refreshKey} onChanged={changed} />}
        {tab === 'deliveries' && <DeliveriesTab b={b} />}
        {tab === 'keys' && <KeysTab b={b} />}
      </div>

      {adjusting && (
        <AdjustModal
          owner={{ businessId: b.id, business: b.business, live: b.wallet.live, test: b.wallet.test }}
          onClose={() => setAdjusting(false)}
          onDone={(text) => {
            setAdjusting(false);
            changed(text);
          }}
        />
      )}
      {statement && (
        <StatementModal
          title={`Statement for ${b.business}`}
          defaultEnvironment="live"
          onDownload={(env, option) => downloadBusinessStatement(b.id, env, option.period, option.start)}
          onClose={() => setStatement(false)}
        />
      )}
    </>
  );
}

/* ---------------- Overview ---------------- */

function OverviewTab({ b, onTab }: { b: BusinessDetail; onTab: (tab: Tab) => void }) {
  // Only warn about a wallet the business actually uses.
  const usesLive = Object.values(b.wallet.liveTotals).some((v) => v !== 0);
  return (
    <>
      <section className="db-stats">
        <button type="button" className="db-stat adm-stat-link" onClick={() => onTab('wallet')}>
          <span>Live balance</span>
          <strong>{money(b.wallet.live)}</strong>
          <small>{usesLive && b.wallet.live < b.wallet.lowBalance ? 'Low: bookings may be refused' : usesLive ? `${money(-b.wallet.liveTotals.charge)} spent` : 'Not used yet'}</small>
        </button>
        <button type="button" className="db-stat adm-stat-link" onClick={() => onTab('wallet')}>
          <span>Test balance</span>
          <strong>{money(b.wallet.test)}</strong>
          <small>{b.wallet.lastActivity ? `Last change ${timeAgo(b.wallet.lastActivity)}` : 'Never used'}</small>
        </button>
        <button type="button" className="db-stat adm-stat-link" onClick={() => onTab('deliveries')}>
          <span>Deliveries</span>
          <strong>{b.deliveries.total.toLocaleString()}</strong>
          <small>
            {b.deliveries.inProgress} in progress · {b.deliveries.live} live
          </small>
        </button>
        <button type="button" className="db-stat adm-stat-link" onClick={() => onTab('keys')}>
          <span>API calls, 7 days</span>
          <strong>{b.api.requests7d.toLocaleString()}</strong>
          <small>{b.api.errors7d ? `${b.api.errors7d} failed` : b.api.lastCall ? `Last ${timeAgo(b.api.lastCall)}` : 'No calls yet'}</small>
        </button>
      </section>

      <div className="adm-two-col">
        <section className="db-card">
          <div className="db-card-head">
            <h2>Business</h2>
          </div>
          <dl className="adm-facts">
            <div>
              <dt>Owner</dt>
              <dd>{b.name}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{b.email}</dd>
            </div>
            <div>
              <dt>Verification</dt>
              <dd>{b.verification ? <Chip tone={b.verification.status === 'approved' ? 'good' : 'warn'}>{b.verification.status.replace('_', ' ')}</Chip> : 'Not submitted'}</dd>
            </div>
            <div>
              <dt>Website</dt>
              <dd>{b.verification?.website ? <a href={b.verification.website} target="_blank" rel="noreferrer">{b.verification.website}</a> : '—'}</dd>
            </div>
            <div>
              <dt>Type · city</dt>
              <dd>{[b.verification?.businessType, b.verification?.city].filter(Boolean).join(' · ') || '—'}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>{b.verification?.phone ?? '—'}</dd>
            </div>
          </dl>
        </section>

        <section className="db-card">
          <div className="db-card-head">
            <h2>Money, all time</h2>
          </div>
          <div className="adm-money-split">
            {(['live', 'test'] as const).map((env) => {
              const t = env === 'live' ? b.wallet.liveTotals : b.wallet.testTotals;
              return (
                <div key={env}>
                  <span className="adm-money-env">{env === 'live' ? 'Live' : 'Test'}</span>
                  <dl>
                    <div>
                      <dt>Topped up</dt>
                      <dd className="db-pos">+{money(t.topup)}</dd>
                    </div>
                    <div>
                      <dt>Spent on deliveries</dt>
                      <dd>{money(t.charge)}</dd>
                    </div>
                    <div>
                      <dt>Refunded</dt>
                      <dd className="db-pos">+{money(t.refund)}</dd>
                    </div>
                    <div>
                      <dt>Adjusted by Aerrand</dt>
                      <dd>{money(t.adjustment)}</dd>
                    </div>
                  </dl>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </>
  );
}

/* ---------------- Wallet ---------------- */

function WalletTab({ b, refreshKey, onChanged }: { b: BusinessDetail; refreshKey: number; onChanged: (text: string) => void }) {
  const [kind, setKind] = useState('');
  const [environment, setEnvironment] = useState('');
  const [page, setPage] = useState(1);
  const [refunding, setRefunding] = useState<AdminWalletTransaction | null>(null);
  const { data, loading, error, reload } = useLoad(
    () => listWalletTransactions({ business: b.id, kind, environment, page, pageSize: PAGE_SIZE }),
    [b.id, kind, environment, page, refreshKey],
  );
  useEffect(() => setPage(1), [kind, environment]);

  return (
    <>
      <div className="db-wallets">
        <section className="db-wallet">
          <div>
            <span>Live balance</span>
            <strong>{money(b.wallet.live)}</strong>
            <small>CAD · used by aer_live_ keys</small>
          </div>
        </section>
        <section className="db-wallet db-wallet--test">
          <div>
            <span>Test balance</span>
            <strong>{money(b.wallet.test)}</strong>
            <small>CAD · used by aer_test_ keys</small>
          </div>
        </section>
      </div>

      <section className="db-card">
        <div className="db-card-head adm-wallet-head">
          <h2>Transactions</h2>
          <div className="adm-filters">
            <div className="db-tabs" role="tablist" aria-label="Type">
              {[{ id: '', label: 'All' }, ...Object.entries(TRANSACTION_TYPE).map(([id, t]) => ({ id, label: `${t.label}s` }))].map((k) => (
                <button key={k.id} type="button" role="tab" aria-selected={kind === k.id} onClick={() => setKind(k.id)}>
                  {k.label}
                </button>
              ))}
            </div>
            <div className="db-tabs" role="tablist" aria-label="Wallet">
              {['', 'live', 'test'].map((e) => (
                <button key={e || 'both'} type="button" role="tab" aria-selected={environment === e} onClick={() => setEnvironment(e)}>
                  {e === '' ? 'Both' : e === 'live' ? 'Live' : 'Test'}
                </button>
              ))}
            </div>
          </div>
        </div>
        {error && <ErrorBox message={error} onRetry={reload} />}
        {!data && loading && <Skeleton rows={4} />}
        {data && data.rows.length === 0 && <p className="db-muted">No transactions match these filters.</p>}
        {data && data.rows.length > 0 && (
          <div className={`db-table-wrap${loading ? ' is-loading' : ''}`}>
            <table className="db-table db-table--compact">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Type</th>
                  <th>Details</th>
                  <th className="db-num">Amount</th>
                  <th className="db-num">Balance</th>
                  <th>
                    <span className="db-sr">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((t) => (
                  <tr key={t.id}>
                    <td data-label="When">{clock(t.at)}</td>
                    <td data-label="Type">
                      <span className="db-badges">
                        <Chip tone={transactionType(t.type).tone}>{transactionType(t.type).label}</Chip>
                        {t.environment === 'test' && <Chip tone="test">Test</Chip>}
                      </span>
                    </td>
                    <td data-label="Details">
                      {t.reference ?? <span className="db-muted">—</span>}
                      <small className="db-sub">{t.description}</small>
                    </td>
                    <td data-label="Amount" className={`db-num ${t.amount > 0 ? 'db-pos' : ''}`}>
                      {t.amount > 0 ? '+' : ''}
                      {money(t.amount)}
                    </td>
                    <td data-label="Balance" className="db-num">
                      {money(t.balanceAfter)}
                    </td>
                    <td className="db-row-actions">
                      {t.refundable && (
                        <button type="button" className="db-btn db-btn--ghost db-btn--sm" onClick={() => setRefunding(t)}>
                          Refund
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager {...data} onPage={setPage} noun="transactions" />}
      </section>

      {refunding && (
        <RefundModal
          transaction={refunding}
          onClose={() => setRefunding(null)}
          onDone={(text) => {
            setRefunding(null);
            onChanged(text);
          }}
        />
      )}
    </>
  );
}

/* ---------------- Deliveries ---------------- */

function DeliveriesTab({ b }: { b: BusinessDetail }) {
  const [environment, setEnvironment] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useLoad(() => listBusinessDeliveries(b.id, { environment, page, pageSize: PAGE_SIZE }), [b.id, environment, page]);
  useEffect(() => setPage(1), [environment]);

  return (
    <section className="db-card">
      <div className="db-card-head adm-wallet-head">
        <h2>Deliveries</h2>
        <div className="db-tabs" role="tablist" aria-label="Mode">
          {['', 'live', 'test'].map((e) => (
            <button key={e || 'all'} type="button" role="tab" aria-selected={environment === e} onClick={() => setEnvironment(e)}>
              {e === '' ? 'All' : e === 'live' ? 'Live' : 'Test'}
            </button>
          ))}
        </div>
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {!data && loading && <Skeleton rows={4} />}
      {data && data.rows.length === 0 && (
        <EmptyState image="package" title="No deliveries">
          Deliveries booked with this business’s API keys show up here.
        </EmptyState>
      )}
      {data && data.rows.length > 0 && (
        <div className={`db-table-wrap${loading ? ' is-loading' : ''}`}>
          <table className="db-table db-table--compact">
            <thead>
              <tr>
                <th>Booked</th>
                <th>Reference</th>
                <th>Drop-off</th>
                <th>Status</th>
                <th>Payment</th>
                <th className="db-num">Total</th>
                <th>
                  <span className="db-sr">Tracking</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((d) => (
                <tr key={d.id}>
                  <td data-label="Booked">{clock(d.createdAt)}</td>
                  <td data-label="Reference">
                    <span className="db-badges">
                      {d.reference ?? <code>{d.id.slice(0, 8)}</code>}
                      {d.testMode && <Chip tone="test">Test</Chip>}
                    </span>
                    {d.driver && <small className="db-sub">Driver {d.driver}</small>}
                  </td>
                  <td data-label="Drop-off">
                    {d.dropoff}
                    {d.stops > 1 && <small className="db-sub">Part of a {d.stops}-stop route</small>}
                  </td>
                  <td data-label="Status">
                    <Chip tone={STATUS_TONE[d.status as AerrandStatus] ?? 'neutral'}>{STATUS_LABEL[d.status as AerrandStatus] ?? d.status}</Chip>
                  </td>
                  <td data-label="Payment">
                    {PAYMENT[d.paymentMethod] ?? d.paymentMethod}
                    <small className="db-sub">{d.refunded ? 'Refunded' : d.paid ? 'Paid' : 'Not paid'}</small>
                  </td>
                  <td data-label="Total" className="db-num">
                    {money(d.total)}
                    {d.payout > 0 && <small className="db-sub">Driver {money(d.payout)}</small>}
                  </td>
                  <td className="db-row-actions">
                    <a className="db-btn db-btn--ghost db-btn--sm" href={`/track/${d.id}`} target="_blank" rel="noreferrer">
                      Track ↗
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager {...data} onPage={setPage} noun="deliveries" />}
    </section>
  );
}

/* ---------------- API keys ---------------- */

function KeysTab({ b }: { b: BusinessDetail }) {
  return (
    <section className="db-card">
      <div className="db-card-head">
        <h2>API keys</h2>
        <span className="db-muted">
          {b.api.requests7d.toLocaleString()} calls in 7 days · {b.api.errors7d} failed
        </span>
      </div>
      {b.keys.length === 0 ? (
        <EmptyState image="key" title="No API keys yet" />
      ) : (
        <div className="db-table-wrap">
          <table className="db-table db-table--compact">
            <thead>
              <tr>
                <th>Key</th>
                <th>Name</th>
                <th>Mode</th>
                <th>Status</th>
                <th>Last used</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {b.keys.map((k) => (
                <tr key={k.prefix + k.createdAt}>
                  <td data-label="Key">
                    <code>{k.prefix}…</code>
                  </td>
                  <td data-label="Name">{k.name}</td>
                  <td data-label="Mode">
                    <Chip tone={k.environment === 'live' ? 'good' : 'test'}>{k.environment === 'live' ? 'Live' : 'Test'}</Chip>
                  </td>
                  <td data-label="Status">
                    <Chip tone={k.status === 'active' ? 'good' : 'neutral'}>{k.status}</Chip>
                  </td>
                  <td data-label="Last used">{k.lastUsedAt ? timeAgo(k.lastUsedAt) : 'Never'}</td>
                  <td data-label="Created">{shortDate(k.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
