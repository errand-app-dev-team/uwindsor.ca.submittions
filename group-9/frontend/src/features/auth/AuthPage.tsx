import { FormEvent, PointerEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import RouteScene from './RouteScene';
import { AuthUser, DEMO_ACCOUNT, register, signIn } from './authService';
import './AuthPage.css';

type Status = 'idle' | 'loading' | 'success';
type Errors = Partial<Record<'name' | 'business' | 'email' | 'password' | 'agree', string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function passwordScore(pw: string) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  return Math.min(score, 4);
}
const SCORE_LABEL = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];

// Turns any text into a stable barcode pattern, so the waybill changes as you type.
function barcodeFrom(seed: string) {
  let h = 2166136261;
  const text = seed || 'aerrand-developer';
  const bars: { x: number; w: number }[] = [];
  let x = 0;
  for (let i = 0; i < 46; i++) {
    h ^= text.charCodeAt(i % text.length) + i;
    h = Math.imul(h, 16777619) >>> 0;
    const w = 1 + (h % 3);
    const gap = 1 + ((h >> 4) % 2);
    bars.push({ x, w });
    x += w + gap;
  }
  return { bars, width: x, code: `PK-${(h % 900000 + 100000).toString()}` };
}

interface FieldProps {
  id: string;
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  autoComplete?: string;
  disabled?: boolean;
  children?: ReactNode;
}

function Field({ id, label, type = 'text', value, onChange, error, autoComplete, disabled, children }: FieldProps) {
  return (
    <div className={`pk-field${error ? ' has-error' : ''}`}>
      <div className="pk-input-wrap">
        <input
          id={id}
          type={type}
          value={value}
          placeholder=" "
          autoComplete={autoComplete}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
        <label htmlFor={id}>{label}</label>
        {children}
      </div>
      {error && (
        <p className="pk-field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

export type Mode = 'signin' | 'register';

export default function AuthPage({ initialMode = 'signin' }: { initialMode?: Mode }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState('');
  const [business, setBusiness] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [registered, setRegistered] = useState<AuthUser | null>(null);

  const isRegister = mode === 'register';
  const score = passwordScore(password);
  const barcode = useMemo(() => barcodeFrom(email.trim().toLowerCase()), [email]);

  // Keep the tab in step with the URL (/login or /register).
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  function switchMode(next: Mode) {
    if (status === 'loading') return;
    setMode(next);
    navigate(next === 'register' ? '/register' : '/login', { replace: true });
    setErrors({});
    setFormError('');
    setNote('');
    setStatus('idle');
    setRegistered(null);
  }

  function validate(): Errors {
    const e: Errors = {};
    if (isRegister && name.trim().length < 2) e.name = 'Enter your full name.';
    if (isRegister && business.trim().length < 2) e.business = 'Enter the business name you deliver for.';
    if (!EMAIL_RE.test(email.trim())) e.email = 'Enter an email like you@company.com.';
    if (password.length < 8) e.password = 'Use at least 8 characters.';
    if (isRegister && !agree) e.agree = 'Accept the developer terms to continue.';
    return e;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError('');
    setNote('');
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setStatus('loading');
    try {
      if (isRegister) {
        const user = await register({ name, business, email, password });
        setRegistered(user);
        setStatus('success');
      } else {
        await signIn(email, password, remember);
        setStatus('success');
        window.setTimeout(() => navigate('/dashboard'), 950);
      }
    } catch (err) {
      setStatus('idle');
      setFormError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    }
  }

  function useDemo() {
    setEmail(DEMO_ACCOUNT.email);
    setPassword(DEMO_ACCOUNT.password);
    setErrors({});
    setFormError('');
  }

  function trackPointer(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
  }

  const loading = status === 'loading';
  const headline = 'Book Aerrand deliveries from your own software.'.split(' ');

  return (
    <div className="pk-auth">
      <header className="pk-top">
        <Link className="pk-brand" to="/" aria-label="Aerrand Developers home">
          <span className="pk-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M5 17V9a7 7 0 0 1 14 0v8" />
              <rect x="8.5" y="12" width="7" height="8" rx="1.5" />
            </svg>
          </span>
          <span className="pk-brand-word">aerrand</span>
          <span className="pk-brand-sub">developers</span>
        </Link>
        <span className="pk-health">
          <i aria-hidden="true" /> API operational
        </span>
      </header>

      <main className="pk-grid">
        <section className="pk-head">
          <h1 aria-label={headline.join(' ')}>
            {headline.map((word, i) => (
              <span key={i}>
                <span className="pk-word" style={{ ['--i' as string]: i }} aria-hidden="true">
                  {word}
                </span>{' '}
              </span>
            ))}
          </h1>
          <p className="pk-lead">
            Get an API key, price a route, and book a vetted local driver in one call. Your system hears about pickup and
            delivery the moment they happen.
          </p>
        </section>

        <section className="pk-story">
          <RouteScene />
          <dl className="pk-facts">
            <div>
              <dt>1 call</dt>
              <dd>to book a paid, tracked delivery</dd>
            </div>
            <div>
              <dt>Up to 5 stops</dt>
              <dd>in one route, priced by the server</dd>
            </div>
            <div>
              <dt>Under 10 s</dt>
              <dd>from driver action to your webhook</dd>
            </div>
          </dl>
        </section>

        <section className="pk-access" aria-label={isRegister ? 'Create an account' : 'Sign in'}>
          <div className="pk-label" onPointerMove={trackPointer}>
            <div className="pk-label-head">
              <span>Developer access</span>
              <span>Waybill DEV-01</span>
            </div>

            <div className="pk-tabs" role="tablist" data-mode={mode}>
              <span className="pk-tab-ink" aria-hidden="true" />
              <button type="button" role="tab" aria-selected={!isRegister} onClick={() => switchMode('signin')}>
                Sign in
              </button>
              <button type="button" role="tab" aria-selected={isRegister} onClick={() => switchMode('register')}>
                Create account
              </button>
            </div>

            {status === 'success' && (
              <div className="pk-stamp" aria-hidden="true">
                {isRegister ? 'Received' : 'Verified'}
              </div>
            )}

            {registered ? (
              <div className="pk-done" role="status">
                <h2>You're registered</h2>
                <p className="pk-sub">
                  {registered.business} has a developer account. <span className="pk-chip">Not verified yet</span>
                </p>
                <ol className="pk-steps">
                  <li>
                    <strong>Verify your business</strong>
                    <span>A short form and your LinkedIn profile. No documents needed.</span>
                  </li>
                  <li>
                    <strong>We review it</strong>
                    <span>Usually 1–2 business days. We email {registered.email} when it's done.</span>
                  </li>
                  <li>
                    <strong>Create your API keys</strong>
                    <span>Start with a test key: fake drivers, no real money.</span>
                  </li>
                </ol>
                <button type="button" className="pk-submit" onClick={() => navigate('/dashboard/verification')}>
                  <span>Verify my business</span>
                </button>
                <button type="button" className="pk-link" onClick={() => switchMode('signin')}>
                  Back to sign in
                </button>
              </div>
            ) : (
              <>
                <h2 key={mode} className="pk-title">
                  {isRegister ? 'Open a developer account' : 'Welcome back'}
                </h2>
                <p className="pk-sub">
                  {isRegister
                    ? 'Register your business to get test keys today. Live keys unlock after approval.'
                    : 'Sign in to manage API keys, webhooks and deliveries.'}
                </p>

                <form className="pk-form" onSubmit={handleSubmit} noValidate>
                  <div className="pk-collapse" data-open={isRegister}>
                    <div>
                      <Field id="pk-name" label="Full name" value={name} onChange={setName} error={errors.name} autoComplete="name" disabled={!isRegister} />
                      <Field
                        id="pk-business"
                        label="Business name"
                        value={business}
                        onChange={setBusiness}
                        error={errors.business}
                        autoComplete="organization"
                        disabled={!isRegister}
                      />
                    </div>
                  </div>

                  <Field id="pk-email" label="Work email" type="email" value={email} onChange={setEmail} error={errors.email} autoComplete="email" />

                  <Field
                    id="pk-password"
                    label="Password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={setPassword}
                    error={errors.password}
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                  >
                    <button
                      type="button"
                      className="pk-eye"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword((v) => !v)}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </Field>

                  <div className="pk-collapse" data-open={isRegister && password.length > 0}>
                    <div>
                      <div className="pk-meter" data-score={score} aria-live="polite">
                        <span className="pk-meter-bars" aria-hidden="true">
                          <i /><i /><i /><i />
                        </span>
                        <span>{SCORE_LABEL[score]}</span>
                      </div>
                    </div>
                  </div>

                  {isRegister ? (
                    <div>
                      <label className="pk-check">
                        <input id="pk-agree" type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                        <span>I agree to the developer terms and Aerrand's data handling rules.</span>
                      </label>
                      {errors.agree && <p className="pk-field-error">{errors.agree}</p>}
                    </div>
                  ) : (
                    <div className="pk-row">
                      <label className="pk-check">
                        <input id="pk-remember" type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                        <span>Keep me signed in</span>
                      </label>
                      <button type="button" className="pk-link" onClick={() => setNote('Password reset is not connected yet in this prototype.')}>
                        Forgot password?
                      </button>
                    </div>
                  )}

                  {note && <p className="pk-note">{note}</p>}
                  {formError && (
                    <p className="pk-alert" role="alert" key={formError}>
                      {formError}
                    </p>
                  )}

                  <button type="submit" className={`pk-submit${loading ? ' is-loading' : ''}`} disabled={loading || status === 'success'}>
                    <span>
                      {loading
                        ? isRegister
                          ? 'Creating account'
                          : 'Checking your details'
                        : status === 'success'
                          ? 'Signed in'
                          : isRegister
                            ? 'Create account'
                            : 'Sign in'}
                    </span>
                    {!loading && status !== 'success' && (
                      <svg className="pk-arrow" viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M4 10h11M11 5l5 5-5 5" />
                      </svg>
                    )}
                  </button>

                  {!isRegister && (
                    <p className="pk-demo">
                      Trying it out?{' '}
                      <button type="button" className="pk-link" onClick={useDemo}>
                        Fill in the demo account
                      </button>
                    </p>
                  )}
                </form>
              </>
            )}

            <div className="pk-perf" aria-hidden="true" />
            <div className="pk-barcode" aria-hidden="true">
              <svg viewBox={`0 0 ${barcode.width} 40`} preserveAspectRatio="none">
                {barcode.bars.map((b, i) => (
                  <rect key={i} x={b.x} y="0" width={b.w} height="40" />
                ))}
              </svg>
              <div className="pk-barcode-meta">
                <span>{barcode.code}</span>
                <span>Windsor, ON</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="pk-foot">Team PortKey prototype for Aerrand. Sample data only.</footer>
    </div>
  );
}
