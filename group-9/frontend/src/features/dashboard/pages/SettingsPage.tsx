import { useState } from 'react';
import { useDashboard } from '../DashboardLayout';
import { EmailPreferences, getEmailPreferences, saveEmailPreferences } from '../dashboardApi';
import { ErrorBox, PageHeader, Skeleton, Toggle, useLoad, useToast } from '../ui';

export default function SettingsPage() {
  const { user } = useDashboard();
  return (
    <>
      <PageHeader title="Settings" description="Your account and business details." />

      <div className="db-settings">
        <section className="db-card">
          <div className="db-card-head">
            <h2>Business</h2>
          </div>
          <dl className="db-dl">
            <div>
              <dt>Business name</dt>
              <dd>{user.business}</dd>
            </div>
            <div>
              <dt>API access</dt>
              <dd>On</dd>
            </div>
          </dl>
        </section>

        <section className="db-card">
          <div className="db-card-head">
            <h2>Your account</h2>
          </div>
          <dl className="db-dl">
            <div>
              <dt>Name</dt>
              <dd>{user.name}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{user.email}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>Owner, can create and revoke API keys</dd>
            </div>
          </dl>
        </section>

        <EmailSettings email={user.email} />

        <section className="db-card db-danger-zone">
          <div className="db-card-head">
            <h2>Emergency</h2>
          </div>
          <p className="db-muted">
            Think a key leaked? Revoke it on the API keys page. It stops working immediately, and you can create a new one right after.
          </p>
        </section>
      </div>
    </>
  );
}

const OPTIONAL_EMAILS: { key: keyof EmailPreferences; title: string; text: string }[] = [
  { key: 'wallet', title: 'Wallet', text: 'Top-up receipts, low balance warnings and refunds' },
  { key: 'deliveries', title: 'Delivery problems', text: 'A delivery was cancelled because no driver took it' },
  { key: 'webhooks', title: 'Webhook failures', text: 'Your webhook endpoint stopped answering (at most once a day)' },
];

// Which emails the business gets. Account and security emails (verification, API keys) always go out.
function EmailSettings({ email }: { email: string }) {
  const toast = useToast();
  const prefs = useLoad(getEmailPreferences);
  const [saving, setSaving] = useState<keyof EmailPreferences | null>(null);

  async function change(key: keyof EmailPreferences, on: boolean) {
    setSaving(key);
    try {
      prefs.setData(await saveEmailPreferences({ [key]: on }));
      toast(on ? 'Email turned on.' : 'Email turned off.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'bad');
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="db-card db-email-settings">
      <div className="db-card-head">
        <h2>Email notifications</h2>
      </div>
      <p className="db-muted">
        Sent to {email}. Account and security emails, like verification results and API key changes, are always sent.
      </p>
      {prefs.error && <ErrorBox message={prefs.error} onRetry={prefs.reload} />}
      {!prefs.data && prefs.loading && <Skeleton rows={3} />}
      {prefs.data && (
        <ul className="db-email-options">
          {OPTIONAL_EMAILS.map((o) => (
            <li key={o.key}>
              <span>
                <strong>{o.title}</strong>
                <small>{o.text}</small>
              </span>
              <Toggle label={prefs.data![o.key] ? 'On' : 'Off'} checked={prefs.data![o.key]} disabled={saving === o.key} onChange={(on) => change(o.key, on)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
