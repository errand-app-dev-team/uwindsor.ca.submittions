import { Link } from 'react-router-dom';
import { getWallet, listAerrands, listEndpoints, listKeys, listLogs } from '../dashboardApi';
import { useDashboard } from '../DashboardLayout';
import { Chip, HttpStatus, PageHeader, Skeleton, money, timeAgo, useLoad } from '../ui';

export default function OverviewPage() {
  const { user, approved, showTest, verificationStatus } = useDashboard();
  const approvalText: Record<string, string> = {
    not_submitted: 'Tell us about your business and share your LinkedIn profile.',
    pending: 'We’re reviewing your details. We’ll email you.',
    more_info: 'We need a little more information from you.',
    rejected: 'We couldn’t verify you yet. See the note and resubmit.',
  };
  // All real data from the backend. Deliveries follow the "Show test data" switch.
  const { data } = useLoad(
    () => Promise.all([listKeys(), listEndpoints(), listAerrands(showTest), listLogs('all'), getWallet(showTest)]),
    [showTest],
  );

  const [keys, endpoints, aerrands, logs] = data ?? [[], [], [], []];
  const wallet = data?.[4];
  const activeKeys = keys.filter((k) => k.status === 'active');
  const dayAgo = Date.now() - 86_400_000;
  const requests24 = logs.filter((l) => new Date(l.at).getTime() > dayAgo);
  const errors24 = requests24.filter((l) => l.status >= 400).length;
  const apiAerrands = aerrands.filter((a) => a.channel === 'api');
  const inProgress = apiAerrands.filter((a) => a.status !== 'delivered' && a.status !== 'cancelled').length;
  const testBooked = aerrands.some((a) => a.channel === 'api' && a.testMode);
  const enabledEndpoints = endpoints.filter((e) => e.enabled);
  const failingEndpoints = enabledEndpoints.filter((e) => e.lastDelivery && (e.lastDelivery.status === null || e.lastDelivery.status >= 300));
  const liveKey = keys.some((k) => k.environment === 'live' && k.status === 'active');

  const steps = [
    { done: true, title: 'Create your account', text: 'Done. Welcome aboard.' },
    {
      done: approved,
      title: 'Verify your business',
      text: approved ? 'Your business is approved.' : approvalText[verificationStatus],
      to: verificationStatus === 'pending' ? undefined : '/dashboard/verification',
    },
    { done: approved && activeKeys.some((k) => k.environment === 'test'), title: 'Create a test key', text: 'Test keys book pretend deliveries.', to: '/dashboard/api-keys', disabled: !approved },
    {
      done: approved && (testBooked || (wallet?.test.balance ?? 0) > 0),
      title: 'Top up your test wallet',
      text: 'Bookings are paid from your wallet. Test money is free.',
      to: '/dashboard/wallet',
    },
    { done: approved && endpoints.length > 0, title: 'Add a webhook', text: 'So your system hears about every step.', to: '/dashboard/webhooks', disabled: !approved },
    { done: approved && testBooked, title: 'Book a test aerrand', text: 'Quote, then book, using the quickstart.', to: '/dashboard/docs' },
    { done: approved && liveKey, title: 'Go live', text: 'Create a live key and book a real delivery.', to: '/dashboard/api-keys', disabled: !approved },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const firstName = user.name.split(' ')[0];

  return (
    <>
      <PageHeader title={`Hi ${firstName}`} description="Here’s how your Aerrand integration is doing." />

      <section className="db-card db-start" aria-labelledby="start-title">
        <div className="db-start-head">
          <h2 id="start-title">Getting started</h2>
          <span className="db-muted">
            {doneCount} of {steps.length} done
          </span>
        </div>
        <div className="db-progress" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount}>
          <span style={{ width: `${(doneCount / steps.length) * 100}%` }} />
        </div>
        <ol className="db-steps">
          {steps.map((s) => (
            <li key={s.title} className={s.done ? 'is-done' : s.disabled ? 'is-locked' : ''}>
              <span className="db-step-mark" aria-hidden="true" />
              <span>
                <strong>{s.title}</strong>
                <small>{s.text}</small>
              </span>
              {!s.done && s.to && !s.disabled && (
                <Link className="db-btn db-btn--ghost db-btn--sm" to={s.to}>
                  Start
                </Link>
              )}
              <span className="db-sr">{s.done ? 'Done' : 'Not done'}</span>
            </li>
          ))}
        </ol>
      </section>

      {!data ? (
        <Skeleton rows={4} />
      ) : (
        <>
          <section className="db-stats" aria-label="Last 24 hours">
            <div className="db-stat">
              <span>API requests, 24 h</span>
              <strong>{requests24.length}</strong>
              <small>{errors24 ? `${errors24} returned an error` : 'No errors'}</small>
            </div>
            <div className="db-stat">
              <span>Deliveries</span>
              <strong>{apiAerrands.length}</strong>
              <small>
                {inProgress} in progress · {showTest ? 'including test data' : 'live only'}
              </small>
            </div>
            <div className="db-stat">
              <span>Active keys</span>
              <strong>{activeKeys.length}</strong>
              <small>
                {activeKeys.filter((k) => k.environment === 'test').length} test · {activeKeys.filter((k) => k.environment === 'live').length} live
              </small>
            </div>
            <div className="db-stat">
              <span>Wallet</span>
              <strong>{money(wallet?.live.balance ?? 0)}</strong>
              <small>
                <Link to="/dashboard/wallet">{showTest ? `Live · test ${money(wallet?.test.balance ?? 0)}` : 'Live balance'}</Link>
              </small>
            </div>
            <div className="db-stat">
              <span>Webhook endpoints</span>
              <strong>{enabledEndpoints.length}</strong>
              <small>
                {failingEndpoints.length ? (
                  <Link to="/dashboard/webhooks">{failingEndpoints.length} failing</Link>
                ) : endpoints.length ? (
                  'All delivering'
                ) : (
                  <Link to="/dashboard/webhooks">Add one</Link>
                )}
              </small>
            </div>
          </section>

          <section className="db-card" aria-labelledby="recent-title">
            <div className="db-card-head">
              <h2 id="recent-title">Recent API requests</h2>
              <Link to="/dashboard/logs" className="db-link">
                See all logs
              </Link>
            </div>
            {logs.length === 0 && <p className="db-muted">No API requests yet. They show up here as soon as one of your keys is used.</p>}
            <ul className="db-recent">
              {logs.slice(0, 6).map((l) => (
                <li key={l.id}>
                  <Chip tone="brand">{l.method}</Chip>
                  <code>{l.path}</code>
                  <HttpStatus code={l.status} />
                  <span className="db-muted">{timeAgo(l.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
