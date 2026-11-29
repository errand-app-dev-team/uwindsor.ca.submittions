import { useState } from 'react';
import { TopUp, TopUpStatus, downloadStatement, getWallet, listTopUps } from '../dashboardApi';
import StatementModal from '../StatementModal';
import TopUpModal from '../TopUpModal';
import { useDashboard } from '../DashboardLayout';
import { WalletTransaction } from '../types';
import { Chip, EmptyState, ErrorBox, PageHeader, Skeleton, clock, money, timeAgo, useLoad } from '../ui';

const TYPE: Record<WalletTransaction['type'], { label: string; tone: 'good' | 'brand' | 'warn' | 'neutral' }> = {
  topup: { label: 'Top-up', tone: 'good' },
  charge: { label: 'Delivery charge', tone: 'brand' },
  refund: { label: 'Refund', tone: 'good' },
  adjustment: { label: 'Adjusted by Aerrand', tone: 'warn' },
};
// Any type this page doesn't know yet still shows, instead of breaking the page.
const typeOf = (type: string) => TYPE[type as WalletTransaction['type']] ?? { label: type, tone: 'neutral' as const };

// The prepaid wallet. Bookings made with an API key are paid from here the moment they're made,
// and cancelled deliveries are refunded here. Top-ups are paid by card through Stripe (TopUpModal).
export default function WalletPage() {
  const { showTest } = useDashboard();
  const { data: wallet, loading, error, reload } = useLoad(() => getWallet(showTest), [showTest]);
  const topUps = useLoad(listTopUps);
  const [topUp, setTopUp] = useState(false);
  const [statement, setStatement] = useState(false);

  // Warn only about wallets the business actually uses (one with transactions), not an untouched live wallet.
  const used = new Set(wallet?.transactions.map((t) => (t.testMode ? 'test' : 'live')));
  const low = wallet
    ? (['live', 'test'] as const).filter((env) => used.has(env) && (env === 'live' || showTest) && wallet[env].balance < wallet.lowBalance)
    : [];

  return (
    <>
      <PageHeader
        title="Wallet"
        description="Deliveries booked with your API keys are paid from this balance the moment you book. Cancelled deliveries are refunded here. Test keys use the test balance."
        action={
          <>
            <button type="button" className="db-btn db-btn--ghost" onClick={() => setStatement(true)}>
              Statement
            </button>
            <button
              type="button"
              className="db-btn db-btn--primary"
              onClick={() => setTopUp(true)}
            >
              Top up
            </button>
          </>
        }
      />

      {loading && !wallet && <Skeleton rows={3} />}
      {error && <ErrorBox message={error} onRetry={reload} />}

      {wallet && (
        <>
          <div className="db-wallets">
            <section className="db-wallet">
              <div>
                <span>Live balance</span>
                <strong>{money(wallet.live.balance)}</strong>
                <small>{wallet.currency} · used by aer_live_ keys</small>
              </div>
              <img src={`${import.meta.env.BASE_URL}media/3d/money.webp`} alt="" width={88} height={88} />
            </section>
            {showTest && (
              <section className="db-wallet db-wallet--test">
                <div>
                  <span>Test balance</span>
                  <strong>{money(wallet.test.balance)}</strong>
                  <small>{wallet.currency} · used by aer_test_ keys</small>
                </div>
              </section>
            )}
          </div>

          {low.length > 0 && (
            <p className="db-callout db-callout--warn">
              Your {low.join(' and ')} balance is below {money(wallet.lowBalance)}. When the balance doesn’t cover a delivery, booking it
              fails with <code>402 insufficient_funds</code>. Top up to keep deliveries going.
            </p>
          )}

          <section className="db-card">
            <div className="db-card-head">
              <h2>Transactions</h2>
            </div>
            {wallet.transactions.length === 0 ? (
              <EmptyState image="receipt" title="No transactions yet">
                Top up, then book a delivery with an API key. The charge shows up here.
              </EmptyState>
            ) : (
              <div className="db-table-wrap">
                <table className="db-table db-table--compact">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Details</th>
                      <th className="db-num">Amount</th>
                      <th className="db-num">Balance after</th>
                    </tr>
                  </thead>
                  <tbody>
                    {wallet.transactions.map((t) => (
                      <tr key={t.id}>
                        <td data-label="Date">{clock(t.at)}</td>
                        <td data-label="Type">
                          <span className="db-badges">
                            <Chip tone={typeOf(t.type).tone}>{typeOf(t.type).label}</Chip>
                            {t.testMode && <Chip tone="test">Test</Chip>}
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
                        <td data-label="Balance after" className="db-num">
                          {money(t.balanceAfter)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <TopUpHistory items={(topUps.data ?? []).filter((t) => showTest || t.environment === 'live')} />
        </>
      )}

      {statement && (
        <StatementModal
          defaultEnvironment={showTest ? 'test' : 'live'}
          onDownload={(env, option) => downloadStatement(env, option.period, option.start)}
          onClose={() => setStatement(false)}
        />
      )}

      {topUp && wallet && (
        <TopUpModal
          defaultEnvironment={showTest ? 'test' : 'live'}
          min={wallet.minTopUp}
          max={wallet.maxTopUp}
          onClose={() => setTopUp(false)}
          onChanged={() => {
            reload();
            topUps.reload();
          }}
        />
      )}
    </>
  );
}

const TOP_UP_STATUS: Record<TopUpStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' | 'brand' }> = {
  paid: { label: 'Paid', tone: 'good' },
  pending: { label: 'Waiting for card', tone: 'brand' },
  processing: { label: 'Processing', tone: 'brand' },
  expired: { label: 'Expired', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

const SOURCE: Record<string, string> = { server: 'Aerrand', stripe: 'Stripe', browser: 'Your browser' };

/** Every card top-up with its step-by-step log (created, card sent, declined, paid, expired...). */
function TopUpHistory({ items }: { items: TopUp[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <section className="db-card">
      <div className="db-card-head">
        <h2>Top-ups</h2>
        <span className="db-muted">Each payment has 5 minutes to be paid, then it expires.</span>
      </div>
      <ul className="tu-history">
        {items.map((t) => {
          const status = TOP_UP_STATUS[t.status] ?? { label: t.status, tone: 'neutral' as const };
          const isOpen = open === t.id;
          return (
            <li key={t.id} className={isOpen ? 'is-open' : ''}>
              <button type="button" className="tu-history-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.id)}>
                <span className={`tu-dot tu-dot--${t.status}`} aria-hidden="true" />
                <span className="tu-history-main">
                  <strong>{money(t.amount)}</strong>
                  <small>
                    {t.card ?? (t.provider === 'test' ? 'Test payment page' : 'Card')} · {t.environment === 'live' ? 'Live' : 'Test'} wallet · {timeAgo(t.createdAt)}
                  </small>
                </span>
                <Chip tone={status.tone}>{status.label}</Chip>
                <span className="tu-history-chev" aria-hidden="true">
                  ›
                </span>
              </button>
              {isOpen && (
                <ol className="tu-log">
                  {(t.events ?? []).map((e, i) => (
                    <li key={i} className={`tu-log-${e.kind}`}>
                      <span className="tu-log-time">{clock(e.at)}</span>
                      <span className="tu-log-text">
                        {e.text}
                        <small>{SOURCE[e.source] ?? e.source}</small>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
