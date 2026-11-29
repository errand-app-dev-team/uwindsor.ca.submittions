// Dashboard data layer. Every function calls the real Django backend with the signed-in user's
// login token. Keep the function names and return types so the pages do not change.

import type {
  Aerrand,
  AppNotification,
  ApiKey,
  ApiLog,
  CreateKeyInput,
  CreatedKey,
  Environment,
  Wallet,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEvent,
} from './types';
import { getToken } from '../auth/authService';
import { downloadFile } from './statements';

/* ---------------- API keys (real backend) ---------------- */

// Calls our Django backend with the signed-in user's login token.
async function backend(path: string, options: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken() ?? ''}`, ...options.headers },
    });
  } catch {
    throw new Error('Cannot reach the server. Check that the backend is running.');
  }
  if (response.status === 204) return null;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    // DRF errors look like {"detail": "..."} or {"field": ["..."]}.
    const first = body && (body.detail ?? Object.values(body).flat()[0]);
    throw new Error(typeof first === 'string' ? first : 'Something went wrong. Try again.');
  }
  return body;
}

// GET /v1/api-keys/
export async function listKeys(): Promise<ApiKey[]> {
  return backend('/v1/api-keys/');
}

// POST /v1/api-keys/   (returns the full key exactly once)
export async function createKey(input: CreateKeyInput): Promise<CreatedKey> {
  return backend('/v1/api-keys/', {
    method: 'POST',
    body: JSON.stringify({
      name: input.name.trim(),
      environment: input.environment,
      scopes: input.scopes,
      expires_in_days: input.expiresInDays,
    }),
  });
}

// POST /v1/api-keys/<id>/rotate/   (old key keeps working for 24 hours)
export async function rotateKey(id: string): Promise<CreatedKey> {
  return backend(`/v1/api-keys/${id}/rotate/`, { method: 'POST' });
}

// DELETE /v1/api-keys/<id>/   (immediate and permanent)
export async function revokeKey(id: string): Promise<void> {
  await backend(`/v1/api-keys/${id}/`, { method: 'DELETE' });
}

// Password check before create / rotate / revoke (TRD SEC-06).
// POST /v1/auth/confirm-password/
export async function confirmPassword(password: string): Promise<void> {
  await backend('/v1/auth/confirm-password/', { method: 'POST', body: JSON.stringify({ password }) });
}

/* ---------------- Webhooks (real) ---------------- */

// GET /v1/dashboard/webhooks/
export async function listEndpoints(): Promise<WebhookEndpoint[]> {
  return backend('/v1/dashboard/webhooks/');
}

// POST /v1/dashboard/webhooks/   (returns the signing secret once)
export async function createEndpoint(input: { url: string; description: string; events: WebhookEvent[] | ['*'] }): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
  return backend('/v1/dashboard/webhooks/', { method: 'POST', body: JSON.stringify(input) });
}

// PATCH /v1/dashboard/webhooks/<id>/
export async function setEndpointEnabled(id: string, enabled: boolean): Promise<void> {
  await backend(`/v1/dashboard/webhooks/${id}/`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
}

// DELETE /v1/dashboard/webhooks/<id>/
export async function deleteEndpoint(id: string): Promise<void> {
  await backend(`/v1/dashboard/webhooks/${id}/`, { method: 'DELETE' });
}

// POST /v1/dashboard/webhooks/<id>/test/   (sends a "webhook.test" event right now)
export async function sendTestEvent(id: string): Promise<WebhookDelivery> {
  return backend(`/v1/dashboard/webhooks/${id}/test/`, { method: 'POST' });
}

// GET /v1/dashboard/webhooks/<id>/deliveries/   (every send attempt, newest first)
export async function listDeliveries(id: string): Promise<WebhookDelivery[]> {
  return backend(`/v1/dashboard/webhooks/${id}/deliveries/`);
}

// POST /v1/dashboard/webhooks/attempts/<attempt_id>/resend/
export async function redeliver(_endpointId: string, delivery: WebhookDelivery): Promise<WebhookDelivery> {
  return backend(`/v1/dashboard/webhooks/attempts/${delivery.id}/resend/`, { method: 'POST' });
}

/* ---------------- Aerrands, logs, wallet ---------------- */

// GET /v1/dashboard/errands/   (real: this business's deliveries, newest first)
export async function listAerrands(showTest: boolean): Promise<Aerrand[]> {
  return backend(`/v1/dashboard/errands/?test=${showTest}`);
}


/* ---------------- Notifications (the bell) ---------------- */

// GET /v1/dashboard/notifications/
export async function listNotifications(showTest: boolean): Promise<{ unread: number; items: AppNotification[] }> {
  return backend(`/v1/dashboard/notifications/?test=${showTest}`);
}

// POST /v1/dashboard/notifications/read/   (the bell was opened)
export async function markNotificationsRead(showTest: boolean): Promise<void> {
  await backend(`/v1/dashboard/notifications/read/?test=${showTest}`, { method: 'POST' });
}

export interface LogFilters {
  errorsOnly?: boolean;
  keyPrefix?: string; // e.g. "aer_test_7Kc2Qm"
  day?: string; // "2026-11-10", a day in the viewer's own time zone
}

// GET /v1/api-logs/   (real: every request made with this business's API keys, last 7 days)
export async function listLogs(environment: Environment | 'all', filters: LogFilters = {}): Promise<ApiLog[]> {
  const params = new URLSearchParams();
  if (environment !== 'all') params.set('environment', environment);
  if (filters.errorsOnly) params.set('errors', 'true');
  if (filters.keyPrefix) params.set('key', filters.keyPrefix);
  if (filters.day) {
    const start = new Date(`${filters.day}T00:00:00`); // midnight, local time
    const end = new Date(start.getTime() + 86_400_000);
    params.set('from', start.toISOString());
    params.set('to', end.toISOString());
  }
  return backend(`/v1/api-logs/?${params}`);
}

// GET /v1/dashboard/wallet/   both balances (test and live) and the latest transactions
export async function getWallet(showTest: boolean): Promise<Wallet> {
  return backend(`/v1/dashboard/wallet/?test=${showTest}`);
}

/* ---------------- Wallet top-ups (card payments through Stripe) ---------------- */

// pending: waiting for the card · processing: Stripe is working · paid · expired (5 minutes passed) · cancelled
export type TopUpStatus = 'pending' | 'processing' | 'paid' | 'expired' | 'cancelled';

export interface TopUpEvent {
  kind: string; // created, intent_created, card_submitted, payment_failed, paid, expired...
  text: string;
  source: 'server' | 'stripe' | 'browser';
  at: string;
}

export interface TopUp {
  id: string;
  amount: number;
  environment: Environment;
  status: TopUpStatus;
  provider: 'stripe' | 'test';
  card: string | null; // "Visa •••• 4242": never more than brand and last 4 digits
  failureReason: string | null;
  createdAt: string;
  expiresAt: string | null;
  paidAt: string | null;
  events?: TopUpEvent[];
}

// "card": pay with Stripe's card fields on our page. "test": no Stripe keys yet, use the fake payment page.
export type StartedTopUp =
  | { mode: 'card'; topUp: TopUp; clientSecret: string; publishableKey: string }
  | { mode: 'test'; topUp: TopUp; checkoutUrl: string };

// POST /v1/dashboard/wallet/top-up/   the server decides the amount and the 5-minute window
export async function startTopUp(amount: number, environment: Environment): Promise<StartedTopUp> {
  return backend('/v1/dashboard/wallet/top-up/', { method: 'POST', body: JSON.stringify({ amount, environment }) });
}

// GET /v1/dashboard/wallet/top-ups/   the latest top-ups with their logs
export async function listTopUps(): Promise<TopUp[]> {
  return backend('/v1/dashboard/wallet/top-ups/');
}

// GET /v1/dashboard/wallet/top-ups/<id>/   (also expires it on the server once its 5 minutes are over)
export async function getTopUp(id: string): Promise<TopUp> {
  return backend(`/v1/dashboard/wallet/top-ups/${id}/`);
}

// POST .../confirm/   the card went through: the server checks with Stripe and adds the money
export async function confirmTopUp(id: string): Promise<TopUp> {
  return backend(`/v1/dashboard/wallet/top-ups/${id}/confirm/`, { method: 'POST' });
}

// POST .../cancel/   the payment window was closed
export async function cancelTopUp(id: string): Promise<TopUp> {
  return backend(`/v1/dashboard/wallet/top-ups/${id}/cancel/`, { method: 'POST' });
}

// POST .../log/   a step that happened in the browser, for the payment's log (never changes the money)
export async function logTopUp(id: string, kind: 'form_opened' | 'card_submitted' | 'card_error' | 'closed', detail = ''): Promise<void> {
  await backend(`/v1/dashboard/wallet/top-ups/${id}/log/`, { method: 'POST', body: JSON.stringify({ kind, detail }) }).catch(() => undefined);
}

// GET /v1/dashboard/wallet/statement/   a PDF of one week or month
export async function downloadStatement(environment: Environment, period: 'week' | 'month', start: string): Promise<void> {
  await downloadFile(`/v1/dashboard/wallet/statement/?environment=${environment}&period=${period}&start=${start}`, getToken());
}

/* ---------------- Email settings ---------------- */

// Which optional emails the business gets. Account and security emails always go out.
export interface EmailPreferences {
  wallet: boolean; // top-up receipts, low balance, refunds
  deliveries: boolean; // a delivery was cancelled because no driver took it
  webhooks: boolean; // a webhook endpoint keeps failing
}

// GET /v1/dashboard/email-preferences/
export async function getEmailPreferences(): Promise<EmailPreferences> {
  return backend('/v1/dashboard/email-preferences/');
}

// PATCH /v1/dashboard/email-preferences/   e.g. {"wallet": false}
export async function saveEmailPreferences(changes: Partial<EmailPreferences>): Promise<EmailPreferences> {
  return backend('/v1/dashboard/email-preferences/', { method: 'PATCH', body: JSON.stringify(changes) });
}
