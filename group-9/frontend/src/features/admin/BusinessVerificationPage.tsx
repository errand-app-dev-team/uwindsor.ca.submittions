import { useEffect, useMemo, useState } from 'react';
import { art } from '../../pages/landing/media';
import { EmptyState, ErrorBox, Modal, PageHeader, Skeleton, clock, timeAgo, useLoad, useToast } from '../dashboard/ui';
import {
  LINKEDIN_RE,
  ReviewChecks,
  VerificationRequest,
  VerificationStatus,
  addNote,
  approveRequest,
  domainOf,
  emailCheck,
  listRequests,
  onVerificationsChanged,
  rejectRequest,
  requestMoreInfo,
  setCheck,
} from './adminApi';

type Filter = 'all' | Exclude<VerificationStatus, 'not_submitted'>;

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'more_info', label: 'Needs info' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
];

const STATUS_LABEL: Record<VerificationStatus, string> = {
  not_submitted: 'Not sent',
  pending: 'Pending',
  more_info: 'Needs info',
  approved: 'Approved',
  rejected: 'Rejected',
};

const STATS: { id: Exclude<Filter, 'all'>; label: string; hint: string; image: string }[] = [
  { id: 'pending', label: 'Pending review', hint: 'Waiting for you', image: 'stopwatch' },
  { id: 'approved', label: 'Approved', hint: 'Have API access', image: 'shield' },
  { id: 'rejected', label: 'Rejected', hint: 'No access', image: 'locked' },
  { id: 'more_info', label: 'Needs info', hint: 'Waiting on the business', image: 'bell' },
];

export function StatusChip({ status }: { status: VerificationStatus }) {
  return <span className={`db-chip adm-chip adm-chip--${status}`}>{STATUS_LABEL[status]}</span>;
}

const AVATAR_TONES = ['#6a3df0', '#0e8a6a', '#c2410c', '#2563eb', '#be185d', '#7c3aed', '#0f766e'];
function Avatar({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  const letters = name
    .replace(/[^A-Za-z0-9 &]/g, '')
    .split(/\s+|&/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  const tone = AVATAR_TONES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  return (
    <span className={`adm-avatar adm-avatar--${size}`} style={{ background: tone }} aria-hidden="true">
      {letters || '?'}
    </span>
  );
}

function LinkedInMark() {
  return (
    <span className="adm-in" aria-hidden="true">
      in
    </span>
  );
}

const wide = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1200px)').matches;

export default function BusinessVerificationPage() {
  const { data, setData, error, loading, reload } = useLoad(listRequests, []);
  const [filter, setFilter] = useState<Filter>('pending');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Another tab (the business) may submit or resubmit while we're looking.
  useEffect(() => onVerificationsChanged(reload), []); // eslint-disable-line react-hooks/exhaustive-deps

  const list = data ?? [];
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: list.length, pending: 0, more_info: 0, approved: 0, rejected: 0 };
    list.forEach((r) => {
      c[r.status] += 1;
    });
    return c;
  }, [list]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (!q) return true;
      return [r.business.name, r.applicant.name, r.applicant.email, r.business.city].some((v) => v.toLowerCase().includes(q));
    });
  }, [list, filter, query]);

  // On big screens, open the first request so the panel isn't empty.
  useEffect(() => {
    if (data && !selectedId && rows.length && wide()) setSelectedId(rows[0].id);
  }, [data, rows, selectedId]);

  const selected = list.find((r) => r.id === selectedId) ?? null;
  const replace = (r: VerificationRequest) => setData((cur) => (cur ? cur.map((x) => (x.id === r.id ? r : x)) : cur));

  return (
    <>
      <PageHeader
        title="Business verification"
        description="New businesses can’t use the API until someone here approves them. Check their LinkedIn, then approve, reject or ask for more."
      />

      <section className="adm-stats" aria-label="Summary">
        {STATS.map((s) => (
          <button key={s.id} type="button" className={`adm-stat adm-stat--${s.id}`} aria-pressed={filter === s.id} onClick={() => setFilter(s.id)}>
            <img src={art(s.image)} alt="" width={40} height={40} />
            <span>
              <strong>{data ? counts[s.id] : '–'}</strong>
              <span>{s.label}</span>
              <small>{s.hint}</small>
            </span>
          </button>
        ))}
      </section>

      <div className="db-toolbar">
        <div className="db-tabs adm-tabs" role="tablist" aria-label="Filter by status">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
              <span className="adm-count">{data ? counts[f.id] : ''}</span>
            </button>
          ))}
        </div>
        <label className="db-search">
          <span className="db-sr">Search requests</span>
          <input type="search" placeholder="Search business, person, email or city" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      {loading && !data && <Skeleton rows={6} />}
      {error && <ErrorBox message={error} onRetry={reload} />}

      {data && (
        <div className={`adm-split${selected ? ' has-panel' : ''}`}>
          <div className="db-card db-table-wrap adm-table-card">
            {rows.length === 0 ? (
              <EmptyState image={filter === 'pending' ? 'smile' : 'receipt'} title={filter === 'pending' && !query ? 'All caught up' : 'Nothing here'}>
                {filter === 'pending' && !query ? 'No businesses are waiting for review.' : 'Try another tab or clear the search.'}
              </EmptyState>
            ) : (
              <table className="db-table adm-table">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>Applicant</th>
                    <th className="adm-col-email">Email check</th>
                    <th>Status</th>
                    <th>Submitted</th>
                    <th className="adm-col-act">
                      <span className="db-sr">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const ec = emailCheck(r.applicant.email, r.business.website);
                    return (
                      <tr key={r.id} className={r.id === selectedId ? 'is-selected' : ''} onClick={() => setSelectedId(r.id)}>
                        <td data-label="Business">
                          <span className="adm-who">
                            <Avatar name={r.business.name} />
                            <span>
                              <strong>{r.business.name}</strong>
                              <small>
                                {r.business.type} · {r.business.city}
                              </small>
                            </span>
                          </span>
                        </td>
                        <td data-label="Applicant">
                          <span className="adm-person">
                            <span>
                              <strong>{r.applicant.name}</strong>
                              <small>{r.applicant.title}</small>
                            </span>
                            <a
                              href={r.applicant.linkedinUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="adm-in-link"
                              aria-label={`Open ${r.applicant.name}’s LinkedIn profile`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <LinkedInMark />
                            </a>
                          </span>
                        </td>
                        <td data-label="Email check" className="adm-col-email">
                          <span className={`db-chip db-chip--${ec.tone}`} title={r.applicant.email}>
                            {ec.tone === 'good' ? 'Matches' : ec.tone === 'bad' ? 'Personal' : 'Different'}
                          </span>
                        </td>
                        <td data-label="Status">
                          <StatusChip status={r.status} />
                        </td>
                        <td data-label="Submitted" className="adm-when">
                          <span title={clock(r.submittedAt)}>{timeAgo(r.submittedAt)}</span>
                        </td>
                        <td className="db-row-actions adm-col-act">
                          <button
                            type="button"
                            className="db-btn db-btn--ghost db-btn--sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedId(r.id);
                            }}
                          >
                            Review
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {selected && <ReviewPanel key={selected.id} req={selected} onChange={replace} onClose={() => setSelectedId(null)} />}
        </div>
      )}
    </>
  );
}

/* ---------------- Review panel ---------------- */

type PanelTab = 'overview' | 'linkedin' | 'notes' | 'activity';
type Dialog = null | 'approve' | 'reject' | 'info';

const CHECKS: { key: keyof ReviewChecks; label: (r: VerificationRequest) => string; hint: (r: VerificationRequest) => string }[] = [
  { key: 'nameMatches', label: () => 'Name matches', hint: (r) => `The profile belongs to ${r.applicant.name}.` },
  {
    key: 'worksAtBusiness',
    label: (r) => `Works at ${r.business.name}`,
    hint: (r) => `Current job lists ${r.business.name} with a role like “${r.applicant.title}”.`,
  },
  { key: 'profileLooksReal', label: () => 'Profile looks real', hint: () => 'Has a photo, some work history and connections. Not empty or brand new.' },
  { key: 'websiteWorks', label: () => 'Business looks real', hint: () => 'Website or social page opens and matches what they told us.' },
];

function ReviewPanel({ req, onChange, onClose }: { req: VerificationRequest; onChange: (r: VerificationRequest) => void; onClose: () => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<PanelTab>('overview');
  const [dialog, setDialog] = useState<Dialog>(null);
  const checked = Object.values(req.checks).filter(Boolean).length;
  const canDecide = req.status !== 'approved';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !dialog && !wide() && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialog, onClose]);

  async function toggle(key: keyof ReviewChecks, value: boolean) {
    onChange(await setCheck(req.id, key, value));
  }

  const tabs: { id: PanelTab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'linkedin', label: 'LinkedIn' },
    { id: 'notes', label: `Notes${req.notes.length ? ` (${req.notes.length})` : ''}` },
    { id: 'activity', label: 'Activity' },
  ];

  return (
    <>
      <div className="adm-panel-back" onClick={onClose} aria-hidden="true" />
      <aside className="db-card adm-panel" aria-label={`Review ${req.business.name}`}>
        <header className="adm-panel-head">
          <Avatar name={req.business.name} size="lg" />
          <div>
            <h2>{req.business.name}</h2>
            <p>
              {req.business.website ? (
                <a href={req.business.website} target="_blank" rel="noreferrer" className="db-link">
                  {domainOf(req.business.website)}
                </a>
              ) : (
                <span className="db-muted">No website</span>
              )}
              <StatusChip status={req.status} />
            </p>
          </div>
          <button type="button" className="db-icon-btn" aria-label="Close review" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </header>

        <div className="adm-panel-tabs" role="tablist" aria-label="Request details">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
              {t.label}
              {t.id === 'linkedin' && <span className={`adm-mini ${checked === 4 ? 'is-full' : ''}`}>{checked}/4</span>}
            </button>
          ))}
        </div>

        <div className="adm-panel-body">
          {tab === 'overview' && <OverviewTab req={req} goLinkedIn={() => setTab('linkedin')} />}
          {tab === 'linkedin' && <LinkedInTab req={req} checked={checked} onToggle={toggle} />}
          {tab === 'notes' && <NotesTab req={req} onChange={onChange} />}
          {tab === 'activity' && <ActivityTab req={req} />}
        </div>

        <footer className="adm-panel-foot">
          {canDecide ? (
            <>
              <button type="button" className="db-btn adm-approve" onClick={() => setDialog('approve')}>
                Approve
              </button>
              {req.status !== 'more_info' && (
                <button type="button" className="db-btn db-btn--ghost" onClick={() => setDialog('info')}>
                  Request info
                </button>
              )}
              {req.status !== 'rejected' && (
                <button type="button" className="db-btn db-btn--danger-ghost" onClick={() => setDialog('reject')}>
                  Reject
                </button>
              )}
            </>
          ) : (
            <p className="adm-done">
              Approved {timeAgo(req.updatedAt).toLowerCase()}. This business can create API keys.
            </p>
          )}
        </footer>
      </aside>

      {dialog === 'approve' && (
        <ApproveDialog
          req={req}
          checked={checked}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            onChange(r);
            setDialog(null);
            toast(`${r.business.name} approved`);
          }}
        />
      )}
      {(dialog === 'reject' || dialog === 'info') && (
        <MessageDialog
          kind={dialog}
          req={req}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            onChange(r);
            setDialog(null);
            toast(dialog === 'reject' ? `${r.business.name} rejected` : 'Request sent to the business');
          }}
        />
      )}
    </>
  );
}

function OverviewTab({ req, goLinkedIn }: { req: VerificationRequest; goLinkedIn: () => void }) {
  const b = req.business;
  const a = req.applicant;
  const ec = emailCheck(a.email, b.website);
  return (
    <>
      {req.messageToBusiness && (
        <blockquote className="vf-message">
          <span>{req.status === 'rejected' ? 'Reason sent to the business' : 'What we asked for'}</span>
          {req.messageToBusiness}
        </blockquote>
      )}

      <section className="adm-block">
        <h3>Business</h3>
        <dl className="db-dl adm-dl">
          <div>
            <dt>Type</dt>
            <dd>{b.type}</dd>
          </div>
          <div>
            <dt>City</dt>
            <dd>{b.city}</dd>
          </div>
          <div>
            <dt>Deliveries</dt>
            <dd>{b.monthlyVolume}</dd>
          </div>
          <div>
            <dt>Website</dt>
            <dd>
              {b.website ? (
                <a href={b.website} target="_blank" rel="noreferrer" className="db-link">
                  {b.website.replace(/^https?:\/\//, '')}
                </a>
              ) : (
                'None given'
              )}
            </dd>
          </div>
          <div>
            <dt>Use case</dt>
            <dd>{b.description}</dd>
          </div>
        </dl>
      </section>

      <section className="adm-block">
        <h3>Applicant</h3>
        <dl className="db-dl adm-dl">
          <div>
            <dt>Name</dt>
            <dd>{a.name}</dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd>{a.title}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>
              {a.email}
              <span className={`db-chip db-chip--${ec.tone} adm-inline-chip`}>{ec.text}</span>
            </dd>
          </div>
          {a.phone && (
            <div>
              <dt>Phone</dt>
              <dd>{a.phone}</dd>
            </div>
          )}
          <div>
            <dt>LinkedIn</dt>
            <dd>
              <button type="button" className="adm-linkbtn" onClick={goLinkedIn}>
                Review profile
              </button>
            </dd>
          </div>
          <div>
            <dt>Submitted</dt>
            <dd>{clock(req.submittedAt)}</dd>
          </div>
        </dl>
      </section>
    </>
  );
}

function LinkedInTab({ req, checked, onToggle }: { req: VerificationRequest; checked: number; onToggle: (k: keyof ReviewChecks, v: boolean) => void }) {
  const url = req.applicant.linkedinUrl;
  const ec = emailCheck(req.applicant.email, req.business.website);
  const urlOk = LINKEDIN_RE.test(url);
  return (
    <>
      <div className="adm-profile">
        <LinkedInMark />
        <div>
          <strong>{req.applicant.name}</strong>
          <small>{url.replace(/^https:\/\/(www\.)?/, '')}</small>
        </div>
        <a href={url} target="_blank" rel="noreferrer" className="db-btn db-btn--primary db-btn--sm">
          Open profile
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
            <path d="M6 3h7v7M13 3L5 11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </a>
      </div>
      <p className="adm-help">LinkedIn doesn’t let us read profiles automatically. Open the profile in a new tab and tick what you can confirm.</p>

      <section className="adm-block">
        <div className="adm-block-head">
          <h3>Your checks</h3>
          <span className="db-muted db-small">{checked} of 4 done</span>
        </div>
        <ul className="adm-checklist">
          {CHECKS.map((c) => (
            <li key={c.key}>
              <label className={`db-check${req.checks[c.key] ? ' is-on' : ''}`}>
                <input type="checkbox" checked={req.checks[c.key]} onChange={(e) => onToggle(c.key, e.target.checked)} />
                <span>
                  <strong>{c.label(req)}</strong>
                  <small>{c.hint(req)}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="adm-block">
        <h3>Automatic checks</h3>
        <ul className="adm-auto">
          <li>
            <span className={`adm-dot adm-dot--${ec.tone}`} aria-hidden="true" />
            {ec.text}
          </li>
          <li>
            <span className={`adm-dot adm-dot--${urlOk ? 'good' : 'bad'}`} aria-hidden="true" />
            {urlOk ? 'LinkedIn link is a personal profile link' : 'LinkedIn link looks wrong'}
          </li>
          <li>
            <span className={`adm-dot adm-dot--${req.business.website ? 'good' : 'warn'}`} aria-hidden="true" />
            {req.business.website ? 'Website provided' : 'No website provided'}
          </li>
        </ul>
      </section>
    </>
  );
}

function NotesTab({ req, onChange }: { req: VerificationRequest; onChange: (r: VerificationRequest) => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!text.trim()) return;
    setBusy(true);
    try {
      onChange(await addNote(req.id, text));
      setText('');
      toast('Note added');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <label className="db-field">
        <span>Add a note</span>
        <textarea rows={3} placeholder="Only Aerrand staff can see notes." value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="adm-note-actions">
        <button type="button" className="db-btn db-btn--primary db-btn--sm" disabled={!text.trim() || busy} onClick={save}>
          {busy ? 'Saving…' : 'Add note'}
        </button>
      </div>
      {req.notes.length === 0 ? (
        <p className="db-muted db-small adm-empty-line">No notes yet.</p>
      ) : (
        <ul className="adm-notes">
          {req.notes.map((n) => (
            <li key={n.id}>
              <p>{n.text}</p>
              <small>
                {n.author} · {clock(n.at)}
              </small>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ActivityTab({ req }: { req: VerificationRequest }) {
  return (
    <ol className="adm-timeline">
      {req.activity.map((a) => (
        <li key={a.id} className={`is-${a.kind}`}>
          <span className="adm-tl-dot" aria-hidden="true" />
          <div>
            <p>{a.text}</p>
            <small>
              {a.actor} · {clock(a.at)}
            </small>
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ---------------- Dialogs ---------------- */

function ApproveDialog({ req, checked, onClose, onDone }: { req: VerificationRequest; checked: number; onClose: () => void; onDone: (r: VerificationRequest) => void }) {
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      onDone(await approveRequest(req.id));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`Approve ${req.business.name}?`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <button type="button" className="db-btn db-btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="db-btn adm-approve" onClick={go} disabled={busy}>
            {busy ? 'Approving…' : 'Approve'}
          </button>
        </>
      }
    >
      <p>
        They’ll be able to create test and live API keys right away. We’ll email <strong>{req.applicant.email}</strong>.
      </p>
      {checked < 4 && (
        <p className="adm-warn">
          You’ve ticked {checked} of 4 LinkedIn checks. Approve only if you’re sure this person works at {req.business.name}.
        </p>
      )}
    </Modal>
  );
}

function MessageDialog({ kind, req, onClose, onDone }: { kind: 'reject' | 'info'; req: VerificationRequest; onClose: () => void; onDone: (r: VerificationRequest) => void }) {
  const domain = domainOf(req.business.website);
  const picks =
    kind === 'reject'
      ? [
          'We couldn’t find this person on LinkedIn.',
          `The LinkedIn profile doesn’t show a role at ${req.business.name}.`,
          'We couldn’t confirm the business is real. The website doesn’t work.',
          'This looks like a personal account, not a business.',
        ]
      : [
          `Please add your current role at ${req.business.name} to your LinkedIn profile, then resubmit.`,
          `Please sign up with your work email${domain ? ` (like you@${domain})` : ''} instead of a personal one.`,
          'Please add your business website or a social page we can check.',
          'Your LinkedIn link doesn’t open. Please check it and resubmit.',
        ];
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function go() {
    if (text.trim().length < 10) {
      setErr(kind === 'reject' ? 'Give the business a short reason.' : 'Tell the business what you need.');
      return;
    }
    setBusy(true);
    try {
      onDone(kind === 'reject' ? await rejectRequest(req.id, text) : await requestMoreInfo(req.id, text));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={kind === 'reject' ? `Reject ${req.business.name}?` : 'Ask for more information'}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <button type="button" className="db-btn db-btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={`db-btn ${kind === 'reject' ? 'db-btn--danger' : 'db-btn--primary'}`} onClick={go} disabled={busy}>
            {busy ? 'Sending…' : kind === 'reject' ? 'Reject' : 'Send request'}
          </button>
        </>
      }
    >
      <div className="adm-picks" aria-label="Quick replies">
        {picks.map((p) => (
          <button key={p} type="button" className={text === p ? 'is-on' : ''} onClick={() => (setText(p), setErr(''))}>
            {p}
          </button>
        ))}
      </div>
      <label className="db-field">
        <span>{kind === 'reject' ? 'Reason' : 'Message'}</span>
        <textarea rows={3} value={text} aria-invalid={Boolean(err)} onChange={(e) => (setText(e.target.value), setErr(''))} />
        {err ? <small className="vf-error">{err}</small> : <small>The business sees this on their dashboard and by email.</small>}
      </label>
    </Modal>
  );
}
