import { Link } from "@tanstack/react-router";
import { BellOff } from "lucide-react";
import { useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { AccountStatusGate } from "@/components/app-shell/account-status-gate";
import { AppShell } from "@/components/app-shell/app-shell";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { Button } from "@/components/ui/button";
import { notificationError } from "@/domain/notifications";
import { orderedRoles } from "@/domain/navigation";
import {
  useNotificationActions,
  useNotificationInbox,
  useUnreadCount,
} from "@/hooks/use-notifications";
import { useUserRoles } from "@/hooks/use-user-roles";
import type { AppNotification } from "@/lib/notifications";

import { NotificationItem } from "./notification-item";
import { NotificationSettings } from "./notification-settings";

/** /notifications: everyone's inbox and notification settings (P4-07). */
export function NotificationsPage() {
  const { user, isLoading } = useAuth();
  const roles = useUserRoles();

  if (isLoading) {
    return (
      <main className="auth-page">
        <p role="status">Checking your account…</p>
      </main>
    );
  }
  if (!user) {
    return (
      <main className="auth-page auth-page--compact">
        <section className="reset-panel">
          <p className="page-eyebrow">NOTIFICATIONS</p>
          <h1>Sign in to continue</h1>
          <p className="page-description">Your notifications are private to your account.</p>
          <Button className="auth-submit" asChild>
            <Link to="/auth">Sign in</Link>
          </Button>
        </section>
      </main>
    );
  }

  // The menu of the person's main role, so the inbox sits inside their own area.
  const shellRole = orderedRoles((roles.data ?? []).map((r) => r.role))[0] ?? null;
  return (
    <AccountStatusGate>
      <AppShell
        role={shellRole}
        eyebrow="MY ACCOUNT"
        title="Notifications"
        description="Updates about your account, schools, children and classes, and notices sent to you."
      >
        <Inbox />
        <NotificationSettings />
      </AppShell>
    </AccountStatusGate>
  );
}

function Inbox() {
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const inbox = useNotificationInbox(filter === "unread");
  const unread = useUnreadCount();
  const { markRead, markUnread, archive } = useNotificationActions();
  const failed = markRead.error ?? markUnread.error ?? archive.error;
  const items = inbox.data?.pages.flatMap((p) => p.items) ?? [];
  const unreadCount = unread.data ?? 0;

  const open = (n: AppNotification) => {
    if (n.readAt === null) markRead.mutate([n.id]);
  };

  return (
    <section className="workspace-panel notification-inbox" aria-label="Inbox">
      <div className="notification-toolbar">
        <div className="segmented-control" role="group" aria-label="Show">
          {(["all", "unread"] as const).map((f) => (
            <Button
              key={f}
              type="button"
              size="sm"
              variant={filter === f ? "default" : "ghost"}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              {f === "all" ? "All" : `Unread${unreadCount > 0 ? ` (${unreadCount})` : ""}`}
            </Button>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={unreadCount === 0 || markRead.isPending}
          onClick={() => markRead.mutate(null)}
        >
          Mark all as read
        </Button>
      </div>

      {failed ? (
        <p className="form-message form-message--error" role="alert">
          {notificationError(failed).message}
        </p>
      ) : null}

      {inbox.isLoading ? (
        <LoadingState label="Loading notifications…" rows={4} />
      ) : inbox.isError ? (
        <ErrorState
          title="Notifications didn't load"
          description={notificationError(inbox.error).message}
          onRetry={() => void inbox.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={BellOff}
          title={filter === "unread" ? "No unread notifications" : "No notifications yet"}
          description={
            filter === "unread"
              ? "You're all caught up."
              : "When something needs your attention, such as an invitation or a notice from your school, it appears here."
          }
        />
      ) : (
        <>
          <ul className="notification-list">
            {items.map((n) => (
              <NotificationItem
                key={n.id}
                notification={n}
                onOpen={open}
                actions={
                  <>
                    {n.readAt === null ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => markRead.mutate([n.id])}
                        aria-label={`Mark "${n.title}" as read`}
                      >
                        Mark read
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => markUnread.mutate(n.id)}
                        aria-label={`Mark "${n.title}" as unread`}
                      >
                        Mark unread
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => archive.mutate([n.id])}
                      aria-label={`Remove "${n.title}"`}
                    >
                      Remove
                    </Button>
                  </>
                }
              />
            ))}
          </ul>
          {inbox.hasNextPage ? (
            <Button
              type="button"
              variant="outline"
              className="notification-more"
              disabled={inbox.isFetchingNextPage}
              onClick={() => void inbox.fetchNextPage()}
            >
              {inbox.isFetchingNextPage ? "Loading…" : "Show older notifications"}
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
