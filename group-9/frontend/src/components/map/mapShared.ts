// Shared by both map versions (GoogleMap.tsx and LeafletMap.tsx): the props and the pin artwork.

export interface LatLng {
  lat: number;
  lng: number;
}

export interface DriverPin extends LatLng {
  heading?: number;
}

export interface MapProps {
  pickup: LatLng | null;
  dropoff: LatLng | null;
  routeLine?: [number, number][]; // the road to the drop-off, [[lat, lng], ...]
  driver?: DriverPin | null;
  vehicleType?: string | null;
  height?: number | string;
  /** Keep the camera on the driver while they move (customer tracking, driver app). */
  follow?: boolean;
  /** Room to keep clear on each side when framing the map, e.g. for a card drawn over it (pixels). */
  inset?: { top?: number; right?: number; bottom?: number; left?: number };
  /** Show + and − buttons (full-screen maps can leave them out: pinch and scroll still zoom). */
  zoomButtons?: boolean;
  className?: string;
  label?: string;
}

export const VEHICLE_GLYPH: Record<string, string> = {
  scooter: 'M5 16a2 2 0 1 0 0 .01M19 16a2 2 0 1 0 0 .01M7 16h8l3-6h-4M14 6h3',
  motorcycle: 'M5 16a2 2 0 1 0 0 .01M19 16a2 2 0 1 0 0 .01M7 16h8l3-6h-4M14 6h3',
  car: 'M4 15V12l2-4h12l2 4v3M4 15h16M7 18a1.5 1.5 0 1 0 0 .01M17 18a1.5 1.5 0 1 0 0 .01',
  van: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7 18a1.5 1.5 0 1 0 0 .01M17 18a1.5 1.5 0 1 0 0 .01',
  truck: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7 18a1.5 1.5 0 1 0 0 .01M17 18a1.5 1.5 0 1 0 0 .01',
};

export function pinHtml(kind: 'pickup' | 'dropoff') {
  const glyph =
    kind === 'pickup' ? '<path d="M4 9l1.5-4h13L20 9M4 9h16v10H4zM9 19v-5h6v5" />' : '<path d="M4 11l8-6 8 6M6 10v9h12v-9M10 19v-5h4v5" />';
  return `<div class="lm-pin lm-pin--${kind}"><svg viewBox="0 0 24 24" aria-hidden="true">${glyph}</svg></div>`;
}

export function driverHtml(vehicleType?: string | null) {
  const glyph = VEHICLE_GLYPH[vehicleType ?? 'car'] ?? VEHICLE_GLYPH.car;
  return `<div class="lm-driver"><span class="lm-driver-pulse"></span><span class="lm-driver-heading"></span><span class="lm-driver-dot"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${glyph}" /></svg></span></div>`;
}

export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const ease = (t: number) => 1 - Math.pow(1 - t, 3); // ease-out cubic
export const GLIDE_MS = 1400; // how long the driver pin takes to move to a new position
