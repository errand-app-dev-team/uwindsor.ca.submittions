import { useMemo, useState } from 'react';
import type React from 'react';
import { Chip, EmptyState, ErrorBox, PageHeader, Skeleton, timeAgo, useLoad } from '../dashboard/ui';
import { ApiUsage, getApiUsage } from './adminApi';

const RANGES = [
  { days: 1, label: 'Today' },
  { days: 3, label: '3 days' },
  { days: 7, label: '7 days' },
];

const compact = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K` : n.toLocaleString());

// Real numbers from the API request logs (kept for 7 days): how much each business uses the API,
// how often it fails, and which endpoints are busiest.
export default function ApiUsagePage() {
  const [days, setDays] = useState(7);
  const { data, loading, error, reload } = useLoad(() => getApiUsage(days), [days]);

  return (
    <>
      <PageHeader
        title="API usage"
        description="Every request made with a business’s API key, from the real request logs (kept for 7 days)."
        action={
          <div className="db-tabs" role="tablist" aria-label="Time range">
            {RANGES.map((r) => (
              <button key={r.days} type="button" role="tab" aria-selected={days === r.days} onClick={() => setDays(r.days)}>
                {r.label}
              </button>
            ))}
          </div>
        }
      />

      {loading && !data && <Skeleton rows={5} />}
      {error && <ErrorBox message={error} onRetry={reload} />}

      {data && data.totals.requests === 0 && (
        <div className="db-card">
          <EmptyState image="chart" title="No API requests yet">
            Requests show up here as soon as a business uses one of its API keys.
          </EmptyState>
        </div>
      )}

      {data && data.totals.requests > 0 && (
        <>
          <section className="db-stats" aria-label="Totals">
            <div className="db-stat">
              <span>Requests</span>
              <strong>{compact(data.totals.requests)}</strong>
              <small>from {data.totals.businesses} {data.totals.businesses === 1 ? 'business' : 'businesses'}</small>
            </div>
            <div className="db-stat">
              <span>Error rate</span>
              <strong>{data.totals.errorRate}%</strong>
              <small>{compact(data.totals.errors)} failed requests</small>
            </div>
            <div className="db-stat">
              <span>Average response</span>
              <strong>{data.totals.avgMs} ms</strong>
              <small>95% under {data.totals.p95Ms} ms</small>
            </div>
          </section>

          <section className="db-card">
            <div className="db-card-head">
              <h2>Requests per day</h2>
              <div className="adm-legend" aria-label="Legend">
                <span>
                  <i className="adm-key adm-key--ok" aria-hidden="true" />
                  Succeeded
                </span>
                <span>
                  <i className="adm-key adm-key--err" aria-hidden="true" />
                  Failed
                </span>
              </div>
            </div>
            <DailyChart daily={data.daily} />
          </section>

          <div className="adm-usage-grid">
            <section className="db-card db-table-wrap">
              <div className="db-card-head">
                <h2>By business</h2>
              </div>
              <table className="db-table db-table--compact">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th className="db-num">Requests</th>
                    <th className="db-num">Errors</th>
                    <th className="db-num">Avg</th>
                    <th>Last call</th>
                  </tr>
                </thead>
                <tbody>
                  {data.businesses.map((b) => (
                    <tr key={b.id}>
                      <td data-label="Business">
                        <strong>{b.business}</strong>
                        <small className="db-sub">
                          {b.live} live · {b.test} test
                        </small>
                      </td>
                      <td data-label="Requests" className="db-num">
                        {b.requests.toLocaleString()}
                      </td>
                      <td data-label="Errors" className="db-num">
                        <ErrorRate rate={b.errorRate} count={b.errors} />
                      </td>
                      <td data-label="Avg" className="db-num">
                        {b.avgMs} ms
                      </td>
                      <td data-label="Last call">{timeAgo(b.lastCall)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <div className="adm-usage-side">
              <section className="db-card db-table-wrap">
                <div className="db-card-head">
                  <h2>Busiest endpoints</h2>
                </div>
                <EndpointBars endpoints={data.endpoints} />
              </section>

              <section className="db-card">
                <div className="db-card-head">
                  <h2>Most common errors</h2>
                </div>
                {data.errorCodes.length === 0 ? (
                  <p className="db-muted">No failed requests in this period.</p>
                ) : (
                  <ul className="adm-codes">
                    {data.errorCodes.map((c) => (
                      <li key={c.code}>
                        <code>{c.code}</code>
                        <span>{c.count.toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function ErrorRate({ rate, count }: { rate: number; count: number }) {
  if (!count) return <span className="db-muted">0</span>;
  return (
    <Chip tone={rate >= 10 ? 'bad' : rate >= 2 ? 'warn' : 'neutral'}>
      {count} · {rate}%
    </Chip>
  );
}

/* ---------------- Requests per day: stacked columns (succeeded + failed) ---------------- */

const CHART_H = 220;
const PAD = { top: 16, right: 12, bottom: 30, left: 44 };
const BAR_MAX = 24;

function niceMax(value: number) {
  if (value <= 5) return 5;
  const step = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= value) return m * step;
  return 10 * step;
}

function DailyChart({ daily }: { daily: ApiUsage['daily'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 720;
  const max = niceMax(Math.max(...daily.map((d) => d.requests), 1));
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  const plotW = width - PAD.left - PAD.right;
  const plotH = CHART_H - PAD.top - PAD.bottom;
  const band = plotW / daily.length;
  const barW = Math.min(BAR_MAX, band * 0.55);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const label = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric' });
  const active = hover !== null ? daily[hover] : null;

  return (
    <div className="adm-chart">
      <svg viewBox={`0 0 ${width} ${CHART_H}`} role="img" aria-label="Requests per day, split into succeeded and failed">
        {ticks.map((t) => (
          <g key={t}>
            <line className="adm-grid" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="adm-axis" x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
              {compact(Math.round(t))}
            </text>
          </g>
        ))}
        {daily.map((d, i) => {
          const x = PAD.left + band * i + (band - barW) / 2;
          const ok = d.requests - d.errors;
          const okTop = y(ok);
          const errTop = y(d.requests);
          const gap = d.errors && ok ? 2 : 0; // surface gap between the two segments
          return (
            <g key={d.day} className={`adm-col${hover === i ? ' is-hover' : ''}${hover !== null && hover !== i ? ' is-dim' : ''}`} style={{ '--d': `${i * 45}ms` } as React.CSSProperties}>
              {ok > 0 && <path className="adm-bar adm-bar--ok" d={column(x, okTop, barW, y(0) - okTop, d.errors === 0)} />}
              {d.errors > 0 && <path className="adm-bar adm-bar--err" d={column(x, errTop, barW, okTop - errTop - gap, true)} />}
              <text className="adm-axis" x={x + barW / 2} y={CHART_H - 10} textAnchor="middle">
                {label(d.day)}
              </text>
              {/* Bigger than the column, so it's easy to hover */}
              <rect
                className="adm-hit"
                x={PAD.left + band * i}
                y={PAD.top}
                width={band}
                height={plotH}
                tabIndex={0}
                aria-label={`${label(d.day)}: ${d.requests} requests, ${d.errors} failed`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
            </g>
          );
        })}
        {/* The latest day's total, labelled at the cap */}
        {daily.length > 0 && daily[daily.length - 1].requests > 0 && (
          <text className="adm-cap" x={PAD.left + band * (daily.length - 0.5)} y={y(daily[daily.length - 1].requests) - 8} textAnchor="middle">
            {compact(daily[daily.length - 1].requests)}
          </text>
        )}
      </svg>
      {active && hover !== null && (
        <div className="adm-tip" style={{ left: `${((PAD.left + band * (hover + 0.5)) / width) * 100}%` }} role="status">
          <strong>{label(active.day)}</strong>
          <span>
            <i className="adm-key adm-key--ok" aria-hidden="true" /> Succeeded <b>{(active.requests - active.errors).toLocaleString()}</b>
          </span>
          <span>
            <i className="adm-key adm-key--err" aria-hidden="true" /> Failed <b>{active.errors.toLocaleString()}</b>
          </span>
        </div>
      )}
      <table className="db-sr">
        <caption>Requests per day</caption>
        <thead>
          <tr>
            <th>Day</th>
            <th>Requests</th>
            <th>Failed</th>
          </tr>
        </thead>
        <tbody>
          {daily.map((d) => (
            <tr key={d.day}>
              <td>{d.day}</td>
              <td>{d.requests}</td>
              <td>{d.errors}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A column with a 4px rounded top (the data end) and a square base. */
function column(x: number, top: number, w: number, h: number, roundTop: boolean) {
  if (h <= 0) return '';
  const r = roundTop ? Math.min(4, h, w / 2) : 0;
  return `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${top + h} Z`;
}

/* ---------------- Busiest endpoints: horizontal bars (one series, so no legend) ---------------- */

function EndpointBars({ endpoints }: { endpoints: ApiUsage['endpoints'] }) {
  const max = useMemo(() => Math.max(...endpoints.map((e) => e.requests), 1), [endpoints]);
  return (
    <ul className="adm-endpoints">
      {endpoints.map((e, i) => (
        <li key={e.endpoint} title={`${e.requests} requests · ${e.errors} failed · ${e.avgMs} ms average`}>
          <div className="adm-ep-row">
            <code>{e.endpoint}</code>
            <span>{e.requests.toLocaleString()}</span>
          </div>
          <span className="adm-ep-track">
            <span style={{ width: `${(e.requests / max) * 100}%`, animationDelay: `${i * 40}ms` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
