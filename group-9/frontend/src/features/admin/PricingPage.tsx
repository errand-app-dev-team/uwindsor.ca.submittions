import { useEffect, useState } from 'react';
import { Chip, ErrorBox, Modal, PageHeader, Skeleton, money, timeAgo, useLoad, useToast } from '../dashboard/ui';
import { PricingSetting, getPricing, resetPricing, savePricing } from './adminApi';

// Every number in Aerrand's Pricing Engine Spec v2.0, changeable here without a deploy.
// New prices apply to new quotes only: a quote already given keeps its price.

/** What the admin types: dollars, km and counts as they are; rates as a percentage (0.67 -> "67"). */
const toInput = (s: PricingSetting) => String(s.kind === 'rate' ? +(s.value * 100).toFixed(4) : s.value);
const fromInput = (s: PricingSetting, text: string) => (s.kind === 'rate' ? Number(text) / 100 : Number(text));

function shown(s: PricingSetting, value: number) {
  if (s.kind === 'money') return money(value);
  if (s.kind === 'rate') return `${+(value * 100).toFixed(4)}%`;
  if (s.kind === 'km') return `${value} km`;
  return String(value);
}

export default function PricingPage() {
  const toast = useToast();
  const page = useLoad(getPricing);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  // Fill the boxes with the saved values whenever they load or change.
  useEffect(() => {
    if (page.data) setDrafts(Object.fromEntries(page.data.settings.map((s) => [s.key, toInput(s)])));
  }, [page.data]);

  const settings = page.data?.settings ?? [];
  const edited = settings.filter((s) => drafts[s.key] !== undefined && drafts[s.key] !== toInput(s));
  const invalid = edited.filter((s) => {
    const n = fromInput(s, drafts[s.key]);
    return drafts[s.key].trim() === '' || !Number.isFinite(n) || n < s.min || n > s.max || (s.kind === 'count' && !Number.isInteger(n));
  });

  async function save() {
    setSaving(true);
    setError('');
    try {
      page.setData(await savePricing(Object.fromEntries(edited.map((s) => [s.key, fromInput(s, drafts[s.key])]))));
      toast(`Saved ${edited.length} price${edited.length === 1 ? '' : 's'}. New quotes use them now.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    setSaving(true);
    try {
      page.setData(await resetPricing());
      toast('Back to the launch prices.');
      setConfirmReset(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not reset.', 'bad');
    } finally {
      setSaving(false);
    }
  }

  const groups = [...new Set(settings.map((s) => s.group))];
  const anyChanged = settings.some((s) => s.changed);
  const d = page.data;

  return (
    <>
      <PageHeader
        title="Pricing"
        description="The prices from Aerrand’s Pricing Engine Spec v2.0. Changes apply to new quotes straight away; quotes already given keep their price."
        action={
          anyChanged && (
            <button type="button" className="db-btn db-btn--ghost" onClick={() => setConfirmReset(true)}>
              Reset to launch prices
            </button>
          )
        }
      />
      {page.error && <ErrorBox message={page.error} onRetry={page.reload} />}
      {!d && page.loading && <Skeleton rows={10} />}

      {d && (
        <div className="adm-pricing">
          <div className="adm-pricing-groups">
            {groups.map((group) => (
              <section key={group} className="db-card">
                <div className="db-card-head">
                  <h2>{group}</h2>
                </div>
                <div className="adm-pricing-rows">
                  {settings
                    .filter((s) => s.group === group)
                    .map((s) => {
                      const isEdited = edited.includes(s);
                      const isBad = invalid.includes(s);
                      return (
                        <label key={s.key} className={`adm-pricing-row${isBad ? ' is-bad' : ''}`}>
                          <span className="adm-pricing-label">
                            <strong>
                              {s.label} {s.changed && !isEdited && <Chip tone="warn">Changed</Chip>}
                              {isEdited && <Chip tone="brand">Not saved</Chip>}
                            </strong>
                            <small>
                              {s.help} Launch value: {shown(s, s.default)}.
                            </small>
                          </span>
                          <span className="adm-pricing-input">
                            {s.kind === 'money' && <i>$</i>}
                            <input
                              id={`price-${s.key}`}
                              inputMode="decimal"
                              value={drafts[s.key] ?? ''}
                              aria-invalid={isBad}
                              onChange={(e) => setDrafts((all) => ({ ...all, [s.key]: e.target.value }))}
                            />
                            {s.kind === 'rate' && <i>%</i>}
                            {s.kind === 'km' && <i>km</i>}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </section>
            ))}
          </div>

          <aside className="adm-pricing-side">
            <section className="db-card adm-pricing-example">
              <div className="db-card-head">
                <h2>Worked example</h2>
              </div>
              <p className="db-muted">{d.example.description} (spec section 4.6), with the saved prices.</p>
              <dl>
                {d.example.lines.map((line) => (
                  <div key={line.label}>
                    <dt>{line.label}</dt>
                    <dd>{money(line.amount)}</dd>
                  </div>
                ))}
                <div className="is-sum">
                  <dt>Route price</dt>
                  <dd>{money(d.example.routePrice)}</dd>
                </div>
                <div>
                  <dt>HST</dt>
                  <dd>{money(d.example.hst)}</dd>
                </div>
                <div className="is-total">
                  <dt>Business pays</dt>
                  <dd>{money(d.example.chargeTotal)}</dd>
                </div>
                <div className="is-payout">
                  <dt>Aerrander earns</dt>
                  <dd>{money(d.example.aerranderPayout)}</dd>
                </div>
              </dl>
            </section>

            <section className="db-card adm-pricing-save">
              {edited.length === 0 ? (
                <p className="db-muted">Change a value on the left to save new prices.</p>
              ) : (
                <p>
                  <strong>{edited.length}</strong> unsaved change{edited.length === 1 ? '' : 's'}.
                </p>
              )}
              {invalid.length > 0 && (
                <p className="db-error">
                  {invalid[0].label}: enter {invalid[0].kind === 'count' ? 'a whole number' : 'a number'} from {shown(invalid[0], invalid[0].min)} to{' '}
                  {shown(invalid[0], invalid[0].max)}.
                </p>
              )}
              {error && <p className="db-error">{error}</p>}
              <div className="adm-pricing-buttons">
                <button type="button" className="db-btn db-btn--ghost" disabled={edited.length === 0 || saving} onClick={() => page.data && setDrafts(Object.fromEntries(page.data.settings.map((s) => [s.key, toInput(s)])))}>
                  Undo
                </button>
                <button type="button" className="db-btn db-btn--primary" disabled={edited.length === 0 || invalid.length > 0 || saving} onClick={save}>
                  {saving ? 'Saving…' : 'Save prices'}
                </button>
              </div>
              {d.updatedAt && (
                <small className="db-muted">
                  Last changed by {d.updatedBy} {timeAgo(d.updatedAt).toLowerCase()}.
                </small>
              )}
            </section>
          </aside>
        </div>
      )}

      {confirmReset && (
        <Modal
          title="Go back to the launch prices?"
          onClose={() => setConfirmReset(false)}
          footer={
            <>
              <button type="button" className="db-btn db-btn--ghost" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
              <button type="button" className="db-btn db-btn--primary" disabled={saving} onClick={reset}>
                {saving ? 'Resetting…' : 'Reset prices'}
              </button>
            </>
          }
        >
          <p className="db-muted">Every price goes back to the value in the Pricing Engine Spec v2.0. New quotes use them straight away.</p>
        </Modal>
      )}
    </>
  );
}
