import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chip, EmptyState, ErrorBox, Modal, PageHeader, Skeleton, money, timeAgo, useLoad, useToast } from '../dashboard/ui';
import { AdminBusiness, listBusinesses, setSuspended } from './adminApi';

const STATUS: Record<AdminBusiness['status'], { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }> = {
  approved: { label: 'Approved', tone: 'good' },
  pending: { label: 'Pending', tone: 'warn' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  suspended: { label: 'Suspended', tone: 'bad' },
};

// Every business, with an on/off switch for its API access.
export default function BusinessesPage() {
  const toast = useToast();
  const { data, setData, loading, error, reload } = useLoad(listBusinesses);
  const [query, setQuery] = useState('');
  const [confirming, setConfirming] = useState<AdminBusiness | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter((b) => !q || `${b.business} ${b.name} ${b.email}`.toLowerCase().includes(q));
  }, [data, query]);

  async function change(b: AdminBusiness, suspend: boolean) {
    setBusy(true);
    try {
      const updated = await setSuspended(b.id, suspend);
      setData((data ?? []).map((row) => (row.id === b.id ? updated : row)));
      toast(suspend ? `Suspended ${b.business}. Its API keys now get 412.` : `${b.business} can use the API again.`);
      setConfirming(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not change it.', 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Businesses" description="Everyone who registered for the Aerrand API. Click a business for its wallet, deliveries and keys. Suspending a business blocks all its API keys right away." />

      <div className="db-toolbar">
        <span className="db-muted">{data ? `${data.length} businesses` : ''}</span>
        <label className="db-search">
          <span className="db-sr">Search businesses</span>
          <input id="business-search" type="search" placeholder="Search by business, name or email" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      {loading && !data && <Skeleton rows={5} />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && rows.length === 0 && (
        <div className="db-card">
          <EmptyState image="store" title={data.length ? 'Nothing matches' : 'No businesses yet'} />
        </div>
      )}

      {rows.length > 0 && (
        <div className="db-card db-table-wrap">
          <table className="db-table">
            <thead>
              <tr>
                <th>Business</th>
                <th>Status</th>
                <th>Active keys</th>
                <th>Deliveries</th>
                <th>Wallet</th>
                <th>Last API use</th>
                <th>
                  <span className="db-sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td data-label="Business">
                    <Link to={`/admin/businesses/${b.id}`} className="adm-biz-link">
                      {b.business || '—'}
                    </Link>
                    <small className="db-sub">
                      {b.name} · {b.email}
                    </small>
                  </td>
                  <td data-label="Status">
                    <Chip tone={STATUS[b.status]?.tone ?? 'neutral'}>{STATUS[b.status]?.label ?? b.status}</Chip>
                  </td>
                  <td data-label="Active keys" className="db-num">
                    {b.activeKeys}
                  </td>
                  <td data-label="Deliveries" className="db-num">
                    {b.deliveries}
                  </td>
                  <td data-label="Wallet" className="db-num">
                    {money(b.liveBalance)}
                    <small className="db-sub">test {money(b.testBalance)}</small>
                  </td>
                  <td data-label="Last API use">{timeAgo(b.lastApiUse)}</td>
                  <td className="db-row-actions">
                    {b.status === 'approved' && (
                      <button type="button" className="db-btn db-btn--danger-ghost db-btn--sm" onClick={() => setConfirming(b)}>
                        Suspend
                      </button>
                    )}
                    {b.status === 'suspended' && (
                      <button type="button" className="db-btn db-btn--ghost db-btn--sm" disabled={busy} onClick={() => change(b, false)}>
                        Unsuspend
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {confirming && (
        <Modal
          title={`Suspend ${confirming.business}?`}
          onClose={() => setConfirming(null)}
          footer={
            <>
              <button type="button" className="db-btn db-btn--ghost" onClick={() => setConfirming(null)}>
                Cancel
              </button>
              <button type="button" className="db-btn db-btn--danger" disabled={busy} onClick={() => change(confirming, true)}>
                {busy ? 'Suspending…' : 'Suspend'}
              </button>
            </>
          }
        >
          <p className="db-muted">
            All of its API keys stop working right away and get <code>412 business_not_approved</code>. Deliveries already booked
            continue. You can unsuspend it at any time.
          </p>
        </Modal>
      )}
    </>
  );
}
