// Business verification, business side. The business sends its details and LinkedIn profile;
// Aerrand staff review it in Django admin (http://127.0.0.1:8000/admin/).
//
//   getMyVerification  -> GET  /v1/auth/verification/   (404 = not sent yet)
//   submitVerification -> POST /v1/auth/verification/   (first time or resubmit)

import { getToken } from '../auth/authService';

export type VerificationStatus = 'not_submitted' | 'pending' | 'more_info' | 'approved' | 'rejected';

export const BUSINESS_TYPES = [
  'Online marketplace',
  'E-commerce store',
  'Restaurant or grocery',
  'Pharmacy',
  'Warehouse or 3PL',
  'Other',
] as const;

export const VOLUMES = ['Under 50 a month', '50–200 a month', '200–1,000 a month', 'Over 1,000 a month'] as const;

// Same rule as the backend.
export const LINKEDIN_RE = /^https:\/\/(www\.|[a-z]{2}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]{3,100}\/?$/;

export interface VerificationInput {
  business: {
    name: string;
    website: string;
    type: (typeof BUSINESS_TYPES)[number] | '';
    city: string;
    monthlyVolume: (typeof VOLUMES)[number] | '';
    description: string;
  };
  applicant: {
    name: string;
    title: string;
    linkedinUrl: string;
    email: string;
    phone: string;
  };
  confirmed: boolean;
}

export interface VerificationRequest extends Omit<VerificationInput, 'confirmed'> {
  id: string;
  status: Exclude<VerificationStatus, 'not_submitted'>;
  messageToBusiness: string | null; // reason for rejection, or what info is missing
  submittedAt: string;
  updatedAt: string;
}

// Lets the dashboard refresh the status right after the business submits.
const CHANGED = 'pk-verification-changed';
export function onVerificationsChanged(callback: () => void) {
  window.addEventListener(CHANGED, callback);
  return () => window.removeEventListener(CHANGED, callback);
}

async function call(method: 'GET' | 'POST', body?: unknown) {
  let response: Response;
  try {
    response = await fetch('/v1/auth/verification/', {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken() ?? ''}` },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Check that the backend is running.');
  }
  const data = await response.json().catch(() => null);
  return { response, data };
}

// The signed-in business's request, or null if they haven't sent one.
export async function getMyVerification(): Promise<VerificationRequest | null> {
  const { response, data } = await call('GET');
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Could not load your verification status.');
  return data;
}

export async function submitVerification(input: VerificationInput): Promise<VerificationRequest> {
  const { response, data } = await call('POST', {
    business_name: input.business.name.trim(),
    website: input.business.website.trim(),
    business_type: input.business.type,
    city: input.business.city.trim(),
    monthly_volume: input.business.monthlyVolume,
    description: input.business.description.trim(),
    applicant_name: input.applicant.name.trim(),
    applicant_title: input.applicant.title.trim(),
    linkedin_url: input.applicant.linkedinUrl.trim(),
    phone: input.applicant.phone.trim(),
    confirmed: input.confirmed,
  });
  if (!response.ok) {
    // DRF errors look like {"detail": "..."} or {"field": ["..."]}.
    const first = data && (data.detail ?? Object.values(data).flat()[0]);
    throw new Error(typeof first === 'string' ? first : 'Could not send your details. Try again.');
  }
  window.dispatchEvent(new Event(CHANGED));
  return data;
}
