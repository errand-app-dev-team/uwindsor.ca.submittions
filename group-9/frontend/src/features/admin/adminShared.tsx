import { useEffect, useState } from 'react';
import { Chip, Modal, money } from '../dashboard/ui';
import { AdminBusiness, AdminWalletTransaction, WalletKind, adjustWallet, refundCharge } from './adminApi';

// Pieces shared by the admin Wallets page and the business page.

export const BUSINESS_STATUS: Record<AdminBusiness['status'], { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }> = {
  approved: { label: 'Approved', tone: 'good' },
  pending: { label: 'Pending', tone: 'warn' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  suspended: { label: 'Suspended', tone: 'bad' },
};

export const TRANSACTION_TYPE: Record<WalletKind, { label: string; tone: 'good' | 'brand' | 'warn' | 'neutral' }> = {
  topup: { label: 'Top-up', tone: 'good' },
  charge: { label: 'Charge', tone: 'brand' },
  refund: { label: 'Refund', tone: 'good' },
  adjustment: { label: 'Adjustment', tone: 'warn' },
};

/** A transaction type's label and colour; unknown types still show instead of breaking the page. */
export const transactionType = (type: string) => TRANSACTION_TYPE[type as WalletKind] ?? { label: type, tone: 'neutral' as const };

export function StatusChip({ status }: { status: AdminBusiness['status'] }) {
  const s = BUSINESS_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <Chip tone={s.tone}>{s.label}</Chip>;
}

/** A round avatar with the business's initials and a colour that stays the same for each business. */
export function BusinessAvatar({ name, size = 38 }: { name: string; size?: number }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span className="adm-avatar" style={{ width: size, height: size, background: `linear-gradient(140deg, hsl(${(hash % 60) + 240} 65% 32%), hsl(${(hash % 60) + 255} 80% 60%))` }} aria-hidden="true">
      {letters || '?'}
    </span>
  );
}

/** "Showing 21–40 of 143" with previous / next and page numbers. */
export function Pager({ page, pages, total, pageSize, onPage, noun = 'results' }: { page: number; pages: number; total: number; pageSize: number; onPage: (page: number) => void; noun?: string }) {
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  // A few page numbers around the current one, plus the first and last.
  const numbers = Array.from(new Set([1, page - 1, page, page + 1, pages])).filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return (
    <nav className="adm-pager" aria-label="Pages">
      <span className="db-muted">
        Showing {from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()} {noun}
      </span>
      {pages > 1 && (
        <div className="adm-pager-buttons">
          <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page">
            ‹
          </button>
          {numbers.map((n, i) => (
            <span key={n} className="adm-pager-num">
              {i > 0 && n - numbers[i - 1] > 1 && <span className="adm-pager-gap">…</span>}
              <button type="button" aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)}>
                {n}
              </button>
            </span>
          ))}
          <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Next page">
            ›
          </button>
        </div>
      )}
    </nav>
  );
}

/** A search box that waits until typing stops before searching. */
export function useDebounced<T>(value: T, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export interface WalletOwner {
  businessId: string;
  business: string;
  live: number;
  test: number;
}

export function AdjustModal({ owner, onClose, onDone }: { owner: WalletOwner; onClose: () => void; onDone: (text: string) => void }) {
  const [environment, setEnvironment] = useState<'live' | 'test'>('live');
  const [direction, setDirection] = useState<'add' | 'remove'>('add');
  const [amount, setAmount] = useState('25');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const value = Number(amount);
  const current = owner[environment];
  const after = current + (direction === 'add' ? value : -value);
  const valid = value > 0 && value <= 5000 && reason.trim().length >= 3 && after >= 0;

  async function save() {
    setBusy(true);
    setError('');
    try {
      await adjustWallet(owner.businessId, environment, direction === 'add' ? value : -value, reason.trim());
      onDone(`${direction === 'add' ? 'Added' : 'Removed'} ${money(value)} ${direction === 'add' ? 'to' : 'from'} ${owner.business}’s ${environment} wallet.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the balance.');
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Adjust ${owner.business}’s wallet`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="db-btn db-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="db-btn db-btn--primary" disabled={!valid || busy} onClick={save}>
            {busy ? 'Saving…' : direction === 'add' ? `Add ${money(value || 0)}` : `Remove ${money(value || 0)}`}
          </button>
        </>
      }
    >
      <div className="db-form">
        <div className="adm-adjust-row">
          <div className="db-tabs" role="radiogroup" aria-label="Wallet">
            {(['live', 'test'] as const).map((env) => (
              <button key={env} type="button" role="radio" aria-checked={environment === env} onClick={() => setEnvironment(env)}>
                {env === 'live' ? 'Live' : 'Test'}
              </button>
            ))}
          </div>
          <div className="db-tabs" role="radiogroup" aria-label="Add or remove">
            {(['add', 'remove'] as const).map((d) => (
              <button key={d} type="button" role="radio" aria-checked={direction === d} onClick={() => setDirection(d)}>
                {d === 'add' ? 'Add credit' : 'Remove credit'}
              </button>
            ))}
          </div>
        </div>
        <label>
          <span>Amount (CAD)</span>
          <input id="adjust-amount" type="number" min="1" max="5000" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          <span>Reason (the business sees this)</span>
          <input id="adjust-reason" value={reason} maxLength={200} placeholder="Goodwill credit for a late delivery" onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="adm-balance-preview" aria-live="polite">
          <span>{money(current)}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
          <strong className={after < 0 ? 'is-bad' : ''}>{Number.isFinite(after) ? money(after) : '—'}</strong>
        </div>
        {after < 0 && <p className="db-error">The {environment} wallet only has {money(current)}.</p>}
        {error && <p className="db-error">{error}</p>}
      </div>
    </Modal>
  );
}

export function RefundModal({ transaction: t, onClose, onDone }: { transaction: AdminWalletTransaction; onClose: () => void; onDone: (text: string) => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function refund() {
    setBusy(true);
    setError('');
    try {
      const { refunds } = await refundCharge(t.id, reason.trim() || 'Refunded by Aerrand');
      onDone(`Refunded ${money(refunds.reduce((sum, r) => sum + r.amount, 0))} to ${t.business}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not refund.');
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Refund ${t.reference ?? 'this delivery'}?`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="db-btn db-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="db-btn db-btn--primary" disabled={busy} onClick={refund}>
            {busy ? 'Refunding…' : `Refund ${money(-t.amount)}`}
          </button>
        </>
      }
    >
      <div className="db-form">
        <p className="db-muted">
          The charge goes back to {t.business}’s {t.environment} wallet. The delivery itself isn’t cancelled. Each stop can only be refunded once.
        </p>
        <label>
          <span>Reason (the business sees this)</span>
          <input id="refund-reason" value={reason} maxLength={120} placeholder="Item arrived damaged" onChange={(e) => setReason(e.target.value)} />
        </label>
        {error && <p className="db-error">{error}</p>}
      </div>
    </Modal>
  );
}
