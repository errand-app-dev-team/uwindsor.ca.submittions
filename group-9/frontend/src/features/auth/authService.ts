// Authentication against the Django backend (accounts app):
//   register -> POST /v1/auth/register/
//   signIn   -> POST /v1/auth/login/
//   current  -> GET  /v1/auth/me/
// Accounts live in MongoDB (auth_user + aerrand_users). The browser keeps only the
// signed login token so a refresh doesn't log you out; never user details or passwords.

export type ApprovalStatus = 'approved' | 'pending' | 'rejected' | 'suspended';

export interface AuthUser {
  name: string;
  email: string;
  business: string;
  approvalStatus: ApprovalStatus;
}

export interface RegisterInput {
  name: string;
  business: string;
  email: string;
  password: string;
}

// A real account in the database (created with `python manage.py create_demo_user`).
export const DEMO_ACCOUNT = { email: 'demo@acme.dev', password: 'portkey123' };

const TOKEN_KEY = 'pk-token';

// Remove data left behind by the old browser-only mock.
try {
  localStorage.removeItem('pk-mock-users');
  localStorage.removeItem('pk-session');
  sessionStorage.removeItem('pk-session');
} catch {
  /* storage blocked */
}

export function getToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function saveToken(token: string, remember: boolean) {
  try {
    (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  } catch {
    /* storage blocked: you stay signed in until the page reloads */
  }
}

function clearToken() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

// Turns a Django REST Framework error body into one readable sentence.
function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const data = body as Record<string, unknown>;
    if (typeof data.detail === 'string') return data.detail;
    for (const value of Object.values(data)) {
      if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
    }
  }
  return fallback;
}

async function request(path: string, options: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
  } catch {
    throw new Error('Cannot reach the server. Check that the backend is running.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(errorMessage(body, 'Something went wrong. Try again.'));
  return body;
}

export async function register(input: RegisterInput): Promise<AuthUser> {
  const data = await request('/v1/auth/register/', {
    method: 'POST',
    body: JSON.stringify({
      name: input.name.trim(),
      business: input.business.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password,
    }),
  });
  saveToken(data.token, false);
  return data.user;
}

export async function signIn(email: string, password: string, remember = false): Promise<AuthUser> {
  const data = await request('/v1/auth/login/', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  });
  saveToken(data.token, remember);
  return data.user;
}

// Asks the backend who is signed in. Returns null when there is no valid token.
export async function currentSession(): Promise<AuthUser | null> {
  const token = getToken();
  if (!token) return null;
  try {
    return await request('/v1/auth/me/', { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    clearToken();
    return null;
  }
}

export function signOut() {
  clearToken();
}
