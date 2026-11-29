import { useEffect, useRef, useState } from "react";

// The shop's live delivery map on Google Maps: store and customer pins, the road between them, and
// the driver gliding along it. Same behaviour as OsmDeliveryMap.jsx.

const GLIDE_MS = 1400;
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
let loading = null;

export function loadGoogleMaps(key, onAuthFailure) {
  if (typeof window.google?.maps?.importLibrary === "function") return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      window.gm_authFailure = onAuthFailure; // Google calls this if it refuses the key
      window.__storeMapsReady = resolve;
      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({ key, v: "weekly", loading: "async", callback: "__storeMapsReady" })}`;
      script.async = true;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return loading;
}

function element(html, center = false) {
  const box = document.createElement("div");
  box.innerHTML = html;
  const el = box.firstElementChild;
  if (center) el.style.transform = "translateY(50%)"; // sit the driver puck on its centre
  return el;
}

const pinHtml = (kind) => `<div class="dm-pin dm-pin--${kind}"><span>${kind === "store" ? "🛍️" : "🏠"}</span></div>`;
const DRIVER_HTML = '<div class="dm-driver"><span class="dm-ring"></span><span class="dm-dot">🚗</span></div>';

export default function GoogleDeliveryMap({ data, mapsKey, onFail }) {
  const box = useRef(null);
  const [map, setMap] = useState(null);
  const parts = useRef({});
  const frame = useRef(0);

  useEffect(() => {
    let alive = true;
    loadGoogleMaps(mapsKey, onFail)
      .then(async () => {
        await Promise.all([window.google.maps.importLibrary("maps"), window.google.maps.importLibrary("marker")]);
        if (!alive || !box.current) return;
        const g = window.google.maps;
        setMap(
          new g.Map(box.current, {
            center: { lat: 42.3149, lng: -83.0364 },
            zoom: 13,
            mapId: "DEMO_MAP_ID",
            disableDefaultUI: true,
            zoomControl: true,
            clickableIcons: false,
            gestureHandling: "cooperative",
          }),
        );
      })
      .catch(onFail);
    return () => {
      alive = false;
      cancelAnimationFrame(frame.current);
      const p = parts.current;
      [p.halo, p.route].forEach((line) => line?.setMap(null));
      [p.store, p.home, p.driver].forEach((marker) => marker && (marker.map = null));
      parts.current = {};
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Pins and the road.
  useEffect(() => {
    if (!map || !data) return;
    const g = window.google.maps;
    const p = parts.current;
    const from = { lat: Number(data.pickup.lat), lng: Number(data.pickup.lng) };
    const to = { lat: Number(data.dropoff.lat), lng: Number(data.dropoff.lng) };
    if (!p.store) p.store = new g.marker.AdvancedMarkerElement({ map, position: from, content: element(pinHtml("store")), title: "The shop" });
    if (!p.home) p.home = new g.marker.AdvancedMarkerElement({ map, position: to, content: element(pinHtml("home")), title: "You" });
    const line = data.route_line?.length > 1 ? data.route_line.map(([lat, lng]) => ({ lat, lng })) : [from, to];
    if (!p.route || p.length !== line.length) {
      p.length = line.length;
      p.halo?.setMap(null);
      p.route?.setMap(null);
      p.halo = new g.Polyline({ map, path: line, strokeColor: "#2f6b4f", strokeOpacity: 0.18, strokeWeight: 10, clickable: false });
      p.route = new g.Polyline({ map, path: line, strokeColor: "#2f6b4f", strokeOpacity: 1, strokeWeight: 4, clickable: false });
      const bounds = new g.LatLngBounds();
      line.forEach((point) => bounds.extend(point));
      map.fitBounds(bounds, 34);
    }
  }, [map, data?.route_line?.length, data?.pickup?.lat]); // eslint-disable-line react-hooks/exhaustive-deps

  // The driver, gliding to each new position.
  useEffect(() => {
    if (!map || !data) return;
    const g = window.google.maps;
    const p = parts.current;
    const finished = ["delivered", "cancelled"].includes(data.status);
    if (!data.driver_lat || finished) {
      if (p.driver) p.driver.map = null;
      p.driver = null;
      return;
    }
    const target = { lat: Number(data.driver_lat), lng: Number(data.driver_lng) };
    if (!p.driver) {
      p.driver = new g.marker.AdvancedMarkerElement({ map, position: target, content: element(DRIVER_HTML, true), title: "Your driver", zIndex: 1000 });
      return;
    }
    const start = p.driver.position;
    const fromLat = typeof start.lat === "function" ? start.lat() : start.lat;
    const fromLng = typeof start.lng === "function" ? start.lng() : start.lng;
    cancelAnimationFrame(frame.current);
    if (calm()) {
      p.driver.position = target;
      return;
    }
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / GLIDE_MS);
      const k = 1 - Math.pow(1 - t, 3);
      p.driver.position = { lat: fromLat + (target.lat - fromLat) * k, lng: fromLng + (target.lng - fromLng) * k };
      if (t < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [map, data?.driver_lat, data?.driver_lng, data?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className="dm" role="region" aria-label="Where your delivery is" />;
}
