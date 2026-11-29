import { useEffect, useMemo, useRef, useState } from 'react';
import { loadStripe, Stripe, StripeCardNumberElementChangeEvent } from '@stripe/stripe-js';
import { CardCvcElement, CardExpiryElement, CardNumberElement, Elements, useElements, useStripe } from '@stripe/react-stripe-js';
import { StartedTopUp, TopUp, cancelTopUp, confirmTopUp, getTopUp, logTopUp, startTopUp } from './dashboardApi';
import { Environment } from './types';
import { Modal, money } from './ui';

/*
  Top up the wallet by card (Stripe).

    choose      pick the wallet and the amount
    pay         Stripe's card fields + a 5-minute countdown (the server decides when it expires)
    processing  the card was sent; we wait for the server to confirm it with Stripe
    paid        success: the money is in the wallet
    expired     the 5 minutes ran out, nothing was charged

  The card number goes from Stripe's fields straight to Stripe. Our page never sees it, and the
  money is only added after our server checks the payment with Stripe.
*/

const AMOUNTS = [25, 50, 100, 250];
type Step = 'choose' | 'pay' | 'paid' | 'expired' | 'cancelled';

// One Stripe.js per publishable key, loaded the first time it's needed.
const stripes = new Map<string, Promise<Stripe | null>>();
function stripeFor(key: string) {
  if (!stripes.has(key)) stripes.set(key, loadStripe(key));
  return stripes.get(key)!;
}

export default function TopUpModal({
  defaultEnvironment,
  min,
  max,
  onClose,
  onChanged,
}: {
  defaultEnvironment: Environment;
  min: number;
  max: number;
  onClose: () => void;
  onChanged: () => void; // a top-up was paid (or its status changed): reload the wallet
}) {
  const [step, setStep] = useState<Step>('choose');
  const [environment, setEnvironment] = useState<Environment>(defaultEnvironment);
  const [amount, setAmount] = useState(50);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [started, setStarted] = useState<Extract<StartedTopUp, { mode: 'card' }> | null>(null);
  const [result, setResult] = useState<TopUp | null>(null);
  const [locked, setLocked] = useState(false); // the card was sent: the window can't be closed until we know

  const value = custom ? Number(custom) : amount;
  const valid = Number.isFinite(value) && value >= min && value <= max;

  async function begin() {
    setBusy(true);
    setError('');
    try {
      const s = await startTopUp(value, environment);
      if (s.mode === 'test') {
        window.location.assign(s.checkoutUrl); // no Stripe keys yet: the fake payment page
        return;
      }
      setStarted(s);
      setStep('pay');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the payment.');
    } finally {
      setBusy(false);
    }
  }

  function finish(topUp: TopUp) {
    setResult(topUp);
    setStep(topUp.status === 'paid' ? 'paid' : topUp.status === 'expired' ? 'expired' : 'cancelled');
    onChanged();
  }

  function close() {
    // Leaving an open payment cancels it at Stripe, so it can't be paid later by mistake.
    if (step === 'pay' && started) {
      cancelTopUp(started.topUp.id)
        .then(onChanged)
        .catch(() => undefined);
    }
    onClose();
  }

  function again() {
    setStarted(null);
    setResult(null);
    setError('');
    setStep('choose');
  }

  const titles: Record<Step, string> = {
    choose: 'Top up your wallet',
    pay: 'Pay by card',
    paid: 'Payment received',
    expired: 'Payment timed out',
    cancelled: 'Payment cancelled',
  };

  return (
    <Modal title={titles[step]} onClose={close} dismissable={!locked}>
      <div className="tu" key={step}>
        {step === 'choose' && (
          <div className="tu-choose">
            <div className="db-tabs tu-envs" role="radiogroup" aria-label="Which wallet">
              {(['live', 'test'] as const).map((env) => (
                <button key={env} type="button" role="radio" aria-checked={environment === env} onClick={() => setEnvironment(env)}>
                  {env === 'live' ? 'Live wallet' : 'Test wallet'}
                </button>
              ))}
            </div>
            <div className="tu-amounts" role="radiogroup" aria-label="Amount">
              {AMOUNTS.map((a) => (
                <button
                  key={a}
                  type="button"
                  role="radio"
                  aria-checked={!custom && amount === a}
                  onClick={() => {
                    setAmount(a);
                    setCustom('');
                  }}
                >
                  ${a}
                </button>
              ))}
            </div>
            <label className="tu-custom">
              <span>Or another amount</span>
              <span className="tu-custom-box">
                <i>$</i>
                <input inputMode="decimal" placeholder={`${min} to ${max}`} value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ''))} />
                <i>CAD</i>
              </span>
            </label>
            {custom && !valid && (
              <p className="db-error">
                Top up between {money(min)} and {money(max)}.
              </p>
            )}
            <p className="tu-note">You’ll have 5 minutes to pay by credit or debit card. Card details go straight to Stripe and never reach Aerrand.</p>
            {error && <p className="db-error">{error}</p>}
            <button type="button" className="db-btn db-btn--primary tu-main" disabled={!valid || busy} onClick={begin}>
              {busy ? <span className="tu-dots">Starting</span> : `Continue · ${valid ? money(value) : '—'}`}
            </button>
          </div>
        )}

        {step === 'pay' && started && (
          <Elements stripe={stripeFor(started.publishableKey)} options={{ fonts: [{ cssSrc: 'https://fonts.googleapis.com/css2?family=Inter:wght@500&display=swap' }] }}>
            <PayStep
              started={started}
              testKeys={started.publishableKey.startsWith('pk_test')}
              onLock={setLocked}
              onDone={(t) => {
                setLocked(false);
                finish(t);
              }}
            />
          </Elements>
        )}

        {step === 'paid' && result && <PaidStep topUp={result} onDone={onClose} />}

        {(step === 'expired' || step === 'cancelled') && (
          <div className="tu-state">
            <span className={`tu-icon ${step === 'expired' ? 'is-time' : 'is-off'}`} aria-hidden="true">
              {step === 'expired' ? (
                <svg viewBox="0 0 24 24">
                  <path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              )}
            </span>
            <h3>{step === 'expired' ? 'The 5 minutes ran out' : 'Payment cancelled'}</h3>
            <p className="db-muted">Nothing was charged to your card. You can start a new top-up whenever you’re ready.</p>
            <div className="tu-actions">
              <button type="button" className="db-btn db-btn--ghost" onClick={onClose}>
                Close
              </button>
              <button type="button" className="db-btn db-btn--primary" onClick={again}>
                Start again
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------------- The card form with the countdown ---------------- */

const FIELD_STYLE = {
  base: { fontSize: '16px', fontFamily: 'Inter, system-ui, sans-serif', color: '#1d1640', '::placeholder': { color: '#a6a1c2' } },
  invalid: { color: '#d64545' },
};

function PayStep({
  started,
  testKeys,
  onLock,
  onDone,
}: {
  started: Extract<StartedTopUp, { mode: 'card' }>;
  testKeys: boolean;
  onLock: (locked: boolean) => void;
  onDone: (t: TopUp) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const { topUp, clientSecret } = started;
  const [brand, setBrand] = useState('unknown');
  const [complete, setComplete] = useState({ number: false, expiry: false, cvc: false });
  const [focused, setFocused] = useState<'number' | 'expiry' | 'cvc' | null>(null);
  const [error, setError] = useState(topUp.failureReason ?? '');
  const [paying, setPaying] = useState(false);
  const [confirming, setConfirming] = useState(false); // waiting for our server to check with Stripe
  const [sent, setSent] = useState(false); // Stripe accepted the card: never send it again, only check
  const remaining = useCountdown(topUp.expiresAt);
  const checking = useRef(false);
  const opened = useRef(false);
  const fields = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (opened.current) return; // React runs effects twice in development: log it once
    opened.current = true;
    logTopUp(topUp.id, 'form_opened');
  }, [topUp.id]);

  /** Shake the card fields without re-creating them (re-creating would wipe what was typed). */
  function shake() {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    fields.current?.animate(
      [{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(7px)' }, { transform: 'translateX(-5px)' }, { transform: 'none' }],
      { duration: 420, easing: 'ease' },
    );
  }

  // Time's up: ask the server (it expires the payment and cancels it at Stripe, unless it was just paid).
  useEffect(() => {
    if (remaining > 0 || paying || checking.current) return;
    checking.current = true;
    getTopUp(topUp.id)
      .then(onDone)
      .catch(() => onDone({ ...topUp, status: 'expired' }));
  }, [remaining, paying, topUp, onDone]);

  async function pay() {
    if (sent) return checkWithServer(); // the card was already accepted: just check again
    const card = elements?.getElement(CardNumberElement);
    if (!stripe || !card) return;
    setPaying(true);
    onLock(true);
    setError('');
    logTopUp(topUp.id, 'card_submitted', brand !== 'unknown' ? brand : '');
    const { error: failure } = await stripe.confirmCardPayment(clientSecret, { payment_method: { card } });

    // "payment_intent_unexpected_state": this payment was already completed (e.g. paid in another try).
    if (failure && failure.code !== 'payment_intent_unexpected_state') {
      setPaying(false);
      onLock(false);
      shake();
      setError(failure.message ?? 'The card was declined.');
      if (failure.type === 'card_error') confirmTopUp(topUp.id).catch(() => undefined); // the server logs the bank's reason
      else logTopUp(topUp.id, 'card_error', failure.message ?? failure.type);
      return;
    }
    setSent(true);
    await checkWithServer();
  }

  /** The card went through at Stripe. Our server now checks it with Stripe and adds the money (once). */
  async function checkWithServer() {
    setPaying(true);
    onLock(true);
    setError('');
    setConfirming(true);
    try {
      let t = await confirmTopUp(topUp.id);
      for (let i = 0; i < 15 && t.status !== 'paid'; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        t = await getTopUp(topUp.id);
      }
      if (t.status === 'paid' || t.status === 'expired' || t.status === 'cancelled') onDone(t);
      else stillWaiting('Your bank is still confirming. Press “Check payment” in a moment: you won’t be charged twice.');
    } catch {
      stillWaiting('Your card was accepted, but we couldn’t confirm it yet. Press “Check payment”: you won’t be charged twice.');
    }
  }

  function stillWaiting(message: string) {
    setConfirming(false);
    setPaying(false);
    onLock(false);
    setError(message);
  }

  const ready = complete.number && complete.expiry && complete.cvc;
  const total = 5 * 60;
  const urgent = remaining <= 60;

  return (
    <div className="tu-pay">
      {confirming && (
        <div className="tu-overlay" role="status">
          <span className="tu-spinner" aria-hidden="true" />
          <h3>Confirming with your bank…</h3>
          <p className="db-muted">This usually takes a few seconds. Please keep this window open.</p>
        </div>
      )}
      <div className="tu-pay-top">
        <div className={`tu-card tu-card--${brand}`} aria-hidden="true">
          <div className="tu-card-shine" />
          <div className="tu-card-row">
            <span className="tu-chip" />
            <span className="tu-brand">{BRAND_NAMES[brand] ?? ''}</span>
          </div>
          <div className={`tu-card-number${focused === 'number' ? ' is-focus' : ''}`}>•••• •••• •••• ••••</div>
          <div className="tu-card-row">
            <span>
              <small>Top-up</small>
              {money(topUp.amount)}
            </span>
            <span>
              <small>Wallet</small>
              {topUp.environment === 'live' ? 'Live' : 'Test'}
            </span>
          </div>
        </div>
        <Countdown remaining={remaining} total={total} urgent={urgent} />
      </div>

      <div className={`tu-fields${sent ? ' is-sent' : ''}`} ref={fields}>
        <label className={`tu-field${focused === 'number' ? ' is-focus' : ''}${complete.number ? ' is-done' : ''}`}>
          <span>Card number</span>
          <CardNumberElement
            options={{ style: FIELD_STYLE, showIcon: true, disabled: paying }}
            onFocus={() => setFocused('number')}
            onBlur={() => setFocused(null)}
            onChange={(e: StripeCardNumberElementChangeEvent) => {
              setBrand(e.brand);
              setComplete((c) => ({ ...c, number: e.complete }));
              if (e.error) setError(e.error.message);
              else if (error && !paying) setError('');
            }}
          />
        </label>
        <div className="tu-field-row">
          <label className={`tu-field${focused === 'expiry' ? ' is-focus' : ''}${complete.expiry ? ' is-done' : ''}`}>
            <span>Expiry</span>
            <CardExpiryElement
              options={{ style: FIELD_STYLE, disabled: paying }}
              onFocus={() => setFocused('expiry')}
              onBlur={() => setFocused(null)}
              onChange={(e) => setComplete((c) => ({ ...c, expiry: e.complete }))}
            />
          </label>
          <label className={`tu-field${focused === 'cvc' ? ' is-focus' : ''}${complete.cvc ? ' is-done' : ''}`}>
            <span>CVC</span>
            <CardCvcElement
              options={{ style: FIELD_STYLE, disabled: paying }}
              onFocus={() => setFocused('cvc')}
              onBlur={() => setFocused(null)}
              onChange={(e) => setComplete((c) => ({ ...c, cvc: e.complete }))}
            />
          </label>
        </div>
      </div>

      {error && (
        <p className="db-error tu-error" role="alert">
          {error}
        </p>
      )}

      <button
        type="button"
        className="db-btn db-btn--primary tu-main"
        disabled={paying || !stripe || (!sent && (!ready || remaining <= 0))}
        onClick={pay}
      >
        {paying ? <span className="tu-dots">{sent ? 'Checking' : 'Paying'}</span> : sent ? 'Check payment' : `Pay ${money(topUp.amount)}`}
      </button>

      <p className="tu-secure">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 10V8a6 6 0 0 1 12 0v2M5 10h14v11H5z" />
        </svg>
        Secured by Stripe. Aerrand never sees your card number.
      </p>
      {testKeys && (
        <p className="tu-test">
          Test mode: use card <code>4242 4242 4242 4242</code>, any future date and any CVC. <code>4000 0000 0000 9995</code> is declined,{' '}
          <code>4000 0025 0000 3155</code> asks for 3-D Secure.
        </p>
      )}
    </div>
  );
}

const BRAND_NAMES: Record<string, string> = {
  visa: 'VISA',
  mastercard: 'mastercard',
  amex: 'AMEX',
  discover: 'DISCOVER',
  jcb: 'JCB',
  unionpay: 'UnionPay',
  diners: 'Diners Club',
};

/** Seconds left until `expiresAt` (from the server), updated 4 times a second. */
function useCountdown(expiresAt: string | null) {
  const end = useMemo(() => (expiresAt ? new Date(expiresAt).getTime() : Date.now() + 300000), [expiresAt]);
  const [left, setLeft] = useState(() => Math.max(0, Math.round((end - Date.now()) / 1000)));
  useEffect(() => {
    const timer = window.setInterval(() => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000))), 250);
    return () => window.clearInterval(timer);
  }, [end]);
  return left;
}

function Countdown({ remaining, total, urgent }: { remaining: number; total: number; urgent: boolean }) {
  const r = 26;
  const length = 2 * Math.PI * r;
  const share = Math.min(1, remaining / total);
  const minutes = Math.floor(remaining / 60);
  const seconds = String(remaining % 60).padStart(2, '0');
  return (
    <div className={`tu-timer${urgent ? ' is-urgent' : ''}`} role="timer" aria-label={`${minutes} minutes ${seconds} seconds left to pay`}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r={r} className="tu-timer-track" />
        <circle cx="32" cy="32" r={r} className="tu-timer-left" strokeDasharray={length} strokeDashoffset={length * (1 - share)} />
      </svg>
      <span>
        <strong>
          {minutes}:{seconds}
        </strong>
        <small>left</small>
      </span>
    </div>
  );
}

/* ---------------- Success ---------------- */

function PaidStep({ topUp, onDone }: { topUp: TopUp; onDone: () => void }) {
  const shown = useCountUp(topUp.amount);
  return (
    <div className="tu-state tu-paid">
      <span className="tu-check" aria-hidden="true">
        <svg viewBox="0 0 52 52">
          <circle cx="26" cy="26" r="24" />
          <path d="M15 27l7 7 15-16" />
        </svg>
      </span>
      <h3 className="tu-amount">+{money(shown)}</h3>
      <p>
        Added to your <strong>{topUp.environment}</strong> wallet{topUp.card ? ` with ${topUp.card}` : ''}.
      </p>
      <p className="db-muted">A receipt is on its way to your email.</p>
      <button type="button" className="db-btn db-btn--primary tu-main" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

/** Counts from 0 up to `to` in about a second (skipped when the user prefers less motion). */
function useCountUp(to: number) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setValue(to);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 900);
      setValue(to * (1 - Math.pow(1 - t, 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return value;
}
