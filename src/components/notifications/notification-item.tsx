import { Link } from "@tanstack/react-router";
import {
  ClipboardList,
  GraduationCap,
  HeartHandshake,
  Megaphone,
  MessageSquare,
  School,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import {
  categoryInfo,
  formatWhen,
  isSafeNotificationLink,
  type NotificationCategory,
} from "@/domain/notifications";
import type { AppNotification } from "@/lib/notifications";
import { cn } from "@/lib/utils";

const CATEGORY_ICONS: Record<NotificationCategory, { icon: LucideIcon; tone: string }> = {
  account: { icon: ShieldCheck, tone: "blue" },
  school: { icon: School, tone: "green" },
  family: { icon: HeartHandshake, tone: "coral" },
  learning: { icon: GraduationCap, tone: "amber" },
  announcements: { icon: Megaphone, tone: "violet" },
  messages: { icon: MessageSquare, tone: "blue" },
  summaries: { icon: ClipboardList, tone: "green" },
};

export function NotificationSymbol({ category }: { category: NotificationCategory }) {
  const { icon: Icon, tone } = CATEGORY_ICONS[category] ?? CATEGORY_ICONS.announcements;
  return (
    <span className={`notification-symbol notification-symbol--${tone}`}>
      <Icon aria-hidden="true" />
    </span>
  );
}

/** The notification's link, only when it's a page inside LearnBridge. */
const safeLink = (n: AppNotification): string | null =>
  n.link && isSafeNotificationLink(n.link) ? n.link : null;

/** "Greenridge · 5 min ago · Notices" */
function notificationMeta(n: AppNotification, now?: Date): string {
  return [n.institutionName, formatWhen(n.createdAt, now), categoryInfo(n.category)?.label]
    .filter(Boolean)
    .join(" · ");
}

/**
 * One notification. The title opens its page (and marks it read); `actions`
 * holds the buttons the inbox adds.
 */
export function NotificationItem({
  notification: n,
  compact = false,
  onOpen,
  actions,
}: {
  notification: AppNotification;
  compact?: boolean;
  onOpen: (n: AppNotification) => void;
  actions?: ReactNode;
}) {
  const unread = n.readAt === null;
  const link = safeLink(n);
  const title = (
    <>
      {unread ? <span className="sr-only">Unread: </span> : null}
      {n.title}
    </>
  );
  return (
    <li className={cn("notification-item", unread && "is-unread", compact && "is-compact")}>
      <NotificationSymbol category={n.category} />
      <div className="notification-item-text">
        {link ? (
          <Link to={link} className="notification-item-title" onClick={() => onOpen(n)}>
            {title}
          </Link>
        ) : (
          <button type="button" className="notification-item-title" onClick={() => onOpen(n)}>
            {title}
          </button>
        )}
        {n.body && !compact ? <p>{n.body}</p> : null}
        <small>{notificationMeta(n)}</small>
      </div>
      {unread ? <span className="notification-unread-dot" aria-hidden="true" /> : null}
      {actions ? <div className="notification-item-actions">{actions}</div> : null}
    </li>
  );
}
