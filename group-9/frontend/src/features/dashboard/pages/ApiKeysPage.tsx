import { FormEvent, useState } from 'react';
import { createKey, confirmPassword, listKeys, revokeKey, rotateKey } from '../dashboardApi';
import { ApiKey, CreatedKey, Environment, Scope, SCOPES } from '../types';
import { Chip, CopyField, EmptyState, EnvChip, ErrorBox, Modal, PageHeader, Skeleton, shortDate, timeAgo, useLoad, useToast } from '../ui';
import { useDashboard } from '../DashboardLayout';
import Locked from './Locked';

type Action = { kind: 'create' } | { kind: 'rotate'; key: ApiKey } | { kind: 'revoke'; key: ApiKey };

const STATUS: Record<ApiKey['status'], { tone: 'good' | 'warn' | 'neutral' | 'bad'; label: string }> = {
  active: { tone: 'good', label: 'Active' },
  rotating: { tone: 'warn', label: 'Rotating' },
  revoked: { tone: 'neutral', label: 'Revoked' },
  expired: { tone: 'neutral', label: 'Expired' },
};

export default function ApiKeysPage() {
  const { approved } = useDashboard();
  const toast = useToast();
  const { data: keys, setData, loading, error, reload } = useLoad(listKeys);
  const [action, setAction] = useState<Action | null>(null);
  const [verified, setVerified] = useState(false); // password confirmed in the last 5 minutes
  const [revealed, setRevealed] = useState<CreatedKey | null>(null);

  if (!approved) return <Locked feature="API keys" />;

  const visible = keys ?? [];
  const live = visible.filter((k) => k.status !== 'revoked');
  const revoked = visible.filter((k) => k.status === 'revoked');

  function start(a: Action) {
    setAction(a);
  }

  function onDone(result: CreatedKey | null, a: Action) {
    setAction(null);
    if (result) setRevealed(result);
    if (a.kind === 'revoke') toast(`Revoked ${a.key.name}`);
    reload();
  }

  return (
    <>
      <PageHeader
        title="API keys"
        description="Keys let your software book and track deliveries. Each key belongs to your business, not to one person."
        action={
          <button type="button" className="db-btn db-btn--primary" onClick={() => start({ kind: 'create' })}>
            Create key
          </button>
        }
      />

      <div className="db-callout">
        <strong>Keep keys on your server.</strong> Never put a key in a website, mobile app or public repo. Anyone with the key can book
        deliveries on your account.
      </div>

      {loading && !keys && <Skeleton rows={3} />}
      {error && <ErrorBox message={error} onRetry={reload} />}

      {keys && live.length === 0 && (
        <EmptyState
          image="key"
          title="No keys yet"
          action={
            <button type="button" className="db-btn db-btn--primary" onClick={() => start({ kind: 'create' })}>
              Create your first test key
            </button>
          }
        >
          Start with a test key. It books pretend deliveries, so no driver is sent and no money moves.
        </EmptyState>
      )}

      {live.length > 0 && (
        <div className="db-card db-table-wrap">
          <table className="db-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Key</th>
                <th>Permissions</th>
                <th>Created</th>
                <th>Last used</th>
                <th>Status</th>
                <th>
                  <span className="db-sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {live.map((k) => (
                <tr key={k.id}>
                  <td data-label="Name">
                    <strong>{k.name}</strong>
                  </td>
                  <td data-label="Key">
                    <span className="db-key">
                      <code>{k.prefix}…</code>
                      <EnvChip env={k.environment} />
                    </span>
                  </td>
                  <td data-label="Permissions">
                    <span className="db-scopes" title={k.scopes.join(', ')}>
                      {k.scopes.length === SCOPES.length ? 'All' : `${k.scopes.length} of ${SCOPES.length}`}
                    </span>
                  </td>
                  <td data-label="Created">{shortDate(k.createdAt)}</td>
                  <td data-label="Last used">{timeAgo(k.lastUsedAt)}</td>
                  <td data-label="Status">
                    <Chip tone={STATUS[k.status].tone}>{STATUS[k.status].label}</Chip>
                    {k.status === 'rotating' && k.expiresAt && <small className="db-sub">Stops {timeAgo(k.expiresAt).toLowerCase()}</small>}
                  </td>
                  <td className="db-row-actions">
                    {k.status === 'active' && (
                      <>
                        <button type="button" className="db-btn db-btn--ghost db-btn--sm" onClick={() => start({ kind: 'rotate', key: k })}>
                          Rotate
                        </button>
                        <button type="button" className="db-btn db-btn--danger-ghost db-btn--sm" onClick={() => start({ kind: 'revoke', key: k })}>
                          Revoke
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {revoked.length > 0 && (
        <details className="db-details">
          <summary>Revoked keys ({revoked.length})</summary>
          <ul>
            {revoked.map((k) => (
              <li key={k.id}>
                <code>{k.prefix}…</code> {k.name}, last used {timeAgo(k.lastUsedAt).toLowerCase()}
              </li>
            ))}
          </ul>
        </details>
      )}

      {action && (
        <KeyActionModal
          action={action}
          verified={verified}
          onVerified={() => {
            setVerified(true);
            setTimeout(() => setVerified(false), 5 * 60_000);
          }}
          onClose={() => setAction(null)}
          onDone={(r) => onDone(r, action)}
          onError={(m) => toast(m, 'bad')}
          setKeys={setData}
        />
      )}

      {revealed && <RevealModal created={revealed} onClose={() => setRevealed(null)} />}
    </>
  );
}

/* ---------------- Create / rotate / revoke ---------------- */

function KeyActionModal({
  action,
  verified,
  onVerified,
  onClose,
  onDone,
  onError,
}: {
  action: Action;
  verified: boolean;
  onVerified: () => void;
  onClose: () => void;
  onDone: (r: CreatedKey | null) => void;
  onError: (m: string) => void;
  setKeys: (k: ApiKey[]) => void;
}) {
  const [step, setStep] = useState<'form' | 'password'>(action.kind === 'create' ? 'form' : verified ? 'form' : 'password');
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<Environment>('test');
  const [scopes, setScopes] = useState<Scope[]>(SCOPES.map((s) => s.id));
  const [expiry, setExpiry] = useState<string>('never');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const title = action.kind === 'create' ? 'Create an API key' : action.kind === 'rotate' ? `Rotate “${action.key.name}”` : `Revoke “${action.key.name}”`;

  async function run() {
    setBusy(true);
    setError('');
    try {
      if (action.kind === 'create') {
        onDone(await createKey({ name, environment, scopes, expiresInDays: expiry === 'never' ? null : Number(expiry) }));
      } else if (action.kind === 'rotate') {
        onDone(await rotateKey(action.key.id));
      } else {
        await revokeKey(action.key.id);
        onDone(null);
      }
    } catch (e) {
      const m = e instanceof Error ? e.message : 'Something went wrong. Try again.';
      setError(m);
      onError(m);
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (step === 'form' && action.kind === 'create') {
      if (name.trim().length < 1 || name.trim().length > 64) return setError('Give the key a name up to 64 characters.');
      if (scopes.length === 0) return setError('Pick at least one permission.');
      if (!verified) {
        setError('');
        return setStep('password');
      }
      return run();
    }
    if (step === 'password') {
      setBusy(true);
      setError('');
      try {
        await confirmPassword(password);
        onVerified();
        setBusy(false);
        if (action.kind === 'create') return run();
        return setStep('form');
      } catch (err) {
        setBusy(false);
        return setError(err instanceof Error ? err.message : 'That password is not right.');
      }
    }
    run();
  }

  const toggleScope = (id: Scope) => setScopes((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const submitLabel =
    step === 'password'
      ? 'Confirm'
      : action.kind === 'create'
        ? 'Create key'
        : action.kind === 'rotate'
          ? 'Rotate key'
          : 'Revoke key';

  return (
    <Modal
      title={title}
      onClose={onClose}
      wide={action.kind === 'create' && step === 'form'}
      footer={
        <>
          <button type="button" className="db-btn db-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="key-form"
            className={`db-btn ${action.kind === 'revoke' && step === 'form' ? 'db-btn--danger' : 'db-btn--primary'}`}
            disabled={busy}
          >
            {busy ? 'Working…' : submitLabel}
          </button>
        </>
      }
    >
      <form id="key-form" onSubmit={submit} noValidate className="db-form">
        {step === 'password' && (
          <>
            <p className="db-muted">For your security, enter your password to manage API keys. We won’t ask again for 5 minutes.</p>
            <label className="db-field">
              <span>Password</span>
              <input id="confirm-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </>
        )}

        {step === 'form' && action.kind === 'create' && (
          <>
            <label className="db-field">
              <span>Name</span>
              <input id="key-name" value={name} maxLength={64} placeholder="For example: Storefront checkout" onChange={(e) => setName(e.target.value)} />
              <small>Only you see this. Use it to remember where the key is used.</small>
            </label>

            <fieldset className="db-field">
              <legend>Environment</legend>
              <div className="db-seg">
                <label className={environment === 'test' ? 'is-on' : ''}>
                  <input type="radio" name="env" value="test" checked={environment === 'test'} onChange={() => setEnvironment('test')} />
                  <strong>Test</strong>
                  <small>Pretend deliveries. No drivers, no charges.</small>
                </label>
                <label className={environment === 'live' ? 'is-on' : ''}>
                  <input type="radio" name="env" value="live" checked={environment === 'live'} onChange={() => setEnvironment('live')} />
                  <strong>Live</strong>
                  <small>Real drivers. Charged to your wallet.</small>
                </label>
              </div>
            </fieldset>

            <fieldset className="db-field">
              <legend>Permissions</legend>
              <div className="db-checks">
                {SCOPES.map((s) => (
                  <label key={s.id} className="db-check">
                    <input type="checkbox" checked={scopes.includes(s.id)} onChange={() => toggleScope(s.id)} />
                    <span>
                      <strong>{s.label}</strong>
                      <small>{s.hint}</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="db-field">
              <span>Expires</span>
              <select id="key-expiry" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
                <option value="never">Never</option>
                <option value="30">In 30 days</option>
                <option value="90">In 90 days</option>
                <option value="365">In 1 year</option>
              </select>
            </label>
          </>
        )}

        {step === 'form' && action.kind === 'rotate' && (
          <p className="db-muted">
            We’ll make a new key with the same name and permissions. The old key <code>{action.key.prefix}…</code> keeps working for 24 hours so
            you have time to swap it on your server.
          </p>
        )}

        {step === 'form' && action.kind === 'revoke' && (
          <p className="db-muted">
            <code>{action.key.prefix}…</code> stops working right away and can’t be turned back on. Any server still using it will get{' '}
            <code>401 api_key_revoked</code>.
          </p>
        )}

        {error && (
          <p className="db-form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function RevealModal({ created, onClose }: { created: CreatedKey; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <Modal
      title="Copy your new key"
      onClose={onClose}
      dismissable={false}
      footer={
        <button type="button" className="db-btn db-btn--primary" disabled={!saved} onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="db-reveal">
        <p>
          <strong>{created.key.name}</strong> <EnvChip env={created.key.environment} />
        </p>
        <CopyField value={created.secret} label="Your new API key" />
        <p className="db-warn">You won’t see this again. Store it in your server’s environment variables or a secrets manager.</p>
        <label className="db-check db-check--inline">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>I’ve saved this key somewhere safe</span>
        </label>
      </div>
    </Modal>
  );
}
