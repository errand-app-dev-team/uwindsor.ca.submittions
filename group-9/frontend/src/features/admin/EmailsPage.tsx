import { useEffect, useState } from 'react';
import { Chip, EmptyState, ErrorBox, PageHeader, Skeleton, clock, useLoad, useToast } from '../dashboard/ui';
import { EmailStatus, EmailTemplate, getEmailPreview, listEmailTemplates, listEmails, sendEmailSample } from './adminApi';
import { Pager } from './adminShared';

// Every email the backend tried to send (backend/emails), and a preview of each email design.

const STATUS: Record<EmailStatus, { label: string; tone: 'good' | 'bad' | 'warn' | 'neutral' | 'brand' }> = {
  sent: { label: 'Sent', tone: 'good' },
  failed: { label: 'Failed', tone: 'bad' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  not_sent: { label: 'Not sent', tone: 'warn' },
  queued: { label: 'Sending', tone: 'brand' },
};

const FILTERS: { id: '' | EmailStatus; label: string }[] = [
  { id: '', label: 'All' },
  { id: 'sent', label: 'Sent' },
  { id: 'failed', label: 'Failed' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'not_sent', label: 'Not sent' },
];

const PAGE_SIZE = 20;

export default function EmailsPage() {
  const [tab, setTab] = useState<'log' | 'templates'>('log');
  return (
    <>
      <PageHeader title="Emails" description="Emails go to businesses when something important happens: sign-up, verification, API keys, wallet changes and problems. Sent through Resend." />
      <div className="db-tabs adm-email-tabs" role="tablist" aria-label="Emails">
        <button type="button" role="tab" aria-selected={tab === 'log'} onClick={() => setTab('log')}>
          Sent log
        </button>
        <button type="button" role="tab" aria-selected={tab === 'templates'} onClick={() => setTab('templates')}>
          Email designs
        </button>
      </div>
      {tab === 'log' ? <SentLog /> : <Templates />}
    </>
  );
}

function SentLog() {
  const [status, setStatus] = useState<'' | EmailStatus>('');
  const [page, setPage] = useState(1);
  const list = useLoad(() => listEmails({ status: status || undefined, page, pageSize: PAGE_SIZE }), [status, page]);
  useEffect(() => setPage(1), [status]);

  // Emails are sent in the background, so refresh while any is still on its way.
  const { reload } = list;
  const waiting = list.data?.rows.some((r) => r.status === 'queued');
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(reload, 2500);
    return () => clearTimeout(timer);
  }, [waiting, reload, list.data]);

  const d = list.data;
  return (
    <>
      {d && <SendingBanner sending={d.sending} from={d.from} testInbox={d.testInbox} />}
      <section className="db-card">
        <div className="db-tabs adm-filter-tabs" role="tablist" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.id || 'all'} type="button" role="tab" aria-selected={status === f.id} onClick={() => setStatus(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
        {!d && list.loading && <Skeleton rows={6} />}
        {d && d.rows.length === 0 && (
          <EmptyState image="inbox" title="No emails yet">
            {status ? 'No email has this status.' : 'Emails show up here as soon as something sends one, like a new sign-up.'}
          </EmptyState>
        )}
        {d && d.rows.length > 0 && (
          <div className={`db-table-wrap${list.loading ? ' is-loading' : ''}`}>
            <table className="db-table adm-email-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Email</th>
                  <th>Business</th>
                  <th>To</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => {
                  const s = STATUS[r.status] ?? { label: r.status, tone: 'neutral' as const };
                  const redirected = r.sentTo && r.sentTo.toLowerCase() !== r.to.toLowerCase();
                  return (
                    <tr key={r.id}>
                      <td className="adm-nowrap">{clock(r.at)}</td>
                      <td>
                        <strong>{r.title}</strong>
                        <span className="adm-sub">{r.subject}</span>
                      </td>
                      <td>{r.business ?? <span className="db-muted">Aerrand team</span>}</td>
                      <td className="adm-email-to">
                        {r.to}
                        {redirected && <span className="adm-sub">went to {r.sentTo}</span>}
                      </td>
                      <td>
                        <Chip tone={s.tone}>{s.label}</Chip>
                        {r.detail && <span className="adm-sub">{r.detail}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {d && <Pager {...d} onPage={setPage} noun="emails" />}
      </section>
    </>
  );
}

function SendingBanner({ sending, from, testInbox }: { sending: boolean; from: string; testInbox: string | null }) {
  if (!sending) {
    return (
      <div className="adm-email-banner is-off" role="status">
        <strong>Email sending is off.</strong> Add RESEND_API_KEY to the backend’s environment. Emails are still logged here as “Not sent”.
      </div>
    );
  }
  return (
    <div className="adm-email-banner" role="status">
      <strong>Sending from {from}.</strong>
      {testInbox ? ` Test mode: every email goes to ${testInbox}, with a note saying who it was for.` : ' Emails go to each business’s own address.'}
    </div>
  );
}

function Templates() {
  const templates = useLoad(listEmailTemplates);
  const [kind, setKind] = useState('');
  const chosen = kind || templates.data?.[0]?.kind || '';

  // Group the list by category: Account, Security, Wallet...
  const groups = new Map<string, EmailTemplate[]>();
  for (const t of templates.data ?? []) groups.set(t.category, [...(groups.get(t.category) ?? []), t]);

  return (
    <div className="adm-email-layout">
      <nav className="db-card adm-email-list" aria-label="Email designs">
        {templates.error && <ErrorBox message={templates.error} onRetry={templates.reload} />}
        {templates.loading && !templates.data && <Skeleton rows={8} />}
        {[...groups].map(([category, items]) => (
          <div key={category}>
            <h3>{category}</h3>
            <ul>
              {items.map((t) => (
                <li key={t.kind}>
                  <button type="button" aria-current={t.kind === chosen ? 'true' : undefined} onClick={() => setKind(t.kind)}>
                    {t.title}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      {chosen && <Preview kind={chosen} />}
    </div>
  );
}

function Preview({ kind }: { kind: string }) {
  const toast = useToast();
  const preview = useLoad(() => getEmailPreview(kind), [kind]);
  const [width, setWidth] = useState<'desktop' | 'phone'>('desktop');
  const [view, setView] = useState<'html' | 'text'>('html');
  const [busy, setBusy] = useState(false);
  const p = preview.data;

  async function sendSample() {
    setBusy(true);
    try {
      const result = await sendEmailSample(kind);
      if (result.status === 'not_sent') toast('Logged, but sending is off (no Resend key).', 'bad');
      else toast(`Sample sent to ${result.to}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not send the sample.', 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="db-card adm-email-preview">
      <div className="adm-email-preview-head">
        <div>
          <span className="adm-sub">Subject</span>
          <strong>{p?.subject ?? '…'}</strong>
        </div>
        <button type="button" className="db-btn db-btn--primary db-btn--sm" disabled={busy || !p} onClick={sendSample}>
          {busy ? 'Sending…' : 'Send sample to test inbox'}
        </button>
      </div>
      <div className="adm-email-preview-tools">
        <div className="db-tabs" role="radiogroup" aria-label="Show as">
          <button type="button" role="radio" aria-checked={view === 'html'} onClick={() => setView('html')}>
            Design
          </button>
          <button type="button" role="radio" aria-checked={view === 'text'} onClick={() => setView('text')}>
            Plain text
          </button>
        </div>
        {view === 'html' && (
          <div className="db-tabs" role="radiogroup" aria-label="Screen size">
            <button type="button" role="radio" aria-checked={width === 'desktop'} onClick={() => setWidth('desktop')}>
              Desktop
            </button>
            <button type="button" role="radio" aria-checked={width === 'phone'} onClick={() => setWidth('phone')}>
              Phone
            </button>
          </div>
        )}
      </div>
      {preview.error && <ErrorBox message={preview.error} onRetry={preview.reload} />}
      {!p && preview.loading && <Skeleton rows={10} />}
      {p && view === 'html' && (
        <div className="adm-email-frame-wrap">
          {/* sandbox with no permissions: the email can't run scripts or navigate this page */}
          <iframe title={`${p.title} preview`} sandbox="" srcDoc={p.html} className={`adm-email-frame is-${width}`} />
        </div>
      )}
      {p && view === 'text' && <pre className="adm-email-text">{p.text}</pre>}
      <p className="db-muted adm-email-hint">Filled with example data. Real emails use the business’s own details.</p>
    </section>
  );
}
