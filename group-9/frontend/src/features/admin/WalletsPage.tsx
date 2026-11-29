import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Chip, EmptyState, ErrorBox, PageHeader, Skeleton, money, timeAgo, useLoad } from '../dashboard/ui';
import { WalletFilter, WalletSort, getWalletOverview, listWalletBusinesses } from './adminApi';
import { BusinessAvatar, Pager, StatusChip, transactionType, useDebounced } from './adminShared';

const FILTERS: { id: WalletFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Using a wallet' },
  { id: 'low', label: 'Low balance' },
  { id: 'unused', label: 'Never used' },
];

const SORTS: { id: WalletSort; label: string }[] = [
  { id: 'activity', label: 'Latest activity' },
  { id: 'live', label: 'Live balance' },
  { id: 'test', label: 'Test balance' },
  { id: 'name', label: 'Name (A–Z)' },
];

const PAGE_SIZE = 15;

// Every business's wallet. Searched, filtered, sorted and split into pages on the server, so it stays
// fast with thousands of businesses. Click a business for everything about it.
export default function WalletsPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [filter, setFilter] = useState<WalletFilter>('all');
  const [sort, setSort] = useState<WalletSort>('activity');
  const [page, setPage] = useState(1);
  const overview = useLoad(getWalletOverview);
  const list = useLoad(() => listWalletBusinesses({ q, filter, sort, page, pageSize: PAGE_SIZE }), [q, filter, sort, page]);

  useEffect(() => setPage(1), [q, filter, sort]); // a new search starts on page 1

  const t = overview.data?.totals;
  const open = (id: string) => navigate(`/admin/businesses/${id}?tab=wallet&from=wallets`);

  return (
    <>
      <PageHeader title="Wallets" description="Every business’s prepaid balance (test money for now). Click a business to see its transactions, adjust its balance, refund a delivery or download a statement." />

      <section className="db-stats" aria-label="All wallets">
        {[
          { label: 'Wallets in use', value: overview.data ? overview.data.walletsInUse.toLocaleString() : '—', note: 'Businesses that topped up or paid' },
          { label: 'Top-ups', value: t ? money(t.topup) : '—', note: overview.data ? `${money(overview.data.liveTotals.topup)} live` : '' },
          { label: 'Delivery charges', value: t ? money(t.charge) : '—', note: overview.data ? `${money(overview.data.liveTotals.charge)} live` : '' },
          { label: 'Refunds', value: t ? money(t.refund) : '—', note: t ? `${money(t.adjustment)} adjusted by Aerrand` : '' },
        ].map((tile) => (
          <div className="db-stat" key={tile.label}>
            <span>{tile.label}</span>
            <strong>{tile.value}</strong>
            <small>{tile.note}</small>
          </div>
        ))}
      </section>

      <div className="adm-wallet-layout">
        <section className="db-card adm-wallet-list">
          <div className="adm-list-tools">
            <label className="adm-search">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
              <span className="db-sr">Search businesses</span>
              <input id="wallet-search" type="search" placeholder="Search by business, owner or email" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <label className="adm-sort">
              <span>Sort</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as WalletSort)}>
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="db-tabs adm-filter-tabs" role="tablist" aria-label="Show">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>

          {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
          {!list.data && list.loading && <Skeleton rows={6} />}
          {list.data && list.data.rows.length === 0 && (
            <EmptyState image="money" title={q ? 'No business matches' : 'Nothing here'}>
              {q ? 'Try another name or email.' : 'No business fits this filter yet.'}
            </EmptyState>
          )}
          {list.data && list.data.rows.length > 0 && (
            <ul className={`adm-biz-list${list.loading ? ' is-loading' : ''}`}>
              {list.data.rows.map((b, i) => (
                <li key={b.businessId} style={{ animationDelay: `${i * 25}ms` }}>
                  <button type="button" className="adm-biz-row" onClick={() => open(b.businessId)}>
                    <BusinessAvatar name={b.business} />
                    <span className="adm-biz-main">
                      <strong>
                        {b.business} {b.status !== 'approved' && <StatusChip status={b.status} />}
                      </strong>
                      <span>
                        {b.owner} · {b.email}
                      </span>
                    </span>
                    <span className="adm-biz-money">
                      <strong>{money(b.live)}</strong>
                      <span>live</span>
                    </span>
                    <span className="adm-biz-money adm-biz-money--test">
                      <strong>{money(b.test)}</strong>
                      <span>test</span>
                    </span>
                    <span className="adm-biz-meta">
                      {b.low && <Chip tone="warn">Low</Chip>}
                      <span>{b.lastActivity ? timeAgo(b.lastActivity) : 'Never used'}</span>
                    </span>
                    <span className="adm-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {list.data && <Pager {...list.data} onPage={setPage} noun="businesses" />}
        </section>

        <aside className="db-card adm-recent">
          <div className="db-card-head">
            <h2>Latest activity</h2>
          </div>
          {overview.loading && !overview.data && <Skeleton rows={4} />}
          {overview.data && overview.data.recent.length === 0 && <p className="db-muted">No wallet activity yet.</p>}
          <ol className="adm-feed">
            {overview.data?.recent.map((r) => (
              <li key={r.id}>
                <span className={`adm-feed-dot adm-feed-dot--${r.type}`} aria-hidden="true" />
                <div>
                  <Link to={`/admin/businesses/${r.businessId}?tab=wallet&from=wallets`}>{r.business}</Link>
                  <span className="db-muted">
                    {transactionType(r.type).label}
                    {r.reference ? ` · ${r.reference}` : ''}
                    {r.environment === 'test' ? ' · test' : ''} · {timeAgo(r.at)}
                  </span>
                </div>
                <strong className={r.amount > 0 ? 'db-pos' : ''}>
                  {r.amount > 0 ? '+' : ''}
                  {money(r.amount)}
                </strong>
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </>
  );
}
