import { useMemo, useState } from 'react';
import { listKeys, listLogs } from '../dashboardApi';
import { Chip, EmptyState, ErrorBox, HttpStatus, PageHeader, Skeleton, clock, useLoad } from '../ui';
import { useDashboard } from '../DashboardLayout';
import Locked from './Locked';

const RESULTS = [
  { id: 'all', label: 'All' },
  { id: 'ok', label: 'Succeeded' },
  { id: 'err', label: 'Failed' },
] as const;

export default function LogsPage() {
  const { approved } = useDashboard();
  const [result, setResult] = useState<(typeof RESULTS)[number]['id']>('all');
  const [keyPrefix, setKeyPrefix] = useState('');
  const [day, setDay] = useState(''); // "" = the whole last 7 days
  const [query, setQuery] = useState('');
  // The server filters by errors, key and day; the search box filters what came back.
  const { data, loading, error, reload } = useLoad(
    () => listLogs('all', { errorsOnly: result === 'err', keyPrefix, day }),
    [result, keyPrefix, day],
  );
  const { data: keys } = useLoad(listKeys);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter((l) => {
      if (result === 'ok' && l.status >= 400) return false;
      if (result === 'err' && l.status < 400) return false;
      if (q && !`${l.path} ${l.id} ${l.keyPrefix}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, result, query]);

  if (!approved) return <Locked feature="API logs" />;

  return (
    <>
      <PageHeader title="API logs" description="Every request your keys made in the last 7 days. Share the request ID with support if something looks wrong." />

      <div className="db-toolbar">
        <div className="db-tabs" role="tablist" aria-label="Filter by result">
          {RESULTS.map((r) => (
            <button key={r.id} type="button" role="tab" aria-selected={result === r.id} onClick={() => setResult(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
        <label className="db-filter">
          <span className="db-sr">Key</span>
          <select id="log-key" value={keyPrefix} onChange={(e) => setKeyPrefix(e.target.value)}>
            <option value="">All keys</option>
            {(keys ?? []).map((k) => (
              <option key={k.id} value={k.prefix}>
                {k.name} ({k.prefix}…)
              </option>
            ))}
          </select>
        </label>
        <label className="db-filter">
          <span className="db-sr">Day</span>
          <input id="log-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        {(keyPrefix || day) && (
          <button
            type="button"
            className="db-btn db-btn--ghost db-btn--sm"
            onClick={() => {
              setKeyPrefix('');
              setDay('');
            }}
          >
            Clear filters
          </button>
        )}
        <label className="db-search">
          <span className="db-sr">Search logs</span>
          <input id="log-search" type="search" placeholder="Search by path, request ID or key" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      {loading && !data && <Skeleton rows={6} />}
      {error && <ErrorBox message={error} onRetry={reload} />}

      {data && rows.length === 0 && (
        <div className="db-card">
          <EmptyState image="receipt" title="No requests found">
            Requests show up here a few seconds after your server calls the API.
          </EmptyState>
        </div>
      )}

      {rows.length > 0 && (
        <div className="db-card db-table-wrap">
          <table className="db-table db-table--compact">
            <thead>
              <tr>
                <th>Time</th>
                <th>Request</th>
                <th>Result</th>
                <th>Time taken</th>
                <th>Key</th>
                <th>Request ID</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id}>
                  <td data-label="Time">{clock(l.at)}</td>
                  <td data-label="Request">
                    <Chip tone="brand">{l.method}</Chip> <code>{l.path}</code>
                  </td>
                  <td data-label="Result">
                    <HttpStatus code={l.status} />
                    {l.errorCode && <small className="db-sub">{l.errorCode}</small>}
                  </td>
                  <td data-label="Time taken" className="db-num">
                    {l.latencyMs} ms
                  </td>
                  <td data-label="Key">
                    <code>{l.keyPrefix}…</code>
                  </td>
                  <td data-label="Request ID">
                    <code className="db-muted">{l.id}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
