import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// The shop's live delivery map: store and customer pins, the road between them, and the driver
// gliding along it. Data comes from Aerrand's public tracking endpoint (GET /v1/errands/{id}/public).

// OpenStreetMap's own tiles (free, no key; attribution required).
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const GLIDE_MS = 1400;
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const pin = (kind) =>
  L.divIcon({
    className: "dm-pin-wrap",
    html: `<div class="dm-pin dm-pin--${kind}"><span>${kind === "store" ? "🛍️" : "🏠"}</span></div>`,
    iconSize: [38, 46],
    iconAnchor: [19, 44],
  });

const driverIcon = L.divIcon({
  className: "dm-pin-wrap",
  html: '<div class="dm-driver"><span class="dm-ring"></span><span class="dm-dot">🚗</span></div>',
  iconSize: [52, 52],
  iconAnchor: [26, 26],
});

export default function OsmDeliveryMap({ data }) {
  const box = useRef(null);
  const map = useRef(null);
  const layers = useRef({});
  const frame = useRef(0);

  useEffect(() => {
    const m = L.map(box.current, { zoomControl: false, scrollWheelZoom: false });
    L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(m);
    L.control.zoom({ position: "topright" }).addTo(m);
    m.setView([42.3149, -83.0364], 13);
    map.current = m;
    return () => {
      cancelAnimationFrame(frame.current);
      m.remove();
      map.current = null;
      layers.current = {}; // React may mount twice in development: the next map starts fresh
    };
  }, []);

  // Pins and the road.
  useEffect(() => {
    const m = map.current;
    if (!m || !data) return;
    const l = layers.current;
    const from = [Number(data.pickup.lat), Number(data.pickup.lng)];
    const to = [Number(data.dropoff.lat), Number(data.dropoff.lng)];
    if (!l.store) l.store = L.marker(from, { icon: pin("store"), title: "The shop" }).addTo(m);
    if (!l.home) l.home = L.marker(to, { icon: pin("home"), title: "You" }).addTo(m);
    const line = data.route_line?.length > 1 ? data.route_line : [from, to];
    if (!l.route) {
      l.halo = L.polyline(line, { className: "dm-halo", weight: 9, interactive: false }).addTo(m);
      l.route = L.polyline(line, { className: "dm-route", weight: 4, interactive: false }).addTo(m);
      m.fitBounds(L.latLngBounds(line), { padding: [34, 34], maxZoom: 16, animate: false });
    } else if (l.route.getLatLngs().length !== line.length) {
      l.halo.setLatLngs(line);
      l.route.setLatLngs(line);
      m.flyToBounds(L.latLngBounds(line), { padding: [34, 34], maxZoom: 16, duration: calm() ? 0 : 0.8 });
    }
  }, [data?.route_line?.length, data?.pickup?.lat]); // eslint-disable-line react-hooks/exhaustive-deps

  // The driver, gliding to each new position.
  useEffect(() => {
    const m = map.current;
    if (!m || !data) return;
    const l = layers.current;
    const finished = ["delivered", "cancelled"].includes(data.status);
    if (!data.driver_lat || finished) {
      l.driver?.remove();
      l.driver = null;
      return;
    }
    const target = L.latLng(Number(data.driver_lat), Number(data.driver_lng));
    if (!l.driver) {
      l.driver = L.marker(target, { icon: driverIcon, zIndexOffset: 1000, title: "Your driver" }).addTo(m);
      return;
    }
    const start = l.driver.getLatLng();
    cancelAnimationFrame(frame.current);
    if (calm()) return l.driver.setLatLng(target);
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / GLIDE_MS);
      const k = 1 - Math.pow(1 - t, 3);
      l.driver.setLatLng([start.lat + (target.lat - start.lat) * k, start.lng + (target.lng - start.lng) * k]);
      if (t < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [data?.driver_lat, data?.driver_lng, data?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className="dm" role="region" aria-label="Where your delivery is" />;
}
