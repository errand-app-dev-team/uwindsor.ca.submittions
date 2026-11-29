import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BUSINESS_TYPES, LINKEDIN_RE, VOLUMES, VerificationInput, submitVerification } from '../../verification/verificationApi';
import { useDashboard } from '../DashboardLayout';
import { art } from '../../../pages/landing/media';
import { PageHeader, clock, useToast } from '../ui';

const STEPS = ['Tell us about your business', 'We review it', 'API unlocked'];

export default function VerificationPage() {
  const { user, verification, verificationStatus } = useDashboard();
  const toast = useToast();
  const [editing, setEditing] = useState(false);

  const status = verificationStatus;
  const showForm = status === 'not_submitted' || editing;
  const stepIndex = status === 'approved' ? 2 : status === 'not_submitted' ? 0 : 1;

  useEffect(() => {
    if (status === 'pending' || status === 'approved') setEditing(false);
  }, [status]);

  return (
    <>
      <PageHeader
        title="Business verification"
        description="Aerrand checks every business before it can book deliveries through the API. We don’t need documents, just a few details and your LinkedIn profile."
      />

      <ol className="vf-steps" aria-label="Verification progress">
        {STEPS.map((s, i) => (
          <li key={s} className={i < stepIndex || status === 'approved' ? 'is-done' : i === stepIndex ? 'is-now' : ''}>
            <span className="vf-step-dot" aria-hidden="true">
              {i + 1}
            </span>
            <span>{s}</span>
          </li>
        ))}
      </ol>

      {!showForm && (
        <StatusCard
          status={status}
          message={verification?.messageToBusiness ?? null}
          updatedAt={verification?.updatedAt ?? new Date().toISOString()}
          onEdit={() => setEditing(true)}
        />
      )}

      {showForm && (
        <VerificationForm
          initial={
            verification
              ? { business: verification.business, applicant: verification.applicant, confirmed: false }
              : {
                  business: { name: user.business, website: '', type: '', city: '', monthlyVolume: '', description: '' },
                  applicant: { name: user.name, title: '', linkedinUrl: '', email: user.email, phone: '' },
                  confirmed: false,
                }
          }
          resubmitting={Boolean(verification)}
          note={status === 'more_info' || status === 'rejected' ? verification?.messageToBusiness ?? null : null}
          onCancel={verification ? () => setEditing(false) : undefined}
          onSubmitted={() => {
            setEditing(false);
            toast(verification ? 'Details updated and sent for review' : 'Sent for review');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}

      {!showForm && verification && <Summary input={verification} />}
    </>
  );
}

/* ---------------- Status card ---------------- */

function StatusCard({ status, message, updatedAt, onEdit }: { status: string; message: string | null; updatedAt: string; onEdit: () => void }) {
  if (status === 'approved') {
    return (
      <section className="db-card vf-status vf-status--approved">
        <img src={art('shield')} alt="" width={72} height={72} />
        <div>
          <h2>Your business is approved</h2>
          <p>API keys, webhooks and logs are now unlocked. Start with a test key so you can try everything without real drivers or charges.</p>
          <div className="vf-actions">
            <Link to="/dashboard/api-keys" className="db-btn db-btn--primary">
              Create a test key
            </Link>
            <Link to="/dashboard/docs" className="db-btn db-btn--ghost">
              Read the quickstart
            </Link>
          </div>
        </div>
      </section>
    );
  }
  if (status === 'pending') {
    return (
      <section className="db-card vf-status vf-status--pending">
        <img src={art('stopwatch')} alt="" width={72} height={72} />
        <div>
          <h2>We’re reviewing your request</h2>
          <p>Sent {clock(updatedAt)}. Our team usually replies within 1–2 business days. You’ll get an email, and this page updates on its own.</p>
          <div className="vf-actions">
            <button type="button" className="db-btn db-btn--ghost" onClick={onEdit}>
              Edit details
            </button>
          </div>
        </div>
      </section>
    );
  }
  const rejected = status === 'rejected';
  return (
    <section className={`db-card vf-status vf-status--${rejected ? 'rejected' : 'info'}`}>
      <img src={art(rejected ? 'locked' : 'bell')} alt="" width={72} height={72} />
      <div>
        <h2>{rejected ? 'We couldn’t verify your business' : 'We need a little more information'}</h2>
        {message && (
          <blockquote className="vf-message">
            <span>Message from the Aerrand team</span>
            {message}
          </blockquote>
        )}
        <div className="vf-actions">
          <button type="button" className="db-btn db-btn--primary" onClick={onEdit}>
            {rejected ? 'Update and resubmit' : 'Update your details'}
          </button>
          <span className="db-muted db-small">Questions? Email operations@aerrand.com</span>
        </div>
      </div>
    </section>
  );
}

/* ---------------- Read-only summary ---------------- */

function Summary({ input }: { input: Pick<VerificationInput, 'business' | 'applicant'> }) {
  const b = input.business;
  const a = input.applicant;
  return (
    <div className="vf-summary">
      <section className="db-card">
        <div className="db-card-head">
          <h2>Business</h2>
        </div>
        <dl className="db-dl">
          <div>
            <dt>Name</dt>
            <dd>{b.name}</dd>
          </div>
          <div>
            <dt>Website</dt>
            <dd>{b.website || 'None'}</dd>
          </div>
          <div>
            <dt>Type</dt>
            <dd>{b.type}</dd>
          </div>
          <div>
            <dt>Location</dt>
            <dd>{b.city}</dd>
          </div>
          <div>
            <dt>Deliveries</dt>
            <dd>{b.monthlyVolume}</dd>
          </div>
          <div>
            <dt>How you’ll use it</dt>
            <dd>{b.description}</dd>
          </div>
        </dl>
      </section>
      <section className="db-card">
        <div className="db-card-head">
          <h2>You</h2>
        </div>
        <dl className="db-dl">
          <div>
            <dt>Name</dt>
            <dd>{a.name}</dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd>{a.title}</dd>
          </div>
          <div>
            <dt>Work email</dt>
            <dd>{a.email}</dd>
          </div>
          <div>
            <dt>LinkedIn</dt>
            <dd>
              <a href={a.linkedinUrl} target="_blank" rel="noreferrer" className="db-link">
                {a.linkedinUrl.replace(/^https:\/\/(www\.)?/, '')}
              </a>
            </dd>
          </div>
          {a.phone && (
            <div>
              <dt>Phone</dt>
              <dd>{a.phone}</dd>
            </div>
          )}
        </dl>
      </section>
    </div>
  );
}

/* ---------------- Form ---------------- */

type Errors = Partial<Record<'name' | 'type' | 'city' | 'monthlyVolume' | 'description' | 'title' | 'linkedinUrl' | 'website' | 'confirmed', string>>;

function VerificationForm({
  initial,
  resubmitting,
  note,
  onCancel,
  onSubmitted,
}: {
  initial: VerificationInput;
  resubmitting: boolean;
  note: string | null;
  onCancel?: () => void;
  onSubmitted: () => void;
}) {
  const [form, setForm] = useState<VerificationInput>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  // Editing a field clears its old error, so fixed fields don't stay red.
  const clearErr = (k: string) => setErrors((e) => (k in e ? { ...e, [k]: undefined } : e));
  const setB = (k: keyof VerificationInput['business'], v: string) => {
    setForm((f) => ({ ...f, business: { ...f.business, [k]: v } }));
    clearErr(k);
  };
  const setA = (k: keyof VerificationInput['applicant'], v: string) => {
    setForm((f) => ({ ...f, applicant: { ...f.applicant, [k]: v } }));
    clearErr(k);
  };

  function validate(): Errors {
    const e: Errors = {};
    const b = form.business;
    const a = form.applicant;
    if (b.name.trim().length < 2) e.name = 'Enter your business name.';
    if (b.website && !/^https?:\/\/[^\s.]+\.[^\s]+/i.test(b.website.trim())) e.website = 'Enter a full link, like https://your-store.com';
    if (!b.type) e.type = 'Choose the closest match.';
    if (b.city.trim().length < 2) e.city = 'Enter the city you deliver in.';
    if (!b.monthlyVolume) e.monthlyVolume = 'Pick a rough estimate.';
    if (b.description.trim().length < 20) e.description = 'Tell us a bit more (at least 20 characters).';
    if (a.title.trim().length < 2) e.title = 'Enter your role at the business.';
    if (!LINKEDIN_RE.test(a.linkedinUrl.trim())) e.linkedinUrl = 'Use your profile link, like https://www.linkedin.com/in/your-name';
    if (!form.confirmed) e.confirmed = 'Please confirm this.';
    return e;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setFormError('');
    const e = validate();
    setErrors(e);
    if (Object.values(e).some(Boolean)) {
      const first = document.querySelector<HTMLElement>('[aria-invalid="true"]');
      first?.focus();
      return;
    }
    setBusy(true);
    try {
      await submitVerification(form);
      onSubmitted();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not send your request. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const err = (k: keyof Errors) =>
    errors[k] ? (
      <small className="vf-error" id={`vf-${k}-err`}>
        {errors[k]}
      </small>
    ) : null;
  const inv = (k: keyof Errors) => ({ 'aria-invalid': Boolean(errors[k]), 'aria-describedby': errors[k] ? `vf-${k}-err` : undefined });
  const linkedinOk = LINKEDIN_RE.test(form.applicant.linkedinUrl.trim());

  return (
    <form className="vf-form" onSubmit={submit} noValidate>
      {note && (
        <blockquote className="vf-message">
          <span>Message from the Aerrand team</span>
          {note}
        </blockquote>
      )}

      <section className="db-card vf-section">
        <div className="vf-section-head">
          <h2>Your business</h2>
          <p>What you sell and how delivery fits in.</p>
        </div>
        <div className="vf-grid">
          <label className="db-field">
            <span>Business name</span>
            <input id="vf-name" value={form.business.name} onChange={(e) => setB('name', e.target.value)} {...inv('name')} />
            {err('name')}
          </label>
          <label className="db-field">
            <span>
              Website <em>optional</em>
            </span>
            <input id="vf-website" type="url" inputMode="url" placeholder="https://your-store.com" value={form.business.website} onChange={(e) => setB('website', e.target.value)} {...inv('website')} />
            {err('website') ?? <small>Helps us match your work email to your business.</small>}
          </label>
          <label className="db-field">
            <span>Type of business</span>
            <select id="vf-type" value={form.business.type} onChange={(e) => setB('type', e.target.value)} {...inv('type')}>
              <option value="">Choose one</option>
              {BUSINESS_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            {err('type')}
          </label>
          <label className="db-field">
            <span>City you deliver in</span>
            <input id="vf-city" placeholder="Windsor, ON" value={form.business.city} onChange={(e) => setB('city', e.target.value)} {...inv('city')} />
            {err('city')}
          </label>
          <label className="db-field">
            <span>Expected deliveries</span>
            <select id="vf-volume" value={form.business.monthlyVolume} onChange={(e) => setB('monthlyVolume', e.target.value)} {...inv('monthlyVolume')}>
              <option value="">Choose one</option>
              {VOLUMES.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            {err('monthlyVolume')}
          </label>
          <label className="db-field vf-wide">
            <span>How will you use Aerrand?</span>
            <textarea
              id="vf-desc"
              rows={3}
              maxLength={500}
              placeholder="For example: we sell used furniture online and want buyers to get same-day delivery after checkout."
              value={form.business.description}
              onChange={(e) => setB('description', e.target.value)}
              {...inv('description')}
            />
            {err('description') ?? <small>{form.business.description.length}/500</small>}
          </label>
        </div>
      </section>

      <section className="db-card vf-section">
        <div className="vf-section-head">
          <h2>About you</h2>
          <p>We use your LinkedIn profile to confirm you work at this business. We only look at your public profile.</p>
        </div>
        <div className="vf-grid">
          <label className="db-field">
            <span>Full name</span>
            <input id="vf-person" value={form.applicant.name} onChange={(e) => setA('name', e.target.value)} />
          </label>
          <label className="db-field">
            <span>Your role</span>
            <input id="vf-title" placeholder="Founder, Operations Manager…" value={form.applicant.title} onChange={(e) => setA('title', e.target.value)} {...inv('title')} />
            {err('title')}
          </label>
          <label className="db-field vf-wide">
            <span>LinkedIn profile link</span>
            <div className={`vf-linkedin${linkedinOk ? ' is-ok' : ''}`}>
              <span className="vf-in" aria-hidden="true">
                in
              </span>
              <input
                id="vf-linkedin"
                type="url"
                inputMode="url"
                placeholder="https://www.linkedin.com/in/your-name"
                value={form.applicant.linkedinUrl}
                onChange={(e) => setA('linkedinUrl', e.target.value)}
                {...inv('linkedinUrl')}
              />
              {linkedinOk && (
                <a href={form.applicant.linkedinUrl.trim()} target="_blank" rel="noreferrer" className="vf-open">
                  Open
                </a>
              )}
            </div>
            {err('linkedinUrl') ?? <small>Make sure your current role at this business is on your profile.</small>}
          </label>
          <label className="db-field">
            <span>Work email</span>
            <input id="vf-email" value={form.applicant.email} readOnly aria-readonly="true" />
            <small>The email you signed up with.</small>
          </label>
          <label className="db-field">
            <span>
              Phone <em>optional</em>
            </span>
            <input id="vf-phone" type="tel" inputMode="tel" placeholder="519-555-0100" value={form.applicant.phone} onChange={(e) => setA('phone', e.target.value)} />
          </label>
        </div>
      </section>

      <div className="vf-submit">
        <label className="db-check db-check--inline">
          <input id="vf-confirm" type="checkbox" checked={form.confirmed} onChange={(e) => {
              const checked = e.target.checked;
              setForm((f) => ({ ...f, confirmed: checked }));
              clearErr('confirmed');
            }} {...inv('confirmed')} />
          <span>I work at this business and I’m allowed to set up deliveries for it.</span>
        </label>
        {err('confirmed')}
        {formError && (
          <p className="db-form-error" role="alert">
            {formError}
          </p>
        )}
        <div className="vf-actions">
          <button type="submit" className="db-btn db-btn--primary" disabled={busy}>
            {busy ? 'Sending…' : resubmitting ? 'Send updated details' : 'Send for review'}
          </button>
          {onCancel && (
            <button type="button" className="db-btn db-btn--ghost" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
