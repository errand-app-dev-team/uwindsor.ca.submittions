import { useEffect, useState } from 'react';
import LiveMap from '../../components/map/LiveMap';
import { DemoOffError, ShowcaseState, StepResult, getState, resetDemo, runStep } from './showcaseApi';
import './showcase.css';

// The six steps of the demo, in order. The text after each one comes from the backend once it runs.
const STEPS = [
  'Business registered and approved',
  'API key created',
  'Wallet topped up',
  'A customer orders in the demo shop',
  'A driver accepts and delivers',
  'Webhook received',
];

const STATUS_TEXT: Record<string, string> = {
  pending_payment: 'Waiting for payment',
  pending: 'Paid, waiting for dispatch',
  broadcasted: 'Finding a driver',
  accepted: 'Driver on the way to pickup',
  arrived: 'Driver at pickup',
  picked_up: 'Picked up',
  in_transit: 'On the way',
  arrived_dropoff: 'Driver at the door',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

const OFFER_TEXT: Record<string, string> = {
  pending: 'Deciding…',
  accepted: 'Accepted',
  rejected: 'Rejected, offered to the next driver',
  expired: 'No answer, offered to the next driver',
  withdrawn: 'Withdrawn',
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });

export default function ShowcasePage() {
  const [results, setResults] = useState<Record<number, StepResult>>({});
  const [active, setActive] = useState<number | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [state, setState] = useState<ShowcaseState | null>(null);
  const [demoOff, setDemoOff] = useState('');
  const running = active !== null;
  const delivered = state?.delivery?.status === 'delivered';

  // Live panels: refresh every 2 seconds.
  useEffect(() => {
    let stopped = false;
    async function refresh() {
      try {
        const next = await getState();
        if (!stopped) setState(next);
      } catch (e) {
        if (!stopped && e instanceof DemoOffError) setDemoOff(e.message);
      }
    }
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  async function doStep(number: number) {
    setActive(number);
    const result = await runStep(number);
    setResults((prev) => ({ ...prev, [number]: result }));
    if (!result.done) {
      setFailed(number);
      throw new Error(result.error ?? 'This step did not finish.');
    }
  }

  // Wait until the pretend driver has delivered (step 5) or the webhook has arrived (step 6).
  async function waitFor(check: () => Promise<boolean>, seconds: number, what: string) {
    for (let i = 0; i < seconds; i++) {
      if (await check()) return;
      await wait(1000);
    }
    throw new Error(`Still waiting for ${what} after ${seconds} seconds.`);
  }

  async function runDemo() {
    setResults({});
    setFailed(null);
    setError('');
    try {
      for (const number of [1, 2, 3, 4, 5]) await doStep(number);
      setActive(5);
      // Also stop if nobody accepted (the delivery is then cancelled and refunded).
      await waitFor(
        async () => {
          const status = (await getState()).delivery?.status;
          if (status === 'cancelled') throw new Error('No driver accepted this delivery, so it was cancelled and refunded. Run the demo again.');
          return status === 'delivered';
        },
        120,
        'the driver',
      );
      setActive(6);
      await waitFor(
        async () => {
          const result = await runStep(6);
          setResults((prev) => ({ ...prev, 6: result }));
          return result.done;
        },
        30,
        'the webhook',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The demo stopped.');
    } finally {
      setActive(null);
      setState(await getState().catch(() => state));
    }
  }

  async function reset() {
    setError('');
    try {
      await resetDemo();
      setResults({});
      setFailed(null);
      setState(await getState());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reset.');
    }
  }

  function stepStatus(number: number) {
    if (failed === number) return 'failed';
    const done = results[number]?.done && (number !== 5 || delivered);
    if (done) return 'done';
    if (active === number) return 'running';
    return 'waiting';
  }

  return (
    <div className="sc">
      <header className="sc-head">
        <div>
          <p className="sc-eyebrow">Team PortKey · Aerrand Developer API</p>
          <h1>From a shop's checkout to a delivered parcel, through one API</h1>
          <p className="sc-lead">
            A business connects its own software to Aerrand with an API key. It books and pays for deliveries, and hears about every step
            through signed webhooks. This page runs the whole flow live with a test key.
          </p>
        </div>
        <div className="sc-buttons">
          <button type="button" className="sc-btn sc-btn--primary" onClick={runDemo} disabled={running || Boolean(demoOff)}>
            {running ? 'Running…' : 'Run demo'}
          </button>
          <button type="button" className="sc-btn" onClick={reset} disabled={running || Boolean(demoOff)}>
            Reset demo
          </button>
        </div>
      </header>

      {demoOff && <p className="sc-alert">{demoOff}</p>}
      {error && <p className="sc-alert">{error}</p>}

      <main className="sc-grid">
        <ol className="sc-steps">
          {STEPS.map((title, index) => {
            const number = index + 1;
            const status = stepStatus(number);
            const result = results[number];
            return (
              <li key={number} className={`sc-step is-${status}`}>
                <span className="sc-num" aria-hidden="true">
                  {status === 'done' ? '✓' : number}
                </span>
                <div className="sc-step-body">
                  <div className="sc-step-title">
                    <h2>{title}</h2>
                    <span className="sc-chip">{{ done: 'Done', running: 'Running', failed: 'Failed', waiting: 'Waiting' }[status]}</span>
                  </div>
                  {result?.explanation && <p>{result.explanation}</p>}
                  {result?.error && <p className="sc-error">{result.error}</p>}
                  {result && result.calls.length > 0 && (
                    <details>
                      <summary>Show the API request and response ({result.calls.length})</summary>
                      {result.calls.map((call, i) => (
                        <div key={i} className="sc-call">
                          <p>
                            <strong>{call.method}</strong> <code>{call.path}</code> → <strong>{call.status}</strong>
                          </p>
                          {call.auth && <p className="sc-muted">Authorization: {call.auth}</p>}
                          {call.request != null && (
                            <>
                              <p className="sc-label">Request</p>
                              <pre>{JSON.stringify(call.request, null, 2)}</pre>
                            </>
                          )}
                          <p className="sc-label">Response</p>
                          <pre>{typeof call.response === 'string' ? call.response : JSON.stringify(call.response, null, 2)}</pre>
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ol>

        <aside className="sc-panels">
          <section className="sc-panel">
            <h3>Delivery</h3>
            {state?.map && (
              <LiveMap
                pickup={state.map.pickup}
                dropoff={state.map.dropoff}
                routeLine={state.map.routeLine}
                driver={state.delivery && !['delivered', 'cancelled'].includes(state.delivery.status) ? state.delivery.driver_location : null}
                vehicleType={state.delivery?.driver?.vehicle_type}
                height={240}
                label="Where the demo delivery is"
              />
            )}
            {state?.delivery ? (
              <>
                <p className="sc-big">{STATUS_TEXT[state.delivery.status] ?? state.delivery.status}</p>
                {state.delivery.driver ? (
                  <p>
                    {state.delivery.driver.name} · {state.delivery.driver.vehicle_model} ({state.delivery.driver.vehicle_type}),{' '}
                    {state.delivery.driver.plate_number} · ★ {state.delivery.driver.rating}
                  </p>
                ) : (
                  <p className="sc-muted">No driver yet.</p>
                )}
                {state.delivery.driver_location && (
                  <p className="sc-muted">
                    Driver at {state.delivery.driver_location.lat.toFixed(4)}, {state.delivery.driver_location.lng.toFixed(4)}
                  </p>
                )}
                {state.delivery.proof_of_delivery && <img className="sc-proof" src={state.delivery.proof_of_delivery.photo_url} alt="Proof of delivery" />}
              </>
            ) : (
              <p className="sc-muted">No delivery yet. Click “Run demo”.</p>
            )}
          </section>

          <section className="sc-panel">
            <h3>Wallet and drivers</h3>
            <p className="sc-big">{state?.walletBalance != null ? `$${state.walletBalance.toFixed(2)}` : '—'}</p>
            <p className="sc-muted">The demo business's test wallet. The delivery is paid from it when it's booked.</p>
            {state?.driverOffers.length ? (
              <ul className="sc-list">
                {state.driverOffers.map((o, i) => (
                  <li key={i}>
                    <strong>
                      Offered to {o.driver} ({o.vehicle})
                    </strong>
                    <span className={o.status === 'accepted' ? 'sc-ok' : 'sc-muted'}>
                      {OFFER_TEXT[o.status]} · {time(o.at)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sc-muted">No driver offers yet.</p>
            )}
          </section>

          <section className="sc-panel">
            <h3>Business notifications</h3>
            {state?.notifications.length ? (
              <ul className="sc-list">
                {state.notifications.map((n, i) => (
                  <li key={i}>
                    <strong>{n.title}</strong>
                    <span className="sc-muted">
                      {n.body} · {time(n.at)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sc-muted">Nothing yet.</p>
            )}
          </section>

          <section className="sc-panel">
            <h3>Webhooks received by the shop</h3>
            {state?.webhooks.length ? (
              <ul className="sc-list">
                {state.webhooks.map((w, i) => (
                  <li key={i}>
                    <code>{w.type}</code>
                    <span className={w.signatureValid ? 'sc-ok' : 'sc-error'}>
                      {w.signatureValid ? 'Signature verified' : 'Bad signature'} · {time(w.at)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sc-muted">Nothing yet.</p>
            )}
          </section>

          <section className="sc-panel">
            <h3>Latest API log</h3>
            {state?.logs.length ? (
              <table className="sc-table">
                <tbody>
                  {state.logs.map((log, i) => (
                    <tr key={i}>
                      <td>{log.method}</td>
                      <td>
                        <code>{log.path.length > 34 ? `${log.path.slice(0, 34)}…` : log.path}</code>
                      </td>
                      <td className={log.status >= 400 ? 'sc-error' : 'sc-ok'}>{log.status}</td>
                      <td className="sc-muted">{log.ms} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="sc-muted">Nothing yet.</p>
            )}
          </section>
        </aside>
      </main>
    </div>
  );
}
