// The customer tracking page's one call: GET /v1/errands/{id}/public (no login, the id is the token).
// Shape: Aerrand API document, section 7d, plus route_line / scheduled_at / delivered_at for the map.

export interface PublicErrand {
  errand_id: string;
  status: string;
  pickup: { label: string; lat: string; lng: string };
  dropoff: { label: string; lat: string; lng: string };
  driver: { name: string; image: string | null; vehicle_model: string; vehicle_type: string; plate_number: string } | null;
  driver_lat: string | null;
  driver_lng: string | null;
  timeline: { at: string; state: string; status?: string }[];
  created_at: string;
  route_line: [number, number][];
  scheduled_at: string | null;
  delivered_at: string | null;
}

/** The delivery, or null if there's no delivery with this id. Throws if the server can't be reached. */
export async function getPublicErrand(errandId: string): Promise<PublicErrand | null> {
  const response = await fetch(`/v1/errands/${encodeURIComponent(errandId)}/public`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Tracking answered ${response.status}`);
  const body = await response.json();
  return body.data as PublicErrand;
}
