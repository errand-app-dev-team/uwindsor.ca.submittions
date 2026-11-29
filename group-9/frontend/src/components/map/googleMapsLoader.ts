// Loads the Google Maps JavaScript API once for the whole page.
//
// If Google refuses the key (wrong key, Maps JavaScript API not enabled, or the site isn't allowed),
// Google calls window.gm_authFailure. We remember that, and LiveMap switches to OpenStreetMap.

let loading: Promise<void> | null = null;
let authFailed = false;
const failListeners = new Set<() => void>();

declare global {
  interface Window {
    gm_authFailure?: () => void;
    __aerrandMapsReady?: () => void;
  }
}

export function googleMapsKey(): string {
  return (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';
}

export function googleMapsFailed() {
  return authFailed;
}

export function onGoogleMapsFailure(listener: () => void) {
  failListeners.add(listener);
  if (authFailed) listener();
  return () => failListeners.delete(listener);
}

function fail() {
  authFailed = true;
  failListeners.forEach((listener) => listener());
}

export function loadGoogleMaps(): Promise<void> {
  if (typeof window.google?.maps?.importLibrary === 'function') return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    window.gm_authFailure = fail;
    window.__aerrandMapsReady = () => resolve();
    const script = document.createElement('script');
    const params = new URLSearchParams({ key: googleMapsKey(), v: 'weekly', loading: 'async', callback: '__aerrandMapsReady' });
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.async = true;
    script.onerror = () => {
      fail();
      reject(new Error('Google Maps could not load.'));
    };
    document.head.appendChild(script);
  });
  return loading;
}
