import { FormEvent, useEffect, useState } from 'react';
import { createEndpoint, deleteEndpoint, listDeliveries, listEndpoints, redeliver, sendTestEvent, setEndpointEnabled } from '../dashboardApi';
import { WEBHOOK_EVENTS, WebhookDelivery, WebhookEndpoint, WebhookEvent } from '../types';
import { Chip, CopyField, EmptyState, ErrorBox, HttpStatus, Modal, PageHeader, Skeleton, Toggle, clock, timeAgo, useLoad, useToast } from '../ui';
import { useDashboard } from '../DashboardLayout';
import Locked from './Locked';

export default function WebhooksPage() {
  const { approved } = useDashboard();
  const toast = useToast();
  const { data: endpoints, loading, error, reload } = useLoad(listEndpoints);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WebhookEndpoint | null>(null);

  useEffect(() => {
    if (endpoints && endpoints.length && !selected) setSelected(endpoints[0].id);
  }, [endpoints, selected]);

  if (!approved) return <Locked feature="Webhooks" />;

  const current = endpoints?.find((e) => e.id === selected) ?? null;

  async function toggle(e: WebhookEndpoint, v: boolean) {
    await setEndpointEnabled(e.id, v);
    toast(v ? 'Endpoint turned on' : 'Endpoint turned off');
    reload();
  }

  return (
    <>
      <PageHeader
        title="Webhooks"
        description="We send a signed message to your server every time a delivery changes. You can add up to 5 endpoints."
        action={
          <button type="button" className="db-btn db-btn--primary" onClick={() => setAdding(true)} disabled={(endpoints?.length ?? 0) >= 5}>
            Add endpoint
          </button>
        }
      />

      {loading && !endpoints && <Skeleton rows={3} />}
      {error && <ErrorBox message={error} onRetry={reload} />}

      {endpoints && endpoints.length === 0 && (
        <div className="db-card">
          <EmptyState
            image="bell"
            title="No endpoints yet"
            action={
              <button type="button" className="db-btn db-btn--primary" onClick={() => setAdding(true)}>
                Add your first endpoint
              </button>
            }
          >
            Give us an https URL on your server and we’ll tell it when a driver accepts, picks up and delivers.
          </EmptyState>
        </div>
      )}

      {endpoints && endpoints.length > 0 && (
        <div className="db-split">
          <ul className="db-endpoints" aria-label="Endpoints">
            {endpoints.map((e) => (
              <li key={e.id}>
                <button type="button" className={`db-endpoint${e.id === selected ? ' is-on' : ''}`} onClick={() => setSelected(e.id)} aria-pressed={e.id === selected}>
                  <span className="db-endpoint-url">{e.url}</span>
                  <span className="db-endpoint-meta">
                    <Chip tone={e.enabled ? 'good' : 'neutral'}>{e.enabled ? 'On' : 'Off'}</Chip>
                    <span>{e.events[0] === '*' ? 'All events' : `${e.events.length} events`}</span>
                    <span>Last sent {timeAgo(e.lastDelivery?.at ?? null).toLowerCase()}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {current && (
            <EndpointDetail
              key={current.id}
              endpoint={current}
              onToggle={(v) => toggle(current, v)}
              onRemove={() => setRemoving(current)}
              onTested={() => {
                toast('Test event sent');
                reload();
              }}
            />
          )}
        </div>
      )}

      {adding && (
        <AddEndpointModal
          onClose={() => setAdding(false)}
          onCreated={(ep, s) => {
            setAdding(false);
            setSecret(s);
            setSelected(ep.id);
            reload();
          }}
        />
      )}

      {secret && (
        <Modal
          title="Copy your signing secret"
          onClose={() => setSecret(null)}
          footer={
            <button type="button" className="db-btn db-btn--primary" onClick={() => setSecret(null)}>
              Done
            </button>
          }
        >
          <div className="db-reveal">
            <p>Use this secret to check that each webhook really came from Aerrand. It’s in the <code>Aerrand-Signature</code> header.</p>
            <CopyField value={secret} label="Signing secret" />
            <p className="db-warn">You won’t see this again. You can rotate it later.</p>
          </div>
        </Modal>
      )}

      {removing && (
        <Modal
          title="Delete this endpoint?"
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button type="button" className="db-btn db-btn--ghost" onClick={() => setRemoving(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="db-btn db-btn--danger"
                onClick={async () => {
                  await deleteEndpoint(removing.id);
                  setRemoving(null);
                  setSelected(null);
                  toast('Endpoint deleted');
                  reload();
                }}
              >
                Delete endpoint
              </button>
            </>
          }
        >
          <p className="db-muted">
            We’ll stop sending events to <code>{removing.url}</code>. Events already sent stay in your logs.
          </p>
        </Modal>
      )}
    </>
  );
}

function EndpointDetail({
  endpoint,
  onToggle,
  onRemove,
  onTested,
}: {
  endpoint: WebhookEndpoint;
  onToggle: (v: boolean) => void;
  onRemove: () => void;
  onTested: () => void;
}) {
  const toast = useToast();
  const { data: rows, setData, loading, reload } = useLoad(() => listDeliveries(endpoint.id), [endpoint.id]);
  const [testing, setTesting] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  // New events arrive as deliveries happen, so keep the history fresh.
  useEffect(() => {
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [reload]);

  const accepted = (d: WebhookDelivery) => d.status !== null && d.status < 300;

  async function test() {
    setTesting(true);
    try {
      const d = await sendTestEvent(endpoint.id);
      setData([d, ...(rows ?? [])]);
      toast(accepted(d) ? 'Test event delivered' : 'Test event sent, but your server did not accept it', accepted(d) ? 'good' : 'bad');
      onTested();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not send the test event.', 'bad');
    } finally {
      setTesting(false);
    }
  }

  async function resend(d: WebhookDelivery) {
    setRetrying(d.id);
    try {
      const n = await redeliver(endpoint.id, d);
      setData([n, ...(rows ?? [])]);
      toast(accepted(n) ? `Resent ${d.type}` : `Resent ${d.type}, but your server did not accept it`, accepted(n) ? 'good' : 'bad');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not resend it.', 'bad');
    } finally {
      setRetrying(null);
    }
  }

  return (
    <section className="db-card db-endpoint-detail" aria-label="Endpoint details">
      <div className="db-endpoint-head">
        <div>
          <h2>{endpoint.url}</h2>
          {endpoint.description && <p className="db-muted">{endpoint.description}</p>}
        </div>
        <Toggle checked={endpoint.enabled} onChange={onToggle} label={endpoint.enabled ? 'On' : 'Off'} />
      </div>

      <div className="db-endpoint-tools">
        <button type="button" className="db-btn db-btn--ghost db-btn--sm" onClick={test} disabled={testing || !endpoint.enabled}>
          {testing ? 'Sending…' : 'Send test event'}
        </button>
        <button type="button" className="db-btn db-btn--danger-ghost db-btn--sm" onClick={onRemove}>
          Delete
        </button>
        <span className="db-muted db-small">
          Events: {endpoint.events[0] === '*' ? 'all' : (endpoint.events as WebhookEvent[]).join(', ')}
        </span>
      </div>

      <h3 className="db-h3">Recent deliveries</h3>
      {loading && !rows && <Skeleton rows={4} />}
      {rows && rows.length === 0 && <p className="db-muted">Nothing sent yet. Use “Send test event” to try it.</p>}
      {rows && rows.length > 0 && (
        <div className="db-table-wrap">
          <table className="db-table db-table--compact">
            <thead>
              <tr>
                <th>Event</th>
                <th>Result</th>
                <th>Time taken</th>
                <th>Attempt</th>
                <th>Sent</th>
                <th>
                  <span className="db-sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td data-label="Event">
                    <code>{d.type}</code> {d.testMode && <Chip tone="test">Test</Chip>}
                  </td>
                  <td data-label="Result">
                    <HttpStatus code={d.status} />
                    {d.error && <small className="db-sub">{d.error}</small>}
                    {d.nextRetryAt && <small className="db-sub">Next try {timeAgo(d.nextRetryAt).toLowerCase()}</small>}
                  </td>
                  <td data-label="Time taken">{d.latencyMs} ms</td>
                  <td data-label="Attempt">{d.attempt}</td>
                  <td data-label="Sent">{clock(d.at)}</td>
                  <td className="db-row-actions">
                    <button type="button" className="db-btn db-btn--ghost db-btn--sm" onClick={() => resend(d)} disabled={retrying === d.id}>
                      {retrying === d.id ? 'Sending…' : 'Resend'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="db-muted db-small">Failed deliveries are retried after 1 min, 5 min, 30 min, 2 h, 12 h and 24 h.</p>
    </section>
  );
}

function AddEndpointModal({ onClose, onCreated }: { onClose: () => void; onCreated: (e: WebhookEndpoint, secret: string) => void }) {
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [all, setAll] = useState(true);
  const [events, setEvents] = useState<WebhookEvent[]>(['errand.accepted', 'errand.in_transit', 'errand.delivered', 'errand.cancelled']);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    // A quick check here; the server decides which URLs are allowed (it also allows http://localhost while developing).
    if (!/^https?:\/\/\S+/i.test(url.trim())) return setError('Enter a full https URL, for example https://your-store.com/hooks/aerrand');
    if (!all && events.length === 0) return setError('Pick at least one event.');
    setBusy(true);
    setError('');
    try {
      const { endpoint, secret } = await createEndpoint({ url, description, events: all ? ['*'] : events });
      onCreated(endpoint, secret);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the endpoint.');
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Add a webhook endpoint"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="db-btn db-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="ep-form" className="db-btn db-btn--primary" disabled={busy}>
            {busy ? 'Adding…' : 'Add endpoint'}
          </button>
        </>
      }
    >
      <form id="ep-form" className="db-form" onSubmit={submit} noValidate>
        <label className="db-field">
          <span>Endpoint URL</span>
          <input id="ep-url" type="url" inputMode="url" placeholder="https://your-store.com/hooks/aerrand" value={url} onChange={(e) => setUrl(e.target.value)} />
          <small>Must use https. Private and local addresses are blocked.</small>
        </label>
        <label className="db-field">
          <span>Description (optional)</span>
          <input id="ep-desc" value={description} maxLength={120} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <fieldset className="db-field">
          <legend>Events to send</legend>
          <label className="db-check db-check--inline">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            <span>All events, including ones we add later</span>
          </label>
          {!all && (
            <div className="db-checks db-checks--events">
              {WEBHOOK_EVENTS.map((ev) => (
                <label key={ev} className="db-check db-check--inline">
                  <input type="checkbox" checked={events.includes(ev)} onChange={() => setEvents((s) => (s.includes(ev) ? s.filter((x) => x !== ev) : [...s, ev]))} />
                  <code>{ev}</code>
                </label>
              ))}
            </div>
          )}
        </fieldset>
        {error && (
          <p className="db-form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
