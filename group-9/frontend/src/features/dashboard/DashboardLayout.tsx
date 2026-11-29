import { createContext, useContext, useEffect, useState } from 'react';
import { art } from '../../pages/landing/media';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AuthUser, currentSession, signOut } from '../auth/authService';
import { VerificationRequest, VerificationStatus, getMyVerification, onVerificationsChanged } from '../verification/verificationApi';
import NotificationBell from './NotificationBell';
import { Icon, Toggle, ToastProvider } from './ui';
import './dashboard.css';

interface DashboardState {
  user: AuthUser;
  approved: boolean;
  verification: VerificationRequest | null;
  verificationStatus: VerificationStatus;
  showTest: boolean;
  setShowTest: (v: boolean) => void;
}

const Ctx = createContext<DashboardState | null>(null);
export function useDashboard() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useDashboard must be used inside DashboardLayout');
  return v;
}

const NAV: { group: string; items: { to: string; label: string; icon: string; dev?: boolean }[] }[] = [
  { group: '', items: [{ to: '/dashboard', label: 'Overview', icon: 'overview' }] },
  {
    group: 'Developers',
    items: [
      { to: '/dashboard/api-keys', label: 'API keys', icon: 'keys', dev: true },
      { to: '/dashboard/webhooks', label: 'Webhooks', icon: 'webhooks', dev: true },
      { to: '/dashboard/logs', label: 'API logs', icon: 'logs', dev: true },
      { to: '/dashboard/docs', label: 'Docs', icon: 'docs' },
    ],
  },
  {
    group: 'Business',
    items: [
      { to: '/dashboard/verification', label: 'Verification', icon: 'verify' },
      { to: '/dashboard/aerrands', label: 'Aerrands', icon: 'aerrands' },
      { to: '/dashboard/wallet', label: 'Wallet', icon: 'wallet' },
      { to: '/dashboard/settings', label: 'Settings', icon: 'settings' },
    ],
  },
];

const TEST_KEY = 'pk-show-test';

const STATUS_PILL: Record<VerificationStatus, { tone: 'ok' | 'wait' | 'bad'; label: string }> = {
  not_submitted: { tone: 'wait', label: 'Not verified' },
  pending: { tone: 'wait', label: 'In review' },
  more_info: { tone: 'bad', label: 'Action needed' },
  approved: { tone: 'ok', label: 'Approved' },
  rejected: { tone: 'bad', label: 'Not approved' },
};

const BANNER: Record<Exclude<VerificationStatus, 'approved'>, { image: string; title: string; text: string; cta: string }> = {
  not_submitted: {
    image: 'shield',
    title: 'Verify your business to unlock the API',
    text: 'Tell us about your business and share your LinkedIn profile. It takes about 2 minutes, and our team usually reviews it within 1–2 business days.',
    cta: 'Start verification',
  },
  pending: {
    image: 'stopwatch',
    title: 'We’re reviewing your business',
    text: 'You can explore the dashboard and read the docs while you wait. API keys and webhooks unlock as soon as you’re approved.',
    cta: 'View your request',
  },
  more_info: {
    image: 'bell',
    title: 'We need a little more information',
    text: '',
    cta: 'Update your details',
  },
  rejected: {
    image: 'locked',
    title: 'We couldn’t verify your business',
    text: '',
    cta: 'See details',
  },
};

function VerificationBanner({ status, message }: { status: VerificationStatus; message: string | null }) {
  if (status === 'approved') return null;
  const b = BANNER[status];
  return (
    <div className={`db-banner db-banner--${status}`} role="status">
      <img src={art(b.image)} alt="" width={40} height={40} />
      <div>
        <strong>{b.title}</strong>
        <p>{b.text || message}</p>
      </div>
      <Link to="/dashboard/verification" className="db-btn db-btn--primary db-btn--sm">
        {b.cta}
      </Link>
    </div>
  );
}

export default function DashboardLayout() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const [verification, setVerification] = useState<VerificationRequest | null>(null);
  const [showTest, setShowTestState] = useState(() => {
    try {
      return localStorage.getItem(TEST_KEY) !== '0';
    } catch {
      return true;
    }
  });

  // Works whether currentSession() returns a user or a Promise of one.
  useEffect(() => {
    Promise.resolve(currentSession())
      .then((u) => setUser(u ?? null))
      .catch(() => setUser(null));
  }, []);

  useEffect(() => setMenuOpen(false), [pathname]);

  // Load the verification status from the backend. It is checked again on every page change
  // (and right after the business submits), so an approval in Django admin shows up quickly.
  useEffect(() => {
    if (!user) return;
    const read = () => getMyVerification().then(setVerification).catch(() => {});
    read();
    return onVerificationsChanged(read);
  }, [user, pathname]);

  function setShowTest(v: boolean) {
    setShowTestState(v);
    try {
      localStorage.setItem(TEST_KEY, v ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  async function handleSignOut() {
    await Promise.resolve(signOut());
    navigate('/');
  }

  if (user === undefined) return <div className="db-boot" aria-busy="true" />;
  if (!user) return <Navigate to="/login" replace />;

  const verificationStatus: VerificationStatus = user.approvalStatus === 'approved' ? 'approved' : (verification?.status ?? 'not_submitted');
  // An Aerrand admin can suspend an approved business: its API keys stop working until it's unsuspended.
  const suspended = user.approvalStatus === 'suspended';
  const approved = verificationStatus === 'approved' && !suspended;
  const pill = suspended ? { tone: 'bad', label: 'Suspended' } : STATUS_PILL[verificationStatus];
  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <ToastProvider>
      <Ctx.Provider value={{ user, approved, verification, verificationStatus, showTest, setShowTest }}>
        <div className={`db${menuOpen ? ' is-menu' : ''}`}>
          <aside className="db-side" aria-label="Dashboard">
            <Link to="/" className="db-logo" aria-label="Aerrand home">
              <svg viewBox="0 0 32 32" aria-hidden="true">
                <path d="M6 22c4-10 9-15 15-16-3 4-4 8-2 12 2 5 6 6 8 5-3 4-9 5-13 2-3-2-5-3-8-3z" />
                <circle cx="22" cy="10" r="3" />
              </svg>
              <span>aerrand</span>
              <em>developers</em>
            </Link>

            <nav className="db-nav">
              {NAV.map((section) => (
                <div key={section.group || 'main'} className="db-nav-group">
                  {section.group && <p className="db-nav-label">{section.group}</p>}
                  {section.items.map((item) => (
                    <NavLink key={item.to} to={item.to} end={item.to === '/dashboard'} className="db-nav-link">
                      <Icon name={item.icon} />
                      <span>{item.label}</span>
                      {item.dev && !approved && (
                        <svg className="db-lock" viewBox="0 0 16 16" aria-label="Needs approval">
                          <path d="M4 7V5a4 4 0 0 1 8 0v2M3 7h10v7H3z" />
                        </svg>
                      )}
                    </NavLink>
                  ))}
                </div>
              ))}
            </nav>

            <div className="db-side-foot">
              <div className="db-who">
                <span className="db-avatar" aria-hidden="true">
                  {initials}
                </span>
                <span className="db-who-text">
                  <strong>{user.business}</strong>
                  <small>{user.email}</small>
                </span>
              </div>
              <button type="button" className="db-nav-link db-signout" onClick={handleSignOut}>
                <Icon name="signout" />
                <span>Sign out</span>
              </button>
            </div>
          </aside>

          <div className="db-scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />

          <div className="db-main">
            <header className="db-top">
              <button type="button" className="db-icon-btn db-menu-btn" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
                <Icon name="menu" />
              </button>
              <div className="db-top-title">
                <strong>{user.business}</strong>
                <span className={`db-status db-status--${pill.tone}`}>{pill.label}</span>
              </div>
              <NotificationBell showTest={showTest} />
              <Toggle checked={showTest} onChange={setShowTest} label="Show test data" />
            </header>

            {suspended && (
              <div className="db-banner db-banner--rejected" role="status">
                <div>
                  <strong>Your API access is suspended</strong>
                  <p>Aerrand has switched off your API keys, so requests get 412 business_not_approved. Contact Aerrand to turn them back on.</p>
                </div>
              </div>
            )}
            {!approved && !suspended && !pathname.startsWith('/dashboard/verification') && <VerificationBanner status={verificationStatus} message={verification?.messageToBusiness ?? null} />}

            <main className="db-content" id="db-content">
              <Outlet />
            </main>
          </div>
        </div>
      </Ctx.Provider>
    </ToastProvider>
  );
}
