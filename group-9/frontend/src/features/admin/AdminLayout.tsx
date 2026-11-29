import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Icon, PageHeader, ToastProvider } from '../dashboard/ui';
import { AdminUser, adminSignOut, currentAdmin, listRequests } from './adminApi';
import AdminLoginPage from './AdminLoginPage';
import '../dashboard/dashboard.css';
import './admin.css';


const NAV = [
  { to: '/admin/overview', label: 'Overview', icon: 'overview' },
  { to: '/admin/verification', label: 'Business verification', icon: 'verify', badge: true },
  { to: '/admin/businesses', label: 'Businesses', icon: 'aerrands' },
  { to: '/admin/payments', label: 'Invoices', icon: 'receipt' },
  { to: '/admin/wallets', label: 'Wallets', icon: 'wallet' },
  { to: '/admin/card-payments', label: 'Card payments', icon: 'card' },
  { to: '/admin/pricing', label: 'Pricing', icon: 'tag' },
  { to: '/admin/drivers', label: 'Drivers', icon: 'truck' },
  { to: '/admin/api-usage', label: 'API usage', icon: 'logs' },
  { to: '/admin/emails', label: 'Emails', icon: 'mail' },
  { to: '/admin/settings', label: 'Settings', icon: 'settings' },
];

/*
  Staff-only area. Shows the sign-in screen until someone from the aerrand_admins
  collection signs in. The real lock is on the server: every /v1/admin/ endpoint
  checks the admin token (backend/accounts/admin_api.py).
*/
export default function AdminLayout() {
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const [admin, setAdmin] = useState<AdminUser | null | undefined>(undefined); // undefined = still checking

  useEffect(() => {
    currentAdmin().then(setAdmin);
  }, []);
  useEffect(() => setMenuOpen(false), [pathname]);

  // Number of requests waiting, for the sidebar badge. Refreshed on every page change.
  useEffect(() => {
    if (!admin) return;
    listRequests()
      .then((list) => setPending(list.filter((r) => r.status === 'pending').length))
      .catch(() => {});
  }, [admin, pathname]);

  function signOut() {
    adminSignOut();
    setAdmin(null);
  }

  if (admin === undefined) return <div className="db-boot" aria-busy="true" />;
  if (admin === null) return <AdminLoginPage onSignedIn={setAdmin} />;

  const initials = admin.name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <ToastProvider>
      <div className={`db adm${menuOpen ? ' is-menu' : ''}`}>
        <aside className="db-side adm-side" aria-label="Admin">
          <Link to="/admin/overview" className="db-logo">
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <path d="M6 22c4-10 9-15 15-16-3 4-4 8-2 12 2 5 6 6 8 5-3 4-9 5-13 2-3-2-5-3-8-3z" />
              <circle cx="22" cy="10" r="3" />
            </svg>
            <span>aerrand</span>
            <em>admin</em>
          </Link>

          <nav className="db-nav">
            <div className="db-nav-group">
              {NAV.map((item) => (
                <NavLink key={item.to} to={item.to} className="db-nav-link">
                  <Icon name={item.icon} />
                  <span>{item.label}</span>
                  {item.badge && pending > 0 && (
                    <span className="adm-badge" aria-label={`${pending} waiting`}>
                      {pending}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          </nav>

          <div className="db-side-foot">
            <div className="db-who">
              <span className="db-avatar" aria-hidden="true">
                {initials}
              </span>
              <span className="db-who-text">
                <strong>{admin.name}</strong>
                <small>@{admin.username}</small>
              </span>
            </div>
            <button type="button" className="db-nav-link db-signout" onClick={signOut}>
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
              <strong>Admin console</strong>
              <span className="adm-tag">Staff only</span>
            </div>
          </header>

          <main className="db-content adm-content" id="db-content">
            <Outlet />
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}

/** For admin pages we haven't built yet, so the sidebar doesn't lead to a blank screen. */
export function AdminPlaceholder({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <div className="db-card adm-soon">
        <h2>Not built yet</h2>
        <p>This page is planned for a later sprint. Business verification is ready to use now.</p>
        <Link to="/admin/verification" className="db-btn db-btn--primary">
          Go to business verification
        </Link>
      </div>
    </>
  );
}
