// Everything the Aerrand admin page talks to. Admins are rows in the `aerrand_admins`
// collection; the backend checks every request (see backend/accounts/admin_api.py).
//
//   adminSignIn      -> POST  /v1/admin/login/
//   currentAdmin     -> GET   /v1/admin/me/
//   listRequests     -> GET   /v1/admin/verifications/
//   setCheck         -> PATCH /v1/admin/verifications/<id>/
//   approveRequest   -> POST  /v1/admin/verifications/<id>/approve/
//   rejectRequest    -> POST  /v1/admin/verifications/<id>/reject/
//   requestMoreInfo  -> POST  /v1/admin/verifications/<id>/request-info/
//   addNote          -> POST  /v1/admin/verifications/<id>/notes/

import { VerificationRequest as BusinessView } from '../verification/verificationApi';

export { LINKEDIN_RE, onVerificationsChanged } from '../verification/verificationApi';
export type { VerificationStatus } from '../verification/verificationApi';
import { downloadFile } from '../dashboard/statements';

export interface AdminUser {
  id: string;
  username: string;
  name: string;
}

export interface ReviewChecks {
  nameMatches: boolean;
  worksAtBusiness: boolean;
  profileLooksReal: boolean;
  websiteWorks: boolean;
}

export interface Note {
  id: string;
  author: string;
  text: string;
  at: string;
}

export interface ActivityItem {
  id: string;
  kind: 'submitted' | 'resubmitted' | 'approved' | 'rejected' | 'more_info' | 'note';
  text: string;
  actor: string;
  at: string;
}

// The admin sees the business's request plus private review data.
export interface VerificationRequest extends BusinessView {
  checks: ReviewChecks;
  notes: Note[];
  activity: ActivityItem[];
}

/* ---------------- Sign in ---------------- */

// Kept for this browser session only, separate from any business login.
const TOKEN_KEY = 'pk-admin-token';

function getToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

async function adminFetch(path: string, method = 'GET', body?: unknown) {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken() ?? ''}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach the server. Check that the backend is running.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // DRF errors look like {"detail": "..."} or {"field": ["..."]}.
    const first = data && (data.detail ?? Object.values(data).flat()[0]);
    throw new Error(typeof first === 'string' ? first : 'Something went wrong. Try again.');
  }
  return data;
}

export async function adminSignIn(username: string, password: string): Promise<AdminUser> {
  const data = await adminFetch('/v1/admin/login/', 'POST', { username: username.trim(), password });
  try {
    sessionStorage.setItem(TOKEN_KEY, data.token);
  } catch {
    /* storage blocked: signed in until the page reloads */
  }
  return data.admin;
}

export async function currentAdmin(): Promise<AdminUser | null> {
  if (!getToken()) return null;
  try {
    return await adminFetch('/v1/admin/me/');
  } catch {
    adminSignOut();
    return null;
  }
}

export function adminSignOut() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------------- Verification review ---------------- */

export async function listRequests(): Promise<VerificationRequest[]> {
  return adminFetch('/v1/admin/verifications/');
}

export async function setCheck(id: string, key: keyof ReviewChecks, value: boolean): Promise<VerificationRequest> {
  return adminFetch(`/v1/admin/verifications/${id}/`, 'PATCH', { checks: { [key]: value } });
}

export async function approveRequest(id: string): Promise<VerificationRequest> {
  return adminFetch(`/v1/admin/verifications/${id}/approve/`, 'POST', {});
}

export async function rejectRequest(id: string, reason: string): Promise<VerificationRequest> {
  return adminFetch(`/v1/admin/verifications/${id}/reject/`, 'POST', { reason });
}

export async function requestMoreInfo(id: string, message: string): Promise<VerificationRequest> {
  return adminFetch(`/v1/admin/verifications/${id}/request-info/`, 'POST', { message });
}

export async function addNote(id: string, text: string): Promise<VerificationRequest> {
  return adminFetch(`/v1/admin/verifications/${id}/notes/`, 'POST', { text });
}

/* ---------------- Automatic checks shown to the reviewer ---------------- */

const FREE_MAIL = ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'live.com', 'aol.com', 'proton.me', 'protonmail.com'];

export function domainOf(url: string) {
  try {
    return new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

export function emailCheck(email: string, website: string): { tone: 'good' | 'warn' | 'bad'; text: string } {
  const d = email.split('@')[1]?.toLowerCase() ?? '';
  if (FREE_MAIL.includes(d)) return { tone: 'bad', text: `Personal email (${d})` };
  const site = domainOf(website);
  if (site && (d === site || d.endsWith(`.${site}`))) return { tone: 'good', text: 'Work email matches website' };
  return { tone: 'warn', text: site ? `Email domain differs from ${site}` : 'No website to compare' };
}

/* ---------------- Payments (invoice bookings) ---------------- */

export interface UnpaidInvoice {
  errand_id: string;
  business: string;
  reference: string | null;
  dropoff: string;
  stops: number;
  total: string;
  method: string;
  test_mode: boolean;
  created_at: string;
}

export async function listUnpaidInvoices(): Promise<UnpaidInvoice[]> {
  return adminFetch('/v1/admin/payments/');
}

export async function markInvoicePaid(errandId: string): Promise<UnpaidInvoice> {
  return adminFetch(`/v1/admin/payments/${errandId}/mark-paid/`, 'POST', {});
}

/* ---------------- Businesses and overview ---------------- */

export interface AdminBusiness {
  id: string;
  name: string;
  business: string;
  email: string;
  status: 'pending' | 'approved' | 'rejected' | 'suspended';
  activeKeys: number;
  deliveries: number;
  liveBalance: number; // wallet balances (fake money)
  testBalance: number;
  lastApiUse: string | null;
  joinedAt: string;
}

export interface AdminOverview {
  pendingApprovals: number;
  deliveriesToday: number;
  liveDeliveriesToday: number;
  apiCallsToday: number;
  apiErrorsToday: number;
  failedWebhooksToday: number;
  webhooksGivenUp: number;
  suspendedBusinesses: number;
}

export async function listBusinesses(): Promise<AdminBusiness[]> {
  return adminFetch('/v1/admin/businesses/');
}

export async function setSuspended(id: string, suspend: boolean): Promise<AdminBusiness> {
  return adminFetch(`/v1/admin/businesses/${id}/${suspend ? 'suspend' : 'unsuspend'}/`, 'POST', {});
}

export async function getAdminOverview(): Promise<AdminOverview> {
  return adminFetch('/v1/admin/overview/');
}

/* ---------------- Fake drivers ---------------- */

export interface AdminDriver {
  id: string; // drv_001
  name: string;
  phone: string;
  rating: number;
  vehicleType: string;
  vehicleModel: string;
  plate: string;
  totalDeliveries: number;
  online: boolean;
  autoAnswer: boolean; // answers offers by itself; off = an admin answers here
  acceptChance: number; // percent, for automatic answers
  state: 'offline' | 'available' | 'offered' | 'busy';
  job: { reference: string | null; status: string; dropoff: string; stops: number; business: string } | null;
}

export interface DriverOffer {
  id: string;
  driverId: string;
  driverName: string;
  status: 'pending' | 'accepted' | 'rejected' | 'expired' | 'withdrawn';
  answeredBy: string | null; // "driver", "admin:<username>" or "timeout"
  expiresAt: string;
  answeredAt: string | null;
  createdAt: string;
  business?: string;
  reference?: string | null;
  pickup?: string;
  dropoff?: string;
  stops?: number;
  vehicleType?: string;
  total?: number;
  testMode?: boolean;
}

export interface DriversData {
  drivers: AdminDriver[];
  pendingOffers: DriverOffer[];
  recentOffers: DriverOffer[];
}

export async function listDrivers(): Promise<DriversData> {
  return adminFetch('/v1/admin/drivers/');
}

export async function updateDriver(id: string, changes: Partial<Pick<AdminDriver, 'online' | 'autoAnswer' | 'acceptChance'>>): Promise<AdminDriver> {
  return adminFetch(`/v1/admin/drivers/${id}/`, 'PATCH', changes);
}

export async function answerOffer(offerId: string, accept: boolean): Promise<DriverOffer> {
  return adminFetch(`/v1/admin/driver-offers/${offerId}/${accept ? 'accept' : 'reject'}/`, 'POST', {});
}

/* ---------------- API usage ---------------- */

export interface ApiUsage {
  days: number;
  totals: { requests: number; errors: number; errorRate: number; avgMs: number; p95Ms: number; businesses: number };
  daily: { day: string; requests: number; errors: number }[];
  businesses: { id: string; business: string; requests: number; errors: number; errorRate: number; avgMs: number; live: number; test: number; lastCall: string }[];
  endpoints: { endpoint: string; requests: number; errors: number; errorRate: number; avgMs: number }[];
  errorCodes: { code: string; count: number }[];
}

export async function getApiUsage(days: number): Promise<ApiUsage> {
  return adminFetch(`/v1/admin/api-usage/?days=${days}`);
}

/* ---------------- Wallets ---------------- */

export type WalletKind = 'topup' | 'charge' | 'refund' | 'adjustment';

export interface AdminWalletTransaction {
  id: string;
  businessId: string;
  business: string;
  environment: 'test' | 'live';
  type: WalletKind;
  amount: number;
  balanceAfter: number;
  reference: string | null;
  description: string;
  errandIds: string[];
  refundable: boolean;
  at: string;
}

export interface Paged<T> {
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  rows: T[];
}

type Totals = Record<WalletKind, number>;

export interface WalletOverview {
  totals: Totals;
  liveTotals: Totals;
  walletsInUse: number;
  recent: AdminWalletTransaction[];
}

export interface WalletBusiness {
  businessId: string;
  business: string;
  owner: string;
  email: string;
  status: AdminBusiness['status'];
  live: number;
  test: number;
  low: boolean;
  transactions: number;
  lastActivity: string | null;
}

export type WalletFilter = 'all' | 'active' | 'low' | 'unused';
export type WalletSort = 'activity' | 'name' | 'live' | 'test';

const query = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '') as [string, string][]).toString();

export async function getWalletOverview(): Promise<WalletOverview> {
  return adminFetch('/v1/admin/wallet/');
}

export async function listWalletBusinesses(p: { q?: string; filter?: WalletFilter; sort?: WalletSort; page?: number; pageSize?: number }): Promise<Paged<WalletBusiness>> {
  return adminFetch(`/v1/admin/wallet/businesses/?${query({ q: p.q, filter: p.filter, sort: p.sort, page: p.page, page_size: p.pageSize })}`);
}

export async function listWalletTransactions(p: { business?: string; environment?: string; kind?: string; page?: number; pageSize?: number }): Promise<Paged<AdminWalletTransaction>> {
  return adminFetch(`/v1/admin/wallet/transactions/?${query({ business: p.business, environment: p.environment, kind: p.kind, page: p.page, page_size: p.pageSize })}`);
}

/* ---------------- One business ---------------- */

export interface BusinessDetail {
  id: string;
  business: string;
  name: string;
  email: string;
  status: AdminBusiness['status'];
  joinedAt: string;
  verification: { status: string; website: string | null; businessType: string | null; city: string | null; phone: string | null } | null;
  wallet: { live: number; test: number; lowBalance: number; liveTotals: Totals; testTotals: Totals; transactions: number; lastActivity: string | null };
  deliveries: { total: number; live: number; inProgress: number; delivered: number; cancelled: number };
  keys: { prefix: string; name: string; environment: 'test' | 'live'; status: string; lastUsedAt: string | null; createdAt: string }[];
  api: { requests7d: number; errors7d: number; lastCall: string | null };
}

export interface BusinessDelivery {
  id: string;
  reference: string | null;
  status: string;
  dropoff: string;
  stops: number;
  total: number;
  price: number;
  payout: number; // the Aerrander's pay for the whole route, before tips (0 for bookings made before the pricing spec)
  paymentMethod: string;
  paid: boolean;
  refunded: boolean;
  driver: string | null;
  testMode: boolean;
  createdAt: string;
}

export async function getBusinessDetail(id: string): Promise<BusinessDetail> {
  return adminFetch(`/v1/admin/businesses/${id}/`);
}

export async function listBusinessDeliveries(id: string, p: { environment?: string; page?: number; pageSize?: number }): Promise<Paged<BusinessDelivery>> {
  return adminFetch(`/v1/admin/businesses/${id}/deliveries/?${query({ environment: p.environment, page: p.page, page_size: p.pageSize })}`);
}

export async function adjustWallet(businessId: string, environment: 'test' | 'live', amount: number, reason: string): Promise<AdminWalletTransaction> {
  return adminFetch('/v1/admin/wallet/adjust/', 'POST', { businessId, environment, amount, reason });
}

export async function refundCharge(transactionId: string, reason: string): Promise<{ refunds: AdminWalletTransaction[] }> {
  return adminFetch(`/v1/admin/wallet/transactions/${transactionId}/refund/`, 'POST', { reason });
}

export async function downloadBusinessStatement(businessId: string, environment: 'test' | 'live', period: 'week' | 'month', start: string) {
  await downloadFile(`/v1/admin/wallet/statement/?business=${businessId}&environment=${environment}&period=${period}&start=${start}`, getToken());
}

/* ---------------- Driver app ---------------- */

export interface DriverChoice {
  id: string;
  name: string;
  vehicleType: string;
  vehicleModel: string;
  rating: number;
  busy: boolean;
  online: boolean;
  takenOver: boolean;
}

export interface DriverAppStop {
  errandId: string;
  reference: string | null;
  status: string;
  dropoff: string;
  dropoffPoint: { lat: number; lng: number };
  receiver: string | null;
  phone: string | null;
  preference: string | null;
  instructions: string | null;
  deliveryNote: string | null;
  items: string | null;
  deliveryCode: string;
  routeLine: [number, number][];
}

export interface DriverAppState {
  driver: {
    id: string;
    name: string;
    rating: number;
    vehicleType: string;
    vehicleModel: string;
    plate: string;
    totalDeliveries: number;
    online: boolean;
    takenOver: boolean;
    location: { lat: number; lng: number };
  };
  offer: (DriverOffer & { distanceKm?: string | null }) | null;
  job: {
    business: string;
    testMode: boolean;
    pickup: string;
    pickupPoint: { lat: number; lng: number };
    pickupContact: string | null;
    pickupInstructions: string | null;
    stops: DriverAppStop[];
    nextAction: string | null;
    driverLocation: { lat: number; lng: number; heading?: number } | null;
    phase: 'pickup' | 'dropoff';
  } | null;
}

export const listDriverChoices = (): Promise<DriverChoice[]> => adminFetch('/v1/admin/driver-app/');
export const getDriverApp = (id: string): Promise<DriverAppState> => adminFetch(`/v1/admin/driver-app/${id}/`);
export const takeOverDriver = (id: string, on: boolean): Promise<DriverAppState> => adminFetch(`/v1/admin/driver-app/${id}/take-over/`, 'POST', { on });
export const driverNextStep = (id: string): Promise<DriverAppState> => adminFetch(`/v1/admin/driver-app/${id}/next/`, 'POST', {});

/* ---------------- Emails (backend/emails) ---------------- */

export type EmailStatus = 'queued' | 'sent' | 'failed' | 'skipped' | 'not_sent';

export interface EmailLogRow {
  id: string;
  kind: string;
  title: string;
  category: string;
  business: string | null;
  to: string; // who it was for
  sentTo: string | null; // where it really went (the test inbox while testing)
  subject: string;
  status: EmailStatus;
  detail: string | null;
  at: string;
}

export interface EmailLogPage extends Paged<EmailLogRow> {
  sending: boolean; // false = no Resend key, nothing really goes out
  testInbox: string | null;
  from: string;
}

export interface EmailTemplate {
  kind: string;
  title: string;
  category: string;
}

export interface EmailPreview extends EmailTemplate {
  subject: string;
  html: string;
  text: string;
}

export const listEmails = (p: { status?: string; page?: number; pageSize?: number }): Promise<EmailLogPage> =>
  adminFetch(`/v1/admin/emails/?${query({ status: p.status, page: p.page, page_size: p.pageSize })}`);
export const listEmailTemplates = (): Promise<EmailTemplate[]> => adminFetch('/v1/admin/emails/previews/');
export const getEmailPreview = (kind: string): Promise<EmailPreview> => adminFetch(`/v1/admin/emails/previews/${kind}/`);
export const sendEmailSample = (kind: string): Promise<{ status: EmailStatus; to: string; detail: string | null }> =>
  adminFetch(`/v1/admin/emails/previews/${kind}/send/`, 'POST', {});

/* ---------------- Pricing (Pricing Engine Spec v2.0) ---------------- */

export interface PricingSetting {
  key: string;
  label: string;
  group: string;
  kind: 'money' | 'rate' | 'km' | 'count'; // rate: 0.67 means 67%
  value: number;
  default: number;
  changed: boolean;
  min: number;
  max: number;
  help: string;
}

export interface PricingPage {
  settings: PricingSetting[];
  example: {
    description: string;
    lines: { label: string; amount: number }[];
    routePrice: number;
    hst: number;
    chargeTotal: number;
    aerranderPayout: number;
  };
  updatedBy: string | null;
  updatedAt: string | null;
}

export const getPricing = (): Promise<PricingPage> => adminFetch('/v1/admin/pricing/');
export const savePricing = (values: Record<string, number>): Promise<PricingPage> => adminFetch('/v1/admin/pricing/', 'PATCH', { values });
export const resetPricing = (): Promise<PricingPage> => adminFetch('/v1/admin/pricing/', 'PATCH', { reset: true });

/* ---------------- Card payments (wallet top-ups through Stripe) ---------------- */

export type CardPaymentStatus = 'pending' | 'processing' | 'paid' | 'expired' | 'cancelled';

export interface CardPayment {
  id: string;
  business: string;
  businessId: string;
  amount: number;
  environment: 'test' | 'live';
  status: CardPaymentStatus;
  provider: 'stripe' | 'test';
  card: string | null;
  failureReason: string | null;
  createdAt: string;
  expiresAt: string | null;
  paidAt: string | null;
  stripeUrl: string | null;
  paymentIntent: string | null;
  events?: { kind: string; text: string; source: 'server' | 'stripe' | 'browser'; at: string }[];
}

export interface CardPaymentsPage extends Paged<CardPayment> {
  counts: Record<CardPaymentStatus, number>;
  paidTotal: number;
  stripe: boolean; // false = no Stripe keys, top-ups use the test payment page
  windowMinutes: number;
}

export const listCardPayments = (p: { status?: string; page?: number; pageSize?: number }): Promise<CardPaymentsPage> =>
  adminFetch(`/v1/admin/card-payments/?${query({ status: p.status, page: p.page, page_size: p.pageSize })}`);
export const getCardPayment = (id: string): Promise<CardPayment> => adminFetch(`/v1/admin/card-payments/${id}/`);
