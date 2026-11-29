import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './live-map.css';

import { MapProps as Props, driverHtml, pinHtml } from './mapShared';

// OpenStreetMap's own tiles (free, no key; attribution required). Softened with a CSS filter in live-map.css.
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const GLIDE_MS = 1400; // how long the driver pin takes to move to a new position

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function pinIcon(kind: 'pickup' | 'dropoff') {
  return L.divIcon({ className: 'lm-pin-wrap', html: pinHtml(kind), iconSize: [40, 48], iconAnchor: [20, 46] });
}

function driverIcon(vehicleType?: string | null) {
  return L.divIcon({ className: 'lm-driver-wrap', html: driverHtml(vehicleType), iconSize: [56, 56], iconAnchor: [28, 28] });
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3); // ease-out cubic

/*
  The OpenStreetMap version of the live map (Leaflet), used when there's no Google Maps key or Google
  fails to load. Same look and behaviour as GoogleMap.tsx.
*/
export default function LeafletMap({
  pickup,
  dropoff,
  routeLine,
  driver,
  vehicleType,
  height = 260,
  follow = false,
  inset,
  zoomButtons = true,
  className = '',
  label = 'Delivery map',
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<{ pickup?: L.Marker; dropoff?: L.Marker; route?: L.Polyline; halo?: L.Polyline; driver?: L.Marker }>({});
  const glide = useRef<number | null>(null);
  const userMoved = useRef(false);
  const fitted = useRef('');
  const pad = (extra: number) => ({
    paddingTopLeft: [extra + (inset?.left ?? 0), extra + (inset?.top ?? 0)] as L.PointTuple,
    paddingBottomRight: [extra + (inset?.right ?? 0), extra + (inset?.bottom ?? 0)] as L.PointTuple,
  });

  // Create the map once.
  useEffect(() => {
    if (!box.current || map.current) return;
    const m = L.map(box.current, { zoomControl: false, attributionControl: true, scrollWheelZoom: false, zoomSnap: 0.25 });
    L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(m);
    if (zoomButtons) L.control.zoom({ position: 'topright' }).addTo(m);
    m.setView([42.3149, -83.0364], 13, { animate: false });
    m.on('dragstart zoomstart', (e) => {
      // Only count moves made by a person, not by our own fitBounds/panTo.
      if ((e as L.LeafletEvent & { originalEvent?: Event }).originalEvent || e.type === 'dragstart') userMoved.current = true;
    });
    map.current = m;
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(box.current);
    return () => {
      resize.disconnect();
      if (glide.current) cancelAnimationFrame(glide.current);
      m.remove();
      map.current = null;
      layers.current = {};
      fitted.current = ''; // a new map (React may mount twice in development) must be framed again
      userMoved.current = false;
    };
  }, []);

  // Pins and route.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const l = layers.current;
    if (pickup) {
      if (!l.pickup) l.pickup = L.marker([pickup.lat, pickup.lng], { icon: pinIcon('pickup'), keyboard: false, title: 'Pickup' }).addTo(m);
      else l.pickup.setLatLng([pickup.lat, pickup.lng]);
    }
    if (dropoff) {
      if (!l.dropoff) l.dropoff = L.marker([dropoff.lat, dropoff.lng], { icon: pinIcon('dropoff'), keyboard: false, title: 'Drop-off' }).addTo(m);
      else l.dropoff.setLatLng([dropoff.lat, dropoff.lng]);
    }
    const line: [number, number][] =
      routeLine && routeLine.length > 1 ? routeLine : pickup && dropoff ? [[pickup.lat, pickup.lng], [dropoff.lat, dropoff.lng]] : [];
    const roadKnown = Boolean(routeLine && routeLine.length > 1);
    if (line.length > 1) {
      if (!l.halo) {
        l.halo = L.polyline(line, { className: 'lm-route-halo', weight: 9, interactive: false }).addTo(m);
        l.route = L.polyline(line, { className: roadKnown ? 'lm-route' : 'lm-route lm-route--guess', weight: 4, interactive: false }).addTo(m);
      } else {
        l.halo.setLatLngs(line);
        l.route?.setLatLngs(line);
        l.route?.getElement()?.classList.toggle('lm-route--guess', !roadKnown);
      }
    }
    // Frame everything once (and again when the road arrives), unless the person has moved the map.
    // Re-frame when the places, the road, or the space a card covers change (not on every driver move).
    const key = `${pickup?.lat},${dropoff?.lat},${line.length}|${Math.round((inset?.bottom ?? 0) / 40)},${inset?.left ?? 0}`;
    if (fitted.current !== key && !userMoved.current && line.length > 1) {
      const first = fitted.current === '';
      fitted.current = key;
      const bounds = L.latLngBounds(line);
      // The first view appears instantly; later changes (the road arriving) glide.
      m.fitBounds(bounds, { ...pad(36), animate: !first && !reducedMotion(), maxZoom: 16 });
    } else if (!fitted.current && pickup) {
      m.setView([pickup.lat, pickup.lng], 14);
    }
  }, [pickup?.lat, pickup?.lng, dropoff?.lat, dropoff?.lng, routeLine, inset?.top, inset?.right, inset?.bottom, inset?.left]);

  // The driver: glide to each new position instead of jumping.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const l = layers.current;
    if (!driver) {
      l.driver?.remove();
      l.driver = undefined;
      return;
    }
    const target = L.latLng(driver.lat, driver.lng);
    if (!l.driver) {
      l.driver = L.marker(target, { icon: driverIcon(vehicleType), keyboard: false, zIndexOffset: 1000, title: 'Driver' }).addTo(m);
    } else {
      l.driver.setIcon(driverIcon(vehicleType));
    }
    const marker = l.driver;
    const arrow = marker.getElement()?.querySelector<HTMLElement>('.lm-driver-heading');
    if (arrow) arrow.style.transform = `rotate(${driver.heading ?? 0}deg)`;

    const from = marker.getLatLng();
    if (glide.current) cancelAnimationFrame(glide.current);
    if (reducedMotion() || from.distanceTo(target) < 1) {
      marker.setLatLng(target);
    } else {
      const start = performance.now();
      const stepFrame = (now: number) => {
        const t = Math.min(1, (now - start) / GLIDE_MS);
        const k = ease(t);
        marker.setLatLng([from.lat + (target.lat - from.lat) * k, from.lng + (target.lng - from.lng) * k]);
        if (t < 1) glide.current = requestAnimationFrame(stepFrame);
      };
      glide.current = requestAnimationFrame(stepFrame);
    }
    // Keep the driver in view (clear of any card over the map), moving the camera only when needed.
    if (follow && !userMoved.current) m.panInside(target, { ...pad(70), animate: !reducedMotion(), duration: GLIDE_MS / 1000 });
  }, [driver?.lat, driver?.lng, driver?.heading, vehicleType, follow]);

  function recenter() {
    const m = map.current;
    if (!m) return;
    userMoved.current = false;
    const points: [number, number][] = [];
    if (pickup) points.push([pickup.lat, pickup.lng]);
    if (dropoff) points.push([dropoff.lat, dropoff.lng]);
    if (driver) points.push([driver.lat, driver.lng]);
    if (follow && driver) m.flyTo([driver.lat, driver.lng], Math.max(m.getZoom(), 15), { duration: 0.8 });
    else if (points.length) m.flyToBounds(L.latLngBounds(points), { ...pad(40), duration: 0.8, maxZoom: 16 });
  }

  return (
    <div className={`lm ${className}`} style={{ height }} role="region" aria-label={label}>
      <div ref={box} className="lm-canvas" />
      <button type="button" className="lm-recenter" onClick={recenter} aria-label="Recenter the map">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
          <circle cx="12" cy="12" r="5" />
        </svg>
      </button>
    </div>
  );
}
