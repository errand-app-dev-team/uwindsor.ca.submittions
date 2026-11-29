/// <reference types="vite/client" />
/// <reference types="google.maps" />

interface ImportMetaEnv {
  /** Google Maps JavaScript API key (frontend/.env.local). Optional: without it the maps use OpenStreetMap. */
  readonly VITE_GOOGLE_MAPS_API_KEY?: string;
}
