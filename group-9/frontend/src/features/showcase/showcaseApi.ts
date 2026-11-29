// The showcase page's calls (backend: backend/public_api/showcase.py). Only work while DEMO_MODE is on.

export interface ApiCall {
  method: string;
  path: string;
  auth: string | null;
  request: unknown;
  status: number;
  response: unknown;
}

export interface StepResult {
  step: number;
  title: string;
  explanation?: string;
  done: boolean;
  error?: string;
  calls: ApiCall[];
}

export interface ShowcaseState {
  business: string | null;
  paid: boolean;
  walletBalance: number | null; // the demo business's test wallet
  map: { pickup: { lat: number; lng: number }; dropoff: { lat: number; lng: number }; routeLine: [number, number][] } | null;
  driverOffers: { driver: string; vehicle: string; status: 'pending' | 'accepted' | 'rejected' | 'expired' | 'withdrawn'; at: string }[];
  delivery: {
    status: string;
    driver: { name: string; vehicle_type: string; vehicle_model: string; plate_number: string; rating: number } | null;
    driver_location: { lat: number; lng: number; heading?: number } | null;
    timeline: { status: string; state: string; at: string }[];
    proof_of_delivery: { photo_url: string } | null;
  } | null;
  notifications: { title: string; body: string; at: string }[];
  webhooks: { type: string; at: string; signatureValid: boolean }[];
  logs: { method: string; path: string; status: number; ms: number; at: string }[];
}

export class DemoOffError extends Error {}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 404) throw new DemoOffError('The showcase needs demo mode. Set DEMO_MODE=true for the backend and restart it.');
  if (response.status === 204) return null as T;
  const data = await response.json().catch(() => null);
  if (!response.ok && !(data && 'calls' in data)) throw new Error(data?.detail ?? 'The backend did not answer. Is it running?');
  return data as T;
}

export const runStep = (step: number) => call<StepResult>('/v1/showcase/step/', 'POST', { step });
export const getState = () => call<ShowcaseState>('/v1/showcase/state/');
export const resetDemo = () => call<null>('/v1/showcase/reset/', 'POST');
