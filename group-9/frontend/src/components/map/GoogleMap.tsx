import { useEffect, useRef, useState } from 'react';
import { loadGoogleMaps } from './googleMapsLoader';
import { GLIDE_MS, MapProps, driverHtml, ease, pinHtml, reducedMotion } from './mapShared';

const PURPLE = '#6a3df0';
// Google's demo map id: lets us use Advanced Markers (our own HTML pins) without setting up a map style.
const MAP_ID = 'DEMO_MAP_ID';

function element(html: string, center = false) {
  const box = document.createElement('div');
  box.innerHTML = html;
  const el = box.firstElementChild as HTMLElement;
  // Advanced markers sit on their bottom-centre point; the driver puck should sit on its centre.
  if (center) el.style.transform = 'translateY(50%)';
  return el;
}

/*
  The Google Maps version of the live map. Same props and behaviour as LeafletMap.tsx: pickup and
  drop-off pins, the road between them, and the driver gliding along it.
*/
export default function GoogleMap({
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
  onFail,
}: MapProps & { onFail: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const parts = useRef<{
    pickup?: google.maps.marker.AdvancedMarkerElement;
    dropoff?: google.maps.marker.AdvancedMarkerElement;
    halo?: google.maps.Polyline;
    route?: google.maps.Polyline;
    driver?: google.maps.marker.AdvancedMarkerElement;
    driverEl?: HTMLElement;
    driverType?: string;
  }>({});
  const glide = useRef<number | null>(null);
  const userMoved = useRef(false);
  const fitted = useRef('');

  const pad = (extra: number) => ({
    top: extra + (inset?.top ?? 0),
    right: extra + (inset?.right ?? 0),
    bottom: extra + (inset?.bottom ?? 0),
    left: extra + (inset?.left ?? 0),
  });

  // Load Google and create the map once.
  useEffect(() => {
    let alive = true;
    loadGoogleMaps()
      .then(async () => {
        await Promise.all([google.maps.importLibrary('maps'), google.maps.importLibrary('marker')]);
        if (!alive || !box.current) return;
        const m = new google.maps.Map(box.current, {
          center: { lat: 42.3149, lng: -83.0364 },
          zoom: 13,
          mapId: MAP_ID,
          disableDefaultUI: true,
          zoomControl: zoomButtons,
          zoomControlOptions: { position: google.maps.ControlPosition.RIGHT_TOP },
          clickableIcons: false,
          gestureHandling: follow ? 'greedy' : 'cooperative',
          keyboardShortcuts: false,
        });
        m.addListener('dragstart', () => (userMoved.current = true));
        setMap(m);
      })
      .catch(onFail);
    return () => {
      alive = false;
      if (glide.current) cancelAnimationFrame(glide.current);
      const p = parts.current;
      [p.halo, p.route].forEach((line) => line?.setMap(null));
      [p.pickup, p.dropoff, p.driver].forEach((marker) => marker && (marker.map = null));
      parts.current = {};
      fitted.current = '';
      userMoved.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pins and the road.
  useEffect(() => {
    if (!map) return;
    const p = parts.current;
    if (pickup) {
      if (!p.pickup) p.pickup = new google.maps.marker.AdvancedMarkerElement({ map, position: pickup, content: element(pinHtml('pickup')), title: 'Pickup' });
      else p.pickup.position = pickup;
    }
    if (dropoff) {
      if (!p.dropoff) p.dropoff = new google.maps.marker.AdvancedMarkerElement({ map, position: dropoff, content: element(pinHtml('dropoff')), title: 'Drop-off' });
      else p.dropoff.position = dropoff;
    }
    const roadKnown = Boolean(routeLine && routeLine.length > 1);
    const line = roadKnown ? routeLine!.map(([lat, lng]) => ({ lat, lng })) : pickup && dropoff ? [pickup, dropoff] : [];
    if (line.length > 1) {
      const dashed: google.maps.IconSequence[] = [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: PURPLE, scale: 3 }, offset: '0', repeat: '14px' }];
      if (!p.halo) {
        p.halo = new google.maps.Polyline({ map, path: line, strokeColor: PURPLE, strokeOpacity: 0.18, strokeWeight: 10, clickable: false, zIndex: 1 });
        p.route = new google.maps.Polyline({ map, path: line, strokeColor: PURPLE, strokeOpacity: roadKnown ? 1 : 0, strokeWeight: 4, icons: roadKnown ? [] : dashed, clickable: false, zIndex: 2 });
      } else {
        p.halo.setPath(line);
        p.route?.setOptions({ path: line, strokeOpacity: roadKnown ? 1 : 0, icons: roadKnown ? [] : dashed });
      }
    }
    // Frame everything when the places, the road or the space a card covers change, unless the person moved the map.
    const key = `${pickup?.lat},${dropoff?.lat},${line.length}|${Math.round((inset?.bottom ?? 0) / 40)},${inset?.left ?? 0}`;
    if (fitted.current !== key && !userMoved.current && line.length > 1) {
      fitted.current = key;
      const bounds = new google.maps.LatLngBounds();
      line.forEach((point) => bounds.extend(point));
      map.fitBounds(bounds, pad(40));
      google.maps.event.addListenerOnce(map, 'idle', () => {
        if ((map.getZoom() ?? 0) > 16) map.setZoom(16);
      });
    } else if (!fitted.current && pickup) {
      map.setCenter(pickup);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, pickup?.lat, pickup?.lng, dropoff?.lat, dropoff?.lng, routeLine, inset?.top, inset?.right, inset?.bottom, inset?.left]);

  // The driver: glide to each new position instead of jumping.
  useEffect(() => {
    if (!map) return;
    const p = parts.current;
    if (!driver) {
      if (p.driver) p.driver.map = null;
      p.driver = undefined;
      return;
    }
    const target = { lat: driver.lat, lng: driver.lng };
    if (!p.driver || p.driverType !== (vehicleType ?? 'car')) {
      if (p.driver) p.driver.map = null;
      p.driverEl = element(driverHtml(vehicleType), true);
      p.driverType = vehicleType ?? 'car';
      p.driver = new google.maps.marker.AdvancedMarkerElement({ map, position: target, content: p.driverEl, title: 'Driver', zIndex: 1000 });
    }
    const arrow = p.driverEl?.querySelector<HTMLElement>('.lm-driver-heading');
    if (arrow) arrow.style.transform = `rotate(${driver.heading ?? 0}deg)`;

    const marker = p.driver;
    const from = marker.position;
    const fromLat = from instanceof google.maps.LatLng ? from.lat() : (from as google.maps.LatLngLiteral).lat;
    const fromLng = from instanceof google.maps.LatLng ? from.lng() : (from as google.maps.LatLngLiteral).lng;
    if (glide.current) cancelAnimationFrame(glide.current);
    if (reducedMotion() || (Math.abs(fromLat - target.lat) < 1e-7 && Math.abs(fromLng - target.lng) < 1e-7)) {
      marker.position = target;
    } else {
      const start = performance.now();
      const frame = (now: number) => {
        const t = Math.min(1, (now - start) / GLIDE_MS);
        const k = ease(t);
        marker.position = { lat: fromLat + (target.lat - fromLat) * k, lng: fromLng + (target.lng - fromLng) * k };
        if (t < 1) glide.current = requestAnimationFrame(frame);
      };
      glide.current = requestAnimationFrame(frame);
    }
    if (follow && !userMoved.current) keepInView(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, driver?.lat, driver?.lng, driver?.heading, vehicleType, follow]);

  /** Move the camera only when the driver gets close to an edge (or under a card). */
  function keepInView(point: google.maps.LatLngLiteral) {
    if (!map || !box.current) return;
    const bounds = map.getBounds();
    if (!bounds) return;
    const ne = bounds.getNorthEast();
    const sw = bounds.getSouthWest();
    const w = box.current.clientWidth || 1;
    const h = box.current.clientHeight || 1;
    const room = pad(70);
    const north = ne.lat() - ((ne.lat() - sw.lat()) * room.top) / h;
    const south = sw.lat() + ((ne.lat() - sw.lat()) * room.bottom) / h;
    const west = sw.lng() + ((ne.lng() - sw.lng()) * room.left) / w;
    const east = ne.lng() - ((ne.lng() - sw.lng()) * room.right) / w;
    if (point.lat <= north && point.lat >= south && point.lng >= west && point.lng <= east) return;
    centerOn(point);
  }

  /** Centre a point in the part of the map no card covers. */
  function centerOn(point: google.maps.LatLngLiteral) {
    if (!map) return;
    map.panTo(point);
    map.panBy(-((inset?.left ?? 0) - (inset?.right ?? 0)) / 2, ((inset?.bottom ?? 0) - (inset?.top ?? 0)) / 2);
  }

  function recenter() {
    if (!map) return;
    userMoved.current = false;
    if (follow && driver) {
      if ((map.getZoom() ?? 0) < 15) map.setZoom(15);
      centerOn({ lat: driver.lat, lng: driver.lng });
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    [pickup, dropoff, driver].forEach((point) => point && bounds.extend(point));
    if (!bounds.isEmpty()) map.fitBounds(bounds, pad(44));
  }

  return (
    <div className={`lm lm--google ${className}`} style={{ height }} role="region" aria-label={label}>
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
