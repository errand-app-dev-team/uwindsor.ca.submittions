import { Link } from 'react-router-dom';
import { EmptyState, PageHeader } from '../ui';

// Shown on developer pages until the business is approved (TRD FR-KEY-03, FR-UI-01).
export default function Locked({ feature }: { feature: string }) {
  return (
    <>
      <PageHeader title={feature} />
      <div className="db-card">
        <EmptyState
          image="locked"
          title={`${feature} unlock after approval`}
          action={
            <div className="vf-actions" style={{ justifyContent: 'center' }}>
              <Link to="/dashboard/verification" className="db-btn db-btn--primary">
                Verify your business
              </Link>
              <Link to="/dashboard/docs" className="db-btn db-btn--ghost">
                Read the docs meanwhile
              </Link>
            </div>
          }
        >
          Aerrand checks every business before it can book deliveries through the API. It takes a short form and your LinkedIn profile.
          Once we approve you, this page unlocks.
        </EmptyState>
      </div>
    </>
  );
}
