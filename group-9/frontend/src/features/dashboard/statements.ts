// Wallet statements (PDF). Used by the business Wallet page and the admin Wallets page.

export type StatementPeriod = 'week' | 'month';

export interface PeriodOption {
  id: string;
  label: string;
  period: StatementPeriod;
  start: string; // any day inside the period, YYYY-MM-DD
  range: string; // e.g. "Nov 9 – Nov 15"
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const short = (d: Date) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });

/** This week, last week, this month, last month (weeks start on Monday, like the PDF). */
export function periodOptions(today = new Date()): PeriodOption[] {
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const lastMonday = new Date(monday);
  lastMonday.setDate(monday.getDate() - 7);
  const week = (start: Date) => {
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return `${short(start)} – ${short(end)}`;
  };
  const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const firstOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const month = (d: Date) => d.toLocaleDateString([], { month: 'long', year: 'numeric' });
  return [
    { id: 'this-week', label: 'This week', period: 'week', start: iso(monday), range: week(monday) },
    { id: 'last-week', label: 'Last week', period: 'week', start: iso(lastMonday), range: week(lastMonday) },
    { id: 'this-month', label: 'This month', period: 'month', start: iso(firstOfMonth), range: month(firstOfMonth) },
    { id: 'last-month', label: 'Last month', period: 'month', start: iso(firstOfLastMonth), range: month(firstOfLastMonth) },
  ];
}

/** Fetch a file with a login token and save it with the name the server gives. */
export async function downloadFile(path: string, token: string | null) {
  let response: Response;
  try {
    response = await fetch(path, { headers: { Authorization: `Bearer ${token ?? ''}` } });
  } catch {
    throw new Error('Cannot reach the server. Check that the backend is running.');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.detail ?? 'Could not make the statement.');
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'aerrand-statement.pdf';
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
