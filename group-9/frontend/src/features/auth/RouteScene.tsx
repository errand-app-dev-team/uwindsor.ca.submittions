import { useEffect, useRef, useState } from 'react';
import { PUBLIC_API } from '../../pages/landing/Quickstart';

// A looping story of one API booking: the request is sent, the key is checked,
// the courier drives the route, and webhook events arrive at the partner's server.

const ROUTE_D = 'M70 340 H190 V250 H300 V170 H440 V112 H570';
const CYCLE = 12600;
const MOVE_START = 2600;
const MOVE_END = 10200;

type Beat = { at: number; type: string; detail: string };

const BEATS: Beat[] = [
  { at: 1000, type: 'aerrand.created', detail: '1 stop, scooter' },
  { at: 1250, type: 'aerrand.paid', detail: 'Wallet charged $10.62 CAD' },
  { at: 1500, type: 'aerrand.accepted', detail: 'Courier Alex accepted' },
  { at: 2050, type: 'aerrand.picked_up', detail: 'Item checked at pickup' },
  { at: 2800, type: 'aerrand.in_transit', detail: '4.1 km to drop-off' },
  { at: 10250, type: 'aerrand.delivered', detail: 'Handed to Jordan L.' },
];

type Phase = 'sending' | 'verified' | 'created' | 'moving' | 'delivered';
type LogItem = Beat & { id: number; clock: string };

const STATUS: Record<Phase, { text: string; tone: 'wait' | 'info' | 'ok' }> = {
  sending: { text: 'Sending request', tone: 'wait' },
  verified: { text: 'Key verified', tone: 'info' },
  created: { text: '201 Created', tone: 'ok' },
  moving: { text: '201 Created', tone: 'ok' },
  delivered: { text: 'Delivered', tone: 'ok' },
};

function phaseAt(t: number): Phase {
  if (t < 600) return 'sending';
  if (t < 1000) return 'verified';
  if (t < MOVE_START) return 'created';
  if (t < MOVE_END) return 'moving';
  return 'delivered';
}

// 12.6 s of animation stands for about 17 minutes of a real delivery.
function clockAt(ms: number) {
  const s = 14 * 3600 + 3 * 60 + Math.floor(ms / 12);
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

const STREETS_V = [120, 190, 300, 370, 440, 570];
const STREETS_H = [112, 170, 250, 340];

export default function RouteScene() {
  const pathRef = useRef<SVGPathElement>(null);
  const trailRef = useRef<SVGPathElement>(null);
  const courierRef = useRef<SVGGElement>(null);
  const [log, setLog] = useState<LogItem[]>([]);
  const [phase, setPhase] = useState<Phase>('sending');

  useEffect(() => {
    const path = pathRef.current;
    const trail = trailRef.current;
    const courier = courierRef.current;
    if (!path || !trail || !courier) return;

    const len = path.getTotalLength();
    trail.style.strokeDasharray = `${len}`;

    const place = (p: number) => {
      const pt = path.getPointAtLength(p * len);
      courier.setAttribute('transform', `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)})`);
      trail.style.strokeDashoffset = `${len * (1 - p)}`;
    };

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      place(0.55);
      setPhase('moving');
      setLog(BEATS.slice(2, 5).reverse().map((b, i) => ({ ...b, id: i, clock: clockAt(b.at) })));
      return;
    }

    let start = performance.now();
    let fired = 0;
    let current: Phase = 'sending';
    let uid = 0;
    let raf = 0;

    const tick = (now: number) => {
      let t = now - start;
      if (t >= CYCLE) {
        start = now;
        t = 0;
        fired = 0;
        setLog([]);
      }

      const p = t <= MOVE_START ? 0 : t >= MOVE_END ? 1 : ease((t - MOVE_START) / (MOVE_END - MOVE_START));
      place(p);

      while (fired < BEATS.length && t >= BEATS[fired].at) {
        const beat = BEATS[fired++];
        const item: LogItem = { ...beat, id: ++uid, clock: clockAt(beat.at) };
        setLog((prev) => [item, ...prev].slice(0, 3));
      }

      const next = phaseAt(t);
      if (next !== current) {
        current = next;
        setPhase(next);
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const status = STATUS[phase];

  return (
    <figure className="pk-scene" aria-label="Animated example: a store books a delivery through the Aerrand API and receives webhook updates">
      <div className="pk-map">
        <svg viewBox="0 0 640 420" role="presentation">
          <defs>
            <filter id="pk-glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="4" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <path className="pk-river" d="M0 58 C110 34 220 84 340 60 S540 30 640 54 V0 H0 Z" />
          <path className="pk-river-wave" d="M30 40 q20 -6 40 0 t40 0 M380 34 q20 -6 40 0 t40 0" />
          <text className="pk-map-label" x="24" y="28">Detroit River</text>

          {STREETS_V.map((x) => (
            <line key={`v${x}`} className="pk-street" x1={x} y1="70" x2={x} y2="420" />
          ))}
          {STREETS_H.map((y) => (
            <line key={`h${y}`} className="pk-street" x1="0" y1={y} x2="640" y2={y} />
          ))}
          <text className="pk-street-name" x="304" y="404">Ouellette Ave</text>
          <text className="pk-street-name" x="16" y="244">Wyandotte St</text>
          <text className="pk-street-name" x="450" y="106">Riverside Dr W</text>

          <path ref={pathRef} className="pk-route-base" d={ROUTE_D} />
          <path ref={trailRef} className="pk-route-trail" d={ROUTE_D} filter="url(#pk-glow)" />

          <g className="pk-pin-pickup" transform="translate(70 340)">
            <rect x="-11" y="-11" width="22" height="22" rx="6" />
            <text y="4.5">A</text>
            <text className="pk-pin-caption" x="16" y="30">Pickup, Acme Warehouse</text>
          </g>

          <g className={`pk-pin-drop${phase === 'delivered' ? ' is-done' : ''}`} transform="translate(570 112)">
            <circle className="pk-pin-ring" r="11" />
            <circle className="pk-pin-core" r="11" />
            <text y="4.5">B</text>
            <text className="pk-pin-caption" x="-14" y="34" textAnchor="end">Drop-off</text>
          </g>

          <g ref={courierRef} className="pk-courier" transform="translate(70 340)">
            <circle className="pk-courier-pulse" r="9" />
            <circle className="pk-courier-dot" r="8" />
            <circle className="pk-courier-eye" r="2.6" />
          </g>

          <text className="pk-map-label" x="616" y="28" textAnchor="end">Windsor, ON</text>
        </svg>

        <div className="pk-log" aria-live="off">
          <p className="pk-log-head">Webhooks to your-store.example/hooks</p>
          <ol>
            {log.length === 0 && <li className="pk-log-wait">Waiting for events</li>}
            {log.map((item) => (
              <li key={item.id}>
                <time>{item.clock}</time>
                <code>{item.type}</code>
                <span className="pk-log-sig" title="Signature verified">signed</span>
                <span className="pk-log-detail">{item.detail}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="pk-term">
        <div className="pk-term-head">
          <span className="pk-method">POST</span>
          <span className="pk-path">/v1/errands</span>
          <span className={`pk-status pk-status--${status.tone}`}>{status.text}</span>
        </div>
        <pre>
          <code>
            <span className="t-flag">curl</span> {PUBLIC_API}/errands {'\\'}
            {'\n  '}<span className="t-flag">-H</span> <span className="t-str">"Authorization: Bearer aer_test_7Kc2Qm<span className={`pk-mask${phase === 'sending' ? ' is-hashing' : ''}`}>••••••••</span>"</span> {'\\'}
            {'\n  '}<span className="t-flag">-H</span> <span className="t-str">"Idempotency-Key: 9f1c2e7a"</span> {'\\'}
            {'\n  '}<span className="t-flag">-d</span> <span className="t-str">{`'{ "quote_id": "qt_7KQ2M9XB4D1HTR0P", "pickup": { … }, "dropoff": { … } }'`}</span>
          </code>
        </pre>
      </div>
    </figure>
  );
}
