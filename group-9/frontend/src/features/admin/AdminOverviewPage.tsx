import { Link } from 'react-router-dom';
import { ErrorBox, PageHeader, Skeleton, useLoad } from '../dashboard/ui';
import { getAdminOverview } from './adminApi';

// Today's numbers across all businesses, with links to where something needs attention.
export default function AdminOverviewPage() {
  const { data, loading, error, reload } = useLoad(getAdminOverview);

  return (
    <>
      <PageHeader
        title="Overview"
        description="Today, in Windsor time."
        action={
          <button type="button" className="db-btn db-btn--ghost" onClick={reload} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />
      {loading && !data && <Skeleton rows={2} />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && (
        <div className="db-stats adm-stats-row">
          <Stat label="Pending approvals" value={data.pendingApprovals} note="Businesses waiting for verification" to="/admin/verification" alert={data.pendingApprovals > 0} />
          <Stat label="Deliveries today" value={data.deliveriesToday} note={`${data.liveDeliveriesToday} live, ${data.deliveriesToday - data.liveDeliveriesToday} test`} />
          <Stat label="API calls today" value={data.apiCallsToday} note={`${data.apiErrorsToday} returned an error`} />
          <Stat
            label="Failed webhooks today"
            value={data.failedWebhooksToday}
            note={data.webhooksGivenUp ? `${data.webhooksGivenUp} out of retries` : 'Retried automatically'}
            alert={data.webhooksGivenUp > 0}
          />
          <Stat label="Suspended businesses" value={data.suspendedBusinesses} note="API access switched off" to="/admin/businesses" />
        </div>
      )}
    </>
  );
}

function Stat({ label, value, note, to, alert }: { label: string; value: number; note: string; to?: string; alert?: boolean }) {
  return (
    <div className={`db-card db-stat${alert ? ' is-alert' : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{to ? <Link to={to}>{note}</Link> : note}</small>
    </div>
  );
}
