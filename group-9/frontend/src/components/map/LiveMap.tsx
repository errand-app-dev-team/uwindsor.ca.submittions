import { useEffect, useState } from 'react';
import GoogleMap from './GoogleMap';
import LeafletMap from './LeafletMap';
import { googleMapsFailed, googleMapsKey, onGoogleMapsFailure } from './googleMapsLoader';
import { MapProps } from './mapShared';
import './live-map.css';

export type { DriverPin, LatLng } from './mapShared';

/*
  The delivery map used everywhere (customer tracking, dashboard, showcase, driver app).
  Google Maps when VITE_GOOGLE_MAPS_API_KEY is set (frontend/.env.local); OpenStreetMap otherwise,
  or if Google refuses the key. Both look and behave the same.
*/
export default function LiveMap(props: MapProps) {
  const [useGoogle, setUseGoogle] = useState(() => Boolean(googleMapsKey()) && !googleMapsFailed());

  useEffect(() => {
    if (!useGoogle) return;
    const stop = onGoogleMapsFailure(() => {
      console.warn('Google Maps refused the key (is the Maps JavaScript API enabled?). Showing OpenStreetMap instead.');
      setUseGoogle(false);
    });
    return () => {
      stop();
    };
  }, [useGoogle]);

  return useGoogle ? <GoogleMap {...props} onFail={() => setUseGoogle(false)} /> : <LeafletMap {...props} />;
}
