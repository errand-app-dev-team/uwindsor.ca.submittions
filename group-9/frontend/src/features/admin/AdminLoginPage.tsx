import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { art } from '../../pages/landing/media';
import { AdminUser, adminSignIn } from './adminApi';
import '../dashboard/dashboard.css';
import './admin.css';

// Shown at /admin until someone from the aerrand_admins collection signs in.
export default function AdminLoginPage({ onSignedIn }: { onSignedIn: (admin: AdminUser) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password) return setError('Enter your username and password.');
    setBusy(true);
    setError('');
    try {
      onSignedIn(await adminSignIn(username, password));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in. Try again.');
      setBusy(false);
    }
  }

  return (
    <div className="db adm-login">
      <div className="adm-login-shell">
        <section className="adm-login-intro" aria-hidden="true">
          <div className="db-logo">
            <svg viewBox="0 0 32 32">
              <path d="M6 22c4-10 9-15 15-16-3 4-4 8-2 12 2 5 6 6 8 5-3 4-9 5-13 2-3-2-5-3-8-3z" />
              <circle cx="22" cy="10" r="3" />
            </svg>
            <span>aerrand</span>
            <em>admin</em>
          </div>
          <img src={art('shield')} alt="" width={120} height={120} />
          <h2>Keep Aerrand trusted</h2>
          <p>Review businesses, check their LinkedIn profiles and decide who can book deliveries through the API.</p>
        </section>

        <form className="adm-login-form" onSubmit={submit} noValidate>
          <span className="adm-tag">Staff only</span>
          <h1>Admin sign in</h1>
          <p className="db-muted">Use the username and password from the Aerrand admins list.</p>

          <label className="db-field">
            <span>Username</span>
            <input id="admin-username" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>

          <label className="db-field">
            <span>Password</span>
            <span className="adm-login-pw">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" className="db-btn db-btn--ghost db-btn--sm" aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </span>
          </label>

          {error && (
            <p className="db-form-error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="db-btn db-btn--primary adm-login-submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>

          <Link to="/" className="adm-login-back">
            ← Back to the website
          </Link>
        </form>
      </div>
    </div>
  );
}
