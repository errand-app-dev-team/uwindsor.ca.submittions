import Quickstart from '../../../pages/landing/Quickstart';
import { PageHeader } from '../ui';

// The guides live in the project's GitHub repository.
const DOCS = 'https://github.com/pruthvi4344/aerrand-developer-api/blob/main';
const LINKS = [
  { title: 'API guide', text: 'Quote, book, track, change and cancel a delivery, step by step.', href: `${DOCS}/docs/API_TESTING.md` },
  { title: 'Verify webhook signatures', text: 'How the Aerrand-Signature header is made and checked.', href: `${DOCS}/backend/public_api/webhooks.py` },
  { title: 'Errors and retries', text: 'What 401, 402, 409, 412 and 429 mean and what to do.', href: `${DOCS}/docs/API_TESTING.md#errors-you-can-try-on-purpose` },
  { title: 'How prices work', text: 'Drop bases, distance, parcel sizes, handling and HST.', href: `${DOCS}/README.md#how-the-price-is-worked-out` },
];

export default function DocsPage() {
  return (
    <>
      <PageHeader title="Docs" description="Everything you need to book your first delivery from code." />

      <div className="db-docs">
        <section className="db-card">
          <div className="db-card-head">
            <h2>Quickstart</h2>
          </div>
          <ol className="db-quick">
            <li>Create a test key on the API keys page.</li>
            <li>Ask for a quote, then book with the quote ID.</li>
            <li>Add a webhook and watch the test delivery move.</li>
          </ol>
          <div className="db-docs-code">
            <Quickstart />
          </div>
        </section>

        <ul className="db-doc-links">
          {LINKS.map((l) => (
            <li key={l.title}>
              <a href={l.href} target="_blank" rel="noreferrer" className="db-card db-doc-link">
                <strong>{l.title}</strong>
                <span>{l.text}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
