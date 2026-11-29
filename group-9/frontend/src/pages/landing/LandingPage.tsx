import { PointerEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import CodeTyper from './CodeTyper';
import LoopVideo from './LoopVideo';
import LottiePlayer from './LottiePlayer';
import Quickstart from './Quickstart';
import { art, prefersReducedMotion } from './media';
import { useReveal } from './useReveal';
import './landing.css';

/* ---------------- Shared pieces ---------------- */

function Logo({ light = false }: { light?: boolean }) {
  return (
    <Link to="/" className={`ad-logo${light ? ' is-light' : ''}`} aria-label="Aerrand Developers home">
      <svg className="ad-logo-mark" viewBox="0 0 32 32" aria-hidden="true">
        <path d="M6 22c4-10 9-15 15-16-3 4-4 8-2 12 2 5 6 6 8 5-3 4-9 5-13 2-3-2-5-3-8-3z" />
        <circle cx="22" cy="10" r="3" />
      </svg>
      <span>aerrand</span>
    </Link>
  );
}

function Note({ children, className = '' }: { children: string; className?: string }) {
  return <p className={`ad-note ${className}`}>{children}</p>;
}

function Arrow({ className = '', d = 'M8 4 C 30 10, 40 40, 26 62' }: { className?: string; d?: string }) {
  return (
    <svg className={`ad-arrow ${className}`} viewBox="0 0 60 70" aria-hidden="true">
      <path d={d} />
      <path d="M18 56 L26 63 L31 53" />
    </svg>
  );
}

function Art({ name, className = '', alt = '', size = 256 }: { name: string; className?: string; alt?: string; size?: number }) {
  return <img src={art(name)} className={className} alt={alt} width={size} height={size} loading="lazy" decoding="async" draggable={false} />;
}

/* Small pointer tilt for interactive cards */
function tilt(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse') return;
  const r = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width - 0.5;
  const y = (e.clientY - r.top) / r.height - 0.5;
  e.currentTarget.style.setProperty('--rx', `${(-y * 6).toFixed(2)}deg`);
  e.currentTarget.style.setProperty('--ry', `${(x * 8).toFixed(2)}deg`);
}
function untilt(e: PointerEvent<HTMLElement>) {
  e.currentTarget.style.setProperty('--rx', '0deg');
  e.currentTarget.style.setProperty('--ry', '0deg');
}

/* ---------------- Navigation ---------------- */

const NAV = [
  ['#how', 'How it works'],
  ['#use-cases', 'Use cases'],
  ['#why', 'Why Aerrand'],
  ['#developers', 'Developers'],
];

function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className={`ad-nav${scrolled ? ' is-scrolled' : ''}${open ? ' is-open' : ''}`}>
      <div className="ad-wrap ad-nav-row">
        <Logo />
        <nav aria-label="Main" className="ad-nav-links">
          {NAV.map(([href, label]) => (
            <a key={href} href={href} onClick={() => setOpen(false)}>
              {label}
            </a>
          ))}
        </nav>
        <div className="ad-nav-actions">
          <Link to="/login" className="ad-link-btn">
            Sign in
          </Link>
          <Link to="/register" className="ad-btn ad-btn--primary ad-btn--sm">
            Get API access
          </Link>
        </div>
        <button type="button" className="ad-burger" aria-expanded={open} aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((v) => !v)}>
          <span />
          <span />
        </button>
      </div>
    </header>
  );
}

/* ---------------- Hero ---------------- */

const ROUTE = 'M38 196 C 80 190, 92 150, 130 146 S 170 98, 214 96 S 262 60, 300 50';

function HeroMap() {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (prefersReducedMotion()) svg.current?.pauseAnimations();
  }, []);
  return (
    <div className="hero-map" aria-hidden="true">
      <svg ref={svg} viewBox="0 0 340 240">
        <g className="map-blocks">
          {[
            [20, 20, 70, 50],
            [110, 14, 80, 48],
            [212, 120, 90, 56],
            [24, 92, 64, 52],
            [150, 176, 78, 46],
            [250, 182, 70, 44],
          ].map(([x, y, w, h], i) => (
            <rect key={i} x={x} y={y} width={w} height={h} rx="10" />
          ))}
        </g>
        <path className="map-road" d="M0 160 H340 M0 74 H340 M100 0 V240 M200 0 V240" />
        <path className="map-route-base" d={ROUTE} />
        <path className="map-route" d={ROUTE} pathLength={1} />
        <circle className="map-start" cx="38" cy="196" r="7" />
        <g className="map-courier">
          <circle r="15" className="map-courier-halo" />
          <image href={art('scooter')} x="-15" y="-15" width="30" height="30" />
          <animateMotion dur="7s" repeatCount="indefinite" rotate="0" keyPoints="0;1;1" keyTimes="0;0.86;1" calcMode="linear" path={ROUTE} />
        </g>
      </svg>
      <Art name="house" className="map-house" />
      <LottiePlayer file="pin-jump.json" className="map-pin" stillFrame={30} />
    </div>
  );
}

function Hero() {
  return (
    <section className="ad-hero" aria-labelledby="hero-title">
      <div className="ad-wrap ad-hero-grid">
        <div className="ad-hero-copy">
          <p className="ad-pill">
            <span>Developer API</span> v1 now available
          </p>
          <h1 id="hero-title">Bring delivery into your platform</h1>
          <p className="ad-lead">
            A secure, simple API for marketplaces, online stores and any business that sells things people need moved. Book, pay for and
            track deliveries right from your own app.
          </p>
          <div className="ad-ctas">
            <Link to="/register" className="ad-btn ad-btn--primary">
              Get API access
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4 10h11M11 5l5 5-5 5" />
              </svg>
            </Link>
            <a href="#developers" className="ad-btn ad-btn--ghost">
              View documentation
            </a>
          </div>
          <ul className="ad-trust">
            <li>
              <Art name="key" size={28} alt="" /> Secure API keys
            </li>
            <li>
              <Art name="pin" size={28} alt="" /> Real-time tracking
            </li>
            <li>
              <Art name="link" size={28} alt="" /> Easy integration
            </li>
          </ul>
        </div>

        <div className="ad-hero-stage">
          <HeroMap />
          <div className="hero-code">
            <CodeTyper />
          </div>
          <div className="hero-note">
            <Note>Just a few lines of code to get started!</Note>
            <Arrow className="hero-note-arrow" />
          </div>
          <div className="hero-status" role="status">
            <Art name="host-woman" size={40} alt="" />
            <span>
              <strong>Delivery on the way</strong>
              <small>Arriving in 8 mins</small>
            </span>
          </div>
          <Art name="dev-man" className="hero-dev float" alt="A developer working on a laptop" />
          <Art name="coffee" className="hero-coffee float float--slow" />
          <div className="hero-stack" aria-hidden="true">
            <Art name="plant" className="hero-plant" />
            <span>Integrate</span>
            <span>Deliver</span>
            <span>Scale</span>
          </div>
        </div>
      </div>
      <svg className="ad-wave" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 40 C 240 90, 520 0, 760 34 S 1200 80, 1440 20 V90 H0 Z" />
      </svg>
    </section>
  );
}

/* ---------------- How it works ---------------- */

const STEPS = [
  { art: 'receipt', title: 'Get a quote', text: 'Send pickup and drop-off details. We reply with an exact price you can show at checkout.' },
  { art: 'package', title: 'Create the delivery', text: 'Book it in one call and pay from your business wallet. No forms, no phone calls.' },
  { art: 'truck', title: 'We deliver', text: 'A vetted local driver picks the item up, checks it and brings it over safely.' },
  { art: 'pin', title: 'Track in real time', text: 'Follow every step through the API, or let webhooks tell your system as it happens.' },
];

function HowItWorks() {
  const [active, setActive] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const ref = useRef<HTMLOListElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.3 });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || hovered !== null || prefersReducedMotion()) return;
    const id = window.setTimeout(() => setActive((a) => (a + 1) % STEPS.length), 2600);
    return () => window.clearTimeout(id);
  }, [active, visible, hovered]);

  const current = hovered ?? active;

  return (
    <section className="ad-how" id="how" aria-labelledby="how-title">
      <div className="ad-wrap ad-how-grid">
        <div className="how-person" aria-hidden="true">
          <div className="how-note">
            <Note>Integrate once, deliver everywhere</Note>
            <Arrow className="how-note-arrow" d="M50 4 C 30 10, 14 30, 24 60" />
          </div>
          <Art name="dev-woman" className="float" />
        </div>
        <div>
          <div className="ad-head ad-head--center" data-reveal>
            <p className="ad-eyebrow">How it works</p>
            <h2 id="how-title">From your app to their door in four steps</h2>
            <p>You focus on your business. Aerrand handles the driver, the payment and the road.</p>
          </div>
          <ol className="how-steps" ref={ref}>
            {STEPS.map((s, i) => (
              <li
                key={s.title}
                className={`how-step${i === current ? ' is-active' : ''}`}
                data-reveal
                style={{ ['--d' as string]: `${i * 90}ms` }}
                onPointerEnter={() => setHovered(i)}
                onPointerLeave={() => setHovered(null)}
                onFocus={() => setHovered(i)}
                onBlur={() => setHovered(null)}
                tabIndex={0}
              >
                <div className="how-icon">{s.art === 'pin' ? <LottiePlayer file="pin-jump.json" stillFrame={30} /> : <Art name={s.art} />}</div>
                <h3>
                  <span className="how-num">{i + 1}</span>
                  {s.title}
                </h3>
                <p>{s.text}</p>
                {i < STEPS.length - 1 && (
                  <svg className="how-link" viewBox="0 0 40 16" aria-hidden="true">
                    <path d="M2 8h30M26 3l6 5-6 5" />
                  </svg>
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/* ---------------- Use cases (interactive checkout) ---------------- */

const BUSINESSES = [
  { key: 'market', label: 'Marketplaces', art: 'store', item: 'Vintage record player', meta: 'Sold by Maya, 2.1 km away', price: '$85.00', product: 'bags' },
  { key: 'shop', label: 'E-commerce', art: 'cart', item: 'Wireless headphones', meta: 'Ships from your warehouse', price: '$129.00', product: 'package' },
  { key: 'food', label: 'Restaurants & grocery', art: 'burger', item: 'Family dinner box', meta: 'Ready in 15 minutes', price: '$42.50', product: 'burger' },
  { key: 'pharmacy', label: 'Pharmacies', art: 'pill', item: 'Prescription refill', meta: 'Signature on delivery', price: '$18.20', product: 'pill' },
  { key: 'any', label: 'Any business', art: 'shop', item: 'Same-day parcel', meta: 'Up to five drop-offs', price: '$24.00', product: 'package' },
];

const API_STEPS = ['Quote', 'Book', 'Pay', 'Track', 'Get updates'];

function UseCases() {
  const [biz, setBiz] = useState(0);
  const [stage, setStage] = useState(-1); // -1 idle, 0..4 running, 5 done
  const [runId, setRunId] = useState(0);
  const b = BUSINESSES[biz];

  useEffect(() => {
    if (stage < 0 || stage >= API_STEPS.length) return;
    const id = window.setTimeout(() => setStage((s) => s + 1), prefersReducedMotion() ? 0 : 520);
    return () => window.clearTimeout(id);
  }, [stage]);

  function checkout() {
    setStage(0);
    setRunId((n) => n + 1);
  }

  function pick(i: number) {
    setBiz(i);
    setStage(-1);
  }

  return (
    <section className="ad-uses" id="use-cases" aria-labelledby="uses-title">
      <div className="ad-wrap ad-uses-grid">
        <div>
          <div className="ad-head" data-reveal>
            <p className="ad-eyebrow">Built for growth</p>
            <h2 id="uses-title">For marketplaces, stores and more</h2>
            <p>
              Whether you run a marketplace, an online store, a pharmacy or a restaurant, you can offer delivery without building your own
              logistics. Pick a business to try it.
            </p>
          </div>
          <div className="uses-tiles" role="radiogroup" aria-label="Type of business" data-reveal>
            {BUSINESSES.map((x, i) => (
              <button key={x.key} type="button" role="radio" aria-checked={biz === i} className="uses-tile" onClick={() => pick(i)}>
                <Art name={x.art} size={44} />
                <span>{x.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="uses-stage" data-reveal>
          <div className="uses-note">
            <Note>Add delivery to your checkout in minutes</Note>
            <Arrow className="uses-note-arrow" d="M6 6 C 26 6, 46 22, 40 58" />
          </div>

          <div className="browser" key={b.key}>
            <div className="browser-bar" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <p className="browser-title">Your platform</p>
            <div className="browser-product">
              <div className="browser-thumb">
                <Art name={b.product} />
              </div>
              <div>
                <strong>{b.item}</strong>
                <small>{b.meta}</small>
                <span className="browser-price">{b.price}</span>
              </div>
            </div>
            <div className="browser-delivery">
              <Art name="scooter" size={28} />
              <span>
                <strong>Deliver with Aerrand</strong>
                <small>{stage >= 1 ? '$10.62, arriving today' : 'Price shown at checkout'}</small>
              </span>
              <span className="browser-toggle" aria-hidden="true" />
            </div>
            <button type="button" className="ad-btn ad-btn--primary browser-pay" onClick={checkout} disabled={stage >= 0 && stage < API_STEPS.length}>
              {stage >= API_STEPS.length ? 'Order placed' : stage >= 0 ? 'Placing order…' : 'Check out'}
            </button>
          </div>

          <div className="api-card" aria-live="polite">
            <p className="api-card-head">Aerrand API</p>
            <ul>
              {API_STEPS.map((s, i) => (
                <li key={s} className={stage > i ? 'is-done' : stage === i ? 'is-running' : ''}>
                  <span className="api-check" aria-hidden="true" />
                  {s}
                </li>
              ))}
            </ul>
            <div className="api-card-lottie">
              {stage >= API_STEPS.length ? (
                <LottiePlayer key={runId} file="parcel-delivered.json" loop={false} />
              ) : (
                <Art name="truck" />
              )}
            </div>
          </div>

          <Art name="host-man" className="uses-person float" alt="A smiling person presenting the checkout" />
        </div>
      </div>
    </section>
  );
}

/* ---------------- Why Aerrand ---------------- */

const WHY = [
  {
    art: 'key',
    title: 'Secure API keys',
    text: 'Scoped permissions, rate limits and instant revocation.',
    more: 'Keys are stored as a fingerprint only, so nobody can read them back. Not even us.',
  },
  {
    art: 'link',
    title: 'Simple integration',
    text: 'A clean REST API, clear docs and examples you can copy.',
    more: 'Quote, book and track with three endpoints. Test keys work with pretend drivers.',
  },
  {
    art: 'bolt',
    title: 'Real-time updates',
    text: 'Get every delivery event through webhooks or the API.',
    more: 'Events are signed so you know they came from us, and retried if your server is down.',
  },
  {
    art: 'card',
    title: 'Flexible payments',
    text: 'A prepaid wallet by default, with card checkout as an option.',
    more: 'Prices are always set by our server, so what you quote is exactly what you pay.',
  },
];

function Why() {
  return (
    <section className="ad-why" id="why" aria-labelledby="why-title">
      <div className="ad-wrap">
        <div className="ad-head ad-head--center" data-reveal>
          <p className="ad-eyebrow">Why Aerrand</p>
          <h2 id="why-title">Reliable, secure and built for developers</h2>
          <p>Everything you need to add delivery to your platform with confidence.</p>
        </div>
        <div className="why-grid">
          <ul className="why-cards">
            {WHY.map((w, i) => (
              <li
                key={w.title}
                className="why-card"
                tabIndex={0}
                data-reveal
                style={{ ['--d' as string]: `${i * 90}ms` }}
                onPointerMove={tilt}
                onPointerLeave={untilt}
              >
                <Art name={w.art} className="why-art" />
                <h3>{w.title}</h3>
                <p>{w.text}</p>
                <p className="why-more">{w.more}</p>
              </li>
            ))}
          </ul>
          <div className="why-person" aria-hidden="true">
            <div className="why-note">
              <Note>Built to scale with you</Note>
              <Arrow className="why-note-arrow" d="M40 4 C 20 12, 8 30, 14 58" />
            </div>
            <Art name="host-woman" className="float" />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- Developers ---------------- */

function Developers() {
  return (
    <section className="ad-dev" id="developers" aria-labelledby="dev-title">
      <div className="ad-wrap ad-dev-grid">
        <div data-reveal>
          <p className="ad-eyebrow">For developers</p>
          <h2 id="dev-title">Your first test delivery in about ten minutes</h2>
          <ol className="dev-steps">
            <li>
              <strong>Create an account</strong>
              <span>Register your business and open the Developers page.</span>
            </li>
            <li>
              <strong>Make a test key</strong>
              <span>Copy it somewhere safe. You’ll only see it once.</span>
            </li>
            <li>
              <strong>Quote, then book</strong>
              <span>Two requests. The second one uses the price from the first.</span>
            </li>
          </ol>
          <Link to="/register" className="ad-btn ad-btn--primary">
            Create a free account
          </Link>
        </div>
        <div data-reveal>
          <Quickstart />
        </div>
      </div>
    </section>
  );
}

/* ---------------- Impact band with video ---------------- */

function Impact() {
  return (
    <section className="ad-impact" aria-labelledby="impact-title">
      <div className="ad-impact-grid">
        <div className="impact-copy" data-reveal>
          <p className="ad-eyebrow ad-eyebrow--dark">Real delivery, real impact</p>
          <h2 id="impact-title">Powering the next generation of marketplaces</h2>
          <p>Help your customers get what they bought faster, and give them a delivery experience they’ll trust.</p>
          <ul className="impact-stats">
            <li>
              <Art name="stopwatch" size={44} /> Faster checkouts
            </li>
            <li>
              <Art name="smile" size={44} /> Happier customers
            </li>
            <li>
              <Art name="chart" size={44} /> More growth
            </li>
          </ul>
          <Link to="/register" className="ad-btn ad-btn--primary">
            Get started
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4 10h11M11 5l5 5-5 5" />
            </svg>
          </Link>
        </div>
        <div className="impact-media">
          <LoopVideo name="courier-ride" label="A courier rides through the city at night carrying a parcel">
            <Note className="impact-note">Delivering more possibilities</Note>
          </LoopVideo>
        </div>
      </div>
    </section>
  );
}

/* ---------------- Final call to action ---------------- */

function FinalCta() {
  return (
    <section className="ad-final" aria-labelledby="final-title">
      <svg className="final-route" viewBox="0 0 1440 260" preserveAspectRatio="none" aria-hidden="true">
        <path d="M-20 200 C 220 60, 380 260, 620 150 S 1020 40, 1180 150 S 1380 210, 1460 120" pathLength={1} />
      </svg>
      <div className="final-parcel" aria-hidden="true">
        <LottiePlayer file="parcel-delivered.json" stillFrame={70} />
      </div>
      <Art name="pin" className="final-pin float" />
      <div className="ad-wrap final-inner" data-reveal>
        <p className="ad-eyebrow">Ready to integrate?</p>
        <h2 id="final-title">Let’s build better deliveries together</h2>
        <p>Join the businesses adding trusted local delivery to their own apps with the Aerrand Developer API.</p>
        <div className="ad-ctas ad-ctas--center">
          <Link to="/register" className="ad-btn ad-btn--primary">
            Get API access
          </Link>
          <a href="#developers" className="ad-btn ad-btn--ghost">
            View documentation
          </a>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="ad-footer">
      <div className="ad-wrap ad-footer-row">
        <Logo />
        <nav aria-label="Footer">
          {NAV.map(([href, label]) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
          <Link to="/login">Sign in</Link>
        </nav>
        <p>© 2026 Aerrand Technologies Inc., Windsor, Ontario</p>
      </div>
    </footer>
  );
}

/* ---------------- Page ---------------- */

export default function LandingPage() {
  useReveal();
  return (
    <div className="ad">
      <a className="ad-skip" href="#main">
        Skip to content
      </a>
      <Nav />
      <main id="main">
        <Hero />
        <HowItWorks />
        <UseCases />
        <Why />
        <Developers />
        <Impact />
        <FinalCta />
      </main>
      <Footer />
    </div>
  );
}
