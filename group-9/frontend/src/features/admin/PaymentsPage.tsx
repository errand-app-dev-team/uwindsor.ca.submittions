import { useState } from 'react';
import { Chip, EmptyState, ErrorBox, PageHeader, Skeleton, clock, useLoad, useToast } from '../dashboard/ui';
import { listUnpaidInvoices, markInvoicePaid } from './adminApi';

// Bookings paid by invoice wait here until an admin confirms the money arrived.
export default function PaymentsPage() {
  const toast = useToast();
  const { data, loading, error, reload } = useLoad(listUnpaidInvoices);
  const [busy, setBusy] = useState<string | null>(null);

  async function markPaid(errandId: string, label: string) {
    setBusy(errandId);
    try {
      await markInvoicePaid(errandId);
      toast(`Marked ${label} as paid. Aerrand is now finding a driver.`);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not mark it as paid.', 'bad');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title="Invoices" description="Deliveries paid by invoice that are waiting for payment. Mark one as paid to send it to drivers." />
      {loading && !data && <Skeleton rows={3} />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.length === 0 && (
        <div className="db-card">
          <EmptyState image="money" title="No unpaid invoices">
            Bookings with <code>payment.method = "invoice"</code> show up here until they're paid.
          </EmptyState>
        </div>
      )}
      {data && data.length > 0 && (
        <div className="db-card db-table-wrap">
          <table className="db-table">
            <thead>
              <tr>
                <th>Business</th>
                <th>Order ref</th>
                <th>Drop-off</th>
                <th>Total</th>
                <th>Booked</th>
                <th>
                  <span className="db-sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.errand_id}>
                  <td data-label="Business">
                    <strong>{row.business}</strong> {row.test_mode && <Chip tone="test">Test</Chip>}
                  </td>
                  <td data-label="Order ref">{row.reference ?? <span className="db-muted">—</span>}</td>
                  <td data-label="Drop-off">
                    {row.dropoff}
                    {row.stops > 1 && <small className="db-sub">{row.stops} stops, one payment</small>}
                  </td>
                  <td data-label="Total">${row.total}</td>
                  <td data-label="Booked">{clock(row.created_at)}</td>
                  <td className="db-row-actions">
                    <button
                      type="button"
                      className="db-btn db-btn--primary db-btn--sm"
                      disabled={busy === row.errand_id}
                      onClick={() => markPaid(row.errand_id, row.reference ?? 'the booking')}
                    >
                      {busy === row.errand_id ? 'Saving…' : 'Mark as paid'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
