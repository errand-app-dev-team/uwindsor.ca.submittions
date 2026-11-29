// Shapes follow the Aerrand Developer API TRD (sections 5.1, 5.9, 5.13 and 6).

export type Environment = 'live' | 'test';

export const SCOPES = [
  { id: 'quotes:read', label: 'Get quotes', hint: 'Price a route before booking' },
  { id: 'aerrands:read', label: 'Read aerrands', hint: 'List, view and track deliveries' },
  { id: 'aerrands:write', label: 'Create and update aerrands', hint: 'Book new deliveries and change them afterwards' },
  { id: 'aerrands:cancel', label: 'Cancel aerrands', hint: 'Cancel and get a refund to your wallet' },
  { id: 'wallet:read', label: 'Read wallet', hint: 'See balance and transactions' },
  { id: 'webhooks:manage', label: 'Manage webhooks', hint: 'Add, change and test endpoints' },
] as const;

export type Scope = (typeof SCOPES)[number]['id'];

export type KeyStatus = 'active' | 'rotating' | 'revoked' | 'expired';

export interface ApiKey {
  id: string;
  name: string;
  prefix: string; // e.g. aer_live_7Kc2Qm
  environment: Environment;
  scopes: Scope[];
  status: KeyStatus;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

export interface CreateKeyInput {
  name: string;
  environment: Environment;
  scopes: Scope[];
  expiresInDays: number | null;
}

export interface CreatedKey {
  key: ApiKey;
  secret: string; // full key, shown once
}

// Event types from Aerrand's document, section 7e.
export const WEBHOOK_EVENTS = [
  'errand.payment_confirmed',
  'errand.accepted',
  'errand.arrived_pickup',
  'errand.in_transit',
  'errand.arrived_dropoff',
  'errand.delivered',
  'errand.cancelled',
  'errand.dropoff_updated',
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface WebhookEndpoint {
  id: string;
  url: string;
  description: string;
  events: WebhookEvent[] | ['*'];
  enabled: boolean;
  disabledReason: string | null;
  lastDelivery: { at: string; status: number } | null;
  createdAt: string;
}

export interface WebhookDelivery {
  id: string;
  eventId: string;
  type: WebhookEvent | 'webhook.test';
  status: number | null; // null = no answer (timeout or connection error)
  error: string | null; // why it failed, e.g. "ConnectTimeout"
  nextRetryAt: string | null; // when we'll try again, if it failed
  latencyMs: number;
  attempt: number;
  at: string;
  testMode: boolean;
}

// Statuses from Aerrand's document, section 7b.
export type AerrandStatus =
  | 'pending_payment'
  | 'pending'
  | 'broadcasted'
  | 'accepted'
  | 'arrived'
  | 'picked_up'
  | 'in_transit'
  | 'arrived_dropoff'
  | 'delivered'
  | 'cancelled';

// One delivery, as GET /v1/dashboard/errands/ returns it.
export interface Aerrand {
  id: string;
  channel: 'api' | 'business';
  reference: string | null;
  status: AerrandStatus;
  pickup: string;
  dropoff: string;
  stops: number;
  items: string | null;
  vehicleType: string | null;
  total: number;
  price: number;
  paid: boolean;
  paymentMethod: string; // wallet, invoice or checkout_link
  refunded: boolean; // cancelled and the money went back to the wallet
  cancelReason: string | null;
  keyPrefix: string | null;
  testMode: boolean;
  driver: { name: string; vehicleType: string; vehicleModel: string; plate: string; rating: number } | null;
  proofPhotoUrl: string | null;
  scheduledAt: string | null; // a delivery booked for later stays "pending" until 15 minutes before
  // For the live map
  pickupPoint: { lat: number; lng: number } | null;
  dropoffPoint: { lat: number; lng: number } | null;
  driverLocation: { lat: number; lng: number; heading?: number } | null;
  routeLine: [number, number][];
  timeline: { status: AerrandStatus; state: string; at: string }[];
  createdAt: string;
}

export interface AppNotification {
  id: string;
  kind: 'booked' | 'driver_assigned' | 'delivered' | 'cancelled' | 'refunded' | 'wallet' | 'wallet_empty';
  title: string;
  body: string;
  errandId: string;
  testMode: boolean;
  read: boolean;
  createdAt: string;
}

export interface ApiLog {
  id: string; // request id
  at: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  path: string;
  status: number;
  errorCode: string | null; // e.g. "insufficient_scope" when the request failed
  latencyMs: number;
  keyPrefix: string;
  environment: Environment;
}

export interface WalletTransaction {
  id: string;
  type: 'topup' | 'charge' | 'refund' | 'adjustment';
  amount: number; // money in is positive, money out negative
  balanceAfter: number;
  reference: string | null; // the business's order number
  description: string;
  errandIds: string[];
  testMode: boolean;
  at: string;
}

export interface Wallet {
  currency: 'CAD';
  live: { balance: number };
  test: { balance: number };
  lowBalance: number; // below this the page warns
  minTopUp: number;
  maxTopUp: number;
  transactions: WalletTransaction[];
}
