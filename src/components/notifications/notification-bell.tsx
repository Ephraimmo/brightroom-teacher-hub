import { Link } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { unreadBadge } from "@/domain/notifications";
import {
  useNotificationActions,
  useNotificationInbox,
  useUnreadCount,
} from "@/hooks/use-notifications";
import type { AppNotification } from "@/lib/notifications";

import { NotificationItem } from "./notification-item";

/**
 * Top-bar bell for every signed-in person: unread count, and the five newest
 * notifications in a popover with a link to the full inbox.
 */
export function NotificationBell() {
  const unread = useUnreadCount();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const count = unread.data ?? 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (anchor.current && !anchor.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  return (
    <div className="popover-anchor" ref={anchor}>
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
        aria-expanded={open}
        aria-controls="notification-popover"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell aria-hidden="true" />
        {count > 0 ? (
          <span className="notification-badge" aria-hidden="true">
            {unreadBadge(count)}
          </span>
        ) : null}
      </Button>
      {open ? <BellPopover unread={count} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function BellPopover({ unread, onClose }: { unread: number; onClose: () => void }) {
  const inbox = useNotificationInbox(false, 5);
  const { markRead } = useNotificationActions();
  const items = inbox.data?.pages[0]?.items ?? [];

  const open = (n: AppNotification) => {
    if (n.readAt === null) markRead.mutate([n.id]);
    onClose();
  };

  return (
    <section
      className="topbar-popover notification-popover"
      id="notification-popover"
      aria-label="Recent notifications"
    >
      <div className="popover-heading">
        <strong>Notifications</strong>
        <span>{unread > 0 ? `${unread} unread` : "All caught up"}</span>
      </div>
      {inbox.isLoading ? (
        <p className="notification-popover-note" role="status">
          Loading…
        </p>
      ) : inbox.isError ? (
        <p className="notification-popover-note" role="alert">
          Notifications didn't load. Open the inbox to try again.
        </p>
      ) : items.length === 0 ? (
        <p className="notification-popover-note">Nothing here yet.</p>
      ) : (
        <ul className="notification-list">
          {items.map((n) => (
            <NotificationItem key={n.id} notification={n} compact onOpen={open} />
          ))}
        </ul>
      )}
      <div className="notification-popover-footer">
        {unread > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={markRead.isPending}
            onClick={() => markRead.mutate(null)}
          >
            Mark all as read
          </Button>
        ) : (
          <span />
        )}
        <Link to="/notifications" onClick={onClose}>
          See all notifications
        </Link>
      </div>
    </section>
  );
}
