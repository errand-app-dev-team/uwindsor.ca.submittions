import { useEffect, useMemo, useRef, useState } from 'react';
import { prefersReducedMotion } from './media';
import { PUBLIC_API } from './Quickstart';

// The first real call a business makes: price a delivery. It works as pasted (with a real test key).
const SAMPLES = {
  curl: `curl -X POST ${PUBLIC_API}/quotes \\
  -H "Authorization: Bearer aer_test_7Kc2Qm…" \\
  -H "Content-Type: application/json" \\
  -d '{
    "pickup": { "lat": 42.3149, "lng": -83.0364 },
    "stops":  [{ "lat": 42.3201, "lng": -83.0187,
                 "parcels": { "small": 1 } }]
  }'`,
  python: `import requests

quote = requests.post(
    "${PUBLIC_API}/quotes",
    headers={"Authorization": "Bearer aer_test_7Kc2Qm…"},
    json={
        "pickup": {"lat": 42.3149, "lng": -83.0364},
        "stops": [{"lat": 42.3201, "lng": -83.0187,
                   "parcels": {"small": 1}}],
    },
).json()`,
  node: `const res = await fetch("${PUBLIC_API}/quotes", {
  method: "POST",
  headers: {
    Authorization: "Bearer aer_test_7Kc2Qm…",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    pickup: { lat: 42.3149, lng: -83.0364 },
    stops: [{ lat: 42.3201, lng: -83.0187,
              parcels: { small: 1 } }],
  }),
});`,
};

type Lang = keyof typeof SAMPLES;
const TABS: [Lang, string][] = [
  ['curl', 'cURL'],
  ['python', 'Python'],
  ['node', 'Node.js'],
];

type Token = { text: string; kind: 'str' | 'num' | 'key' | 'plain' };

// Very small highlighter: strings, numbers and a few keywords.
function tokenize(code: string): Token[] {
  const re = /("[^"\n]*"|'[^'\n]*'|\b\d+(?:\.\d+)?\b|\b(?:curl|import|const|await|fetch|requests|json|headers|method|body)\b|-[XHd]\b)/g;
  const out: Token[] = [];
  let last = 0;
  for (const m of code.matchAll(re)) {
    if (m.index! > last) out.push({ text: code.slice(last, m.index), kind: 'plain' });
    const t = m[0];
    out.push({ text: t, kind: t.startsWith('"') || t.startsWith("'") ? 'str' : /^\d|^-\d/.test(t) ? 'num' : 'key' });
    last = m.index! + t.length;
  }
  if (last < code.length) out.push({ text: code.slice(last), kind: 'plain' });
  return out;
}

export default function CodeTyper() {
  const [lang, setLang] = useState<Lang>('curl');
  const [shown, setShown] = useState(0);
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const code = SAMPLES[lang];
  const tokens = useMemo(() => tokenize(code), [code]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setShown(code.length);
      return;
    }
    setShown(0);
  }, [code]);

  useEffect(() => {
    if (!visible || shown >= code.length) return;
    const id = window.setTimeout(() => setShown((n) => Math.min(code.length, n + 3)), 22);
    return () => window.clearTimeout(id);
  }, [visible, shown, code]);

  let remaining = shown;
  const done = shown >= code.length;

  return (
    <div className="code-win" ref={ref}>
      <div className="code-tabs" role="tablist" aria-label="Example language">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={lang === key} onClick={() => setLang(key)}>
            {label}
          </button>
        ))}
      </div>
      <pre aria-label={`${TABS.find((t) => t[0] === lang)![1]} example that books a delivery`}>
        <code className="code-ghost" aria-hidden="true">
          {code}
        </code>
        <code className="code-typed">
          {tokens.map((t, i) => {
            if (remaining <= 0) return null;
            const part = t.text.slice(0, remaining);
            remaining -= t.text.length;
            return (
              <span key={i} className={`tk-${t.kind}`}>
                {part}
              </span>
            );
          })}
          <span className={`code-caret${done ? ' is-done' : ''}`} aria-hidden="true" />
        </code>
      </pre>
    </div>
  );
}
