import { useState } from 'react';

// The live API. Businesses copy these examples into their own server code, so they must work as pasted.
export const PUBLIC_API = 'https://aerrand-developer-api.onrender.com/v1';

// Same addresses and fields as docs/API_TESTING.md (and the backend tests), so the example really books.
const SNIPPETS = {
  curl: `# Run this on your server. Never put your API key in a web page.
export AERRAND_KEY=aer_test_your_key_here

# 1. Price the delivery
curl -X POST ${PUBLIC_API}/quotes \\
  -H "Authorization: Bearer $AERRAND_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"pickup":{"lat":42.3149,"lng":-83.0364},
       "stops":[{"lat":42.3201,"lng":-83.0187,"parcels":{"small":2}}]}'

# 2. Book it. Paste the quote_id from step 1 (it lasts 15 minutes).
#    The price is paid from your wallet, so top it up in the dashboard first.
curl -X POST ${PUBLIC_API}/errands \\
  -H "Authorization: Bearer $AERRAND_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-1001" \\
  -d '{"quote_id":"qt_PASTE_IT_HERE","reference":"order-1001",
       "pickup":{"label":"500 Ouellette Ave, Windsor, ON","lat":"42.3149","lng":"-83.0364",
                 "contact":{"name":"Store 14","phone_number":"+15195550137","preference":"pickup"}},
       "dropoff":{"label":"1823 Wyandotte St E, Windsor, ON","lat":"42.3201","lng":"-83.0187",
                  "contact":{"name":"Jordan Alvarez","phone_number":"+15195550188","preference":"leave_at_door"}}}'`,
  node: `// Run this on your server (Node.js 18+). Never put your API key in a web page.
const API = '${PUBLIC_API}';
const headers = {
  Authorization: \`Bearer \${process.env.AERRAND_KEY}\`, // aer_test_... from the dashboard
  'Content-Type': 'application/json',
};

// 1. Price the delivery
const quote = await fetch(\`\${API}/quotes\`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    pickup: { lat: 42.3149, lng: -83.0364 },
    stops: [{ lat: 42.3201, lng: -83.0187, parcels: { small: 2 } }],
  }),
}).then((r) => r.json());
console.log('Delivery price:', quote.chargeTotal);

// 2. Book it (paid from your wallet: top it up in the dashboard first)
const errand = await fetch(\`\${API}/errands\`, {
  method: 'POST',
  headers: { ...headers, 'Idempotency-Key': 'order-1001' }, // same key = never booked twice
  body: JSON.stringify({
    quote_id: quote.quote_id,
    reference: 'order-1001',
    pickup: {
      label: '500 Ouellette Ave, Windsor, ON', lat: '42.3149', lng: '-83.0364',
      contact: { name: 'Store 14', phone_number: '+15195550137', preference: 'pickup' },
    },
    dropoff: {
      label: '1823 Wyandotte St E, Windsor, ON', lat: '42.3201', lng: '-83.0187',
      contact: { name: 'Jordan Alvarez', phone_number: '+15195550188', preference: 'leave_at_door' },
    },
  }),
}).then((r) => r.json());

console.log(errand.status);                // "broadcasted": looking for a driver
console.log(errand.tracking.public_url);   // send this link to your customer`,
  python: `# Run this on your server. Never put your API key in a web page.
import os
import requests

API = "${PUBLIC_API}"
headers = {"Authorization": f"Bearer {os.environ['AERRAND_KEY']}"}  # aer_test_... from the dashboard

# 1. Price the delivery
quote = requests.post(f"{API}/quotes", headers=headers, json={
    "pickup": {"lat": 42.3149, "lng": -83.0364},
    "stops": [{"lat": 42.3201, "lng": -83.0187, "parcels": {"small": 2}}],
}).json()
print("Delivery price:", quote["chargeTotal"])

# 2. Book it (paid from your wallet: top it up in the dashboard first)
errand = requests.post(
    f"{API}/errands",
    headers={**headers, "Idempotency-Key": "order-1001"},  # same key = never booked twice
    json={
        "quote_id": quote["quote_id"],
        "reference": "order-1001",
        "pickup": {
            "label": "500 Ouellette Ave, Windsor, ON", "lat": "42.3149", "lng": "-83.0364",
            "contact": {"name": "Store 14", "phone_number": "+15195550137", "preference": "pickup"},
        },
        "dropoff": {
            "label": "1823 Wyandotte St E, Windsor, ON", "lat": "42.3201", "lng": "-83.0187",
            "contact": {"name": "Jordan Alvarez", "phone_number": "+15195550188", "preference": "leave_at_door"},
        },
    },
).json()

print(errand["status"])                 # "broadcasted": looking for a driver
print(errand["tracking"]["public_url"])  # send this link to your customer`,
};

type Lang = keyof typeof SNIPPETS;
const LABELS: Record<Lang, string> = { curl: 'cURL', node: 'Node.js', python: 'Python' };

export default function Quickstart() {
  const [lang, setLang] = useState<Lang>('curl');
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(SNIPPETS[lang]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="qs-code">
      <div className="qs-tabs" role="tablist" aria-label="Code language">
        {(Object.keys(SNIPPETS) as Lang[]).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={lang === key} onClick={() => setLang(key)}>
            {LABELS[key]}
          </button>
        ))}
        <button type="button" className="qs-copy" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre tabIndex={0} aria-label={`${LABELS[lang]} example`}>
        <code>{SNIPPETS[lang]}</code>
      </pre>
    </div>
  );
}
