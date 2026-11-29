import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listNotifications, markNotificationsRead } from './dashboardApi';
import { AppNotification } from './types';
import { Icon, timeAgo, useToast } from './ui';

const CHECK_EVERY_MS = 10_000;

// The bell in the top bar: unread count, a list of recent messages, and a pop-up for each new one.
export default function NotificationBell({ showTest }: { showTest: boolean }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const known = useRef<Set<string> | null>(null); // ids we've already seen (null until the first check)
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    known.current = null; // the test-data switch changed: start fresh, no pop-ups for old messages
    let stopped = false;

    async function check() {
      try {
        const result = await listNotifications(showTest);
        if (stopped) return;
        // Pop up messages that arrived since the last check (oldest first).
        if (known.current) {
          const fresh = result.items.filter((n) => !n.read && !known.current!.has(n.id)).reverse();
          fresh.forEach((n) => toast(`${n.title}. ${n.body}`, n.kind === 'cancelled' ? 'bad' : undefined));
        }
        known.current = new Set(result.items.map((n) => n.id));
        setItems(result.items);
        setUnread(result.unread);
      } catch {
        // Not signed in or server down: try again on the next check.
      }
    }

    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [showTest, toast]);

  // Close the list when clicking anywhere else.
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  async function toggle() {
    const opening = !open;
    setOpen(opening);
    if (opening && unread > 0) {
      setUnread(0); // opening the bell marks everything read
      await markNotificationsRead(showTest).catch(() => undefined);
    }
  }

  return (
    <div className="db-bell" ref={box}>
      <button type="button" className="db-icon-btn" aria-label={`Notifications, ${unread} unread`} aria-expanded={open} onClick={toggle}>
        <Icon name="bell" />
        {unread > 0 && <span className="db-bell-count">{unread > 9 ? '9+' : unread}</span>}
      </button>

      {open && (
        <div className="db-bell-panel" role="dialog" aria-label="Notifications">
          <strong className="db-bell-head">Notifications</strong>
          {items.length === 0 && <p className="db-muted db-bell-empty">Nothing yet. New deliveries and driver updates show up here.</p>}
          <ul>
            {items.map((n) => (
              <li key={n.id} className={n.read ? '' : 'is-new'}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    navigate('/dashboard/aerrands');
                  }}
                >
                  <strong>{n.title}</strong>
                  <span>{n.body}</span>
                  <small className="db-muted">
                    {timeAgo(n.createdAt)}
                    {n.testMode && ' · test'}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
