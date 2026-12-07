import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/auth-provider";
import {
  archiveNotifications,
  listMyNotifications,
  markNotificationsRead,
  markNotificationUnread,
  unreadNotificationCount,
} from "@/lib/notifications";

/** Everything notification-related for one person shares this key prefix. */
export const notificationsKey = (userId: string | undefined) => [
  "notifications",
  userId ?? "signed-out",
];

/** How often the bell checks for new notifications while the page is open. */
export const UNREAD_POLL_MS = 60_000;

/** Unread count for the bell: refreshed every minute and when the tab regains focus. */
export function useUnreadCount() {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...notificationsKey(user?.id), "unread"],
    enabled: Boolean(user),
    retry: false,
    refetchInterval: UNREAD_POLL_MS,
    refetchOnWindowFocus: true,
    queryFn: unreadNotificationCount,
  });
}

/** The inbox, newest first, a page at a time. */
export function useNotificationInbox(unreadOnly: boolean, pageSize?: number) {
  const { user } = useAuth();
  return useInfiniteQuery({
    queryKey: [...notificationsKey(user?.id), "inbox", unreadOnly, pageSize ?? "default"],
    enabled: Boolean(user),
    retry: false,
    initialPageParam: null as { createdAt: string; id: string } | null,
    queryFn: ({ pageParam }) =>
      listMyNotifications({
        unreadOnly,
        before: pageParam,
        ...(pageSize ? { limit: pageSize } : {}),
      }),
    getNextPageParam: (last) => last.next,
  });
}

/** Read / unread / archive, refreshing the bell and the inbox afterwards. */
export function useNotificationActions() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: notificationsKey(user?.id) });
  const markRead = useMutation({
    mutationFn: (ids: string[] | null) => markNotificationsRead(ids),
    onSettled: refresh,
  });
  const markUnread = useMutation({
    mutationFn: (id: string) => markNotificationUnread(id),
    onSettled: refresh,
  });
  const archive = useMutation({
    mutationFn: (ids: string[]) => archiveNotifications(ids),
    onSettled: refresh,
  });
  return { markRead, markUnread, archive };
}
