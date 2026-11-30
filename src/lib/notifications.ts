/**
 * Notification centre calls (P4-07, db/pending/P4-07-notifications.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import type { NotificationCategory, NotificationChannel, NoticeForm } from "@/domain/notifications";
import type { PlatformRole } from "@/domain/permissions";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P4-07): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface AppNotification {
  id: string;
  category: NotificationCategory;
  title: string;
  body: string;
  /** A page inside LearnBridge, or null. */
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  institutionId: string | null;
  institutionName: string | null;
  /** Roles it was sent to (a notice), or null when it's meant for this person whatever their role. */
  audienceRoles: PlatformRole[] | null;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationPage {
  items: AppNotification[];
  /** Pass back as `before` for the next page; null when there are no more. */
  next: { createdAt: string; id: string } | null;
}

export interface PreferenceRow {
  category: NotificationCategory;
  label: string;
  description: string;
  mandatory: boolean;
  channel: NotificationChannel;
  enabled: boolean;
}

export interface SentNotice {
  id: string;
  audienceRoles: PlatformRole[];
  title: string;
  body: string;
  link: string | null;
  sentAt: string;
  sentByEmail: string | null;
  recipientCount: number;
  readCount: number;
}

export const PAGE_SIZE = 20;

/** Postgres arrays of enums can arrive as "{a,b}" text. */
function roleArray(value: unknown): PlatformRole[] | null {
  if (value == null) return null;
  if (Array.isArray(value)) return value as PlatformRole[];
  const text = String(value).replace(/^\{|\}$/g, "");
  return text ? (text.split(",") as PlatformRole[]) : [];
}

function toNotification(r: Record<string, unknown>): AppNotification {
  return {
    id: String(r["id"]),
    category: String(r["category"]) as NotificationCategory,
    title: String(r["title"]),
    body: String(r["body"] ?? ""),
    link: (r["link_path"] as string | null) ?? null,
    entityType: (r["entity_type"] as string | null) ?? null,
    entityId: (r["entity_id"] as string | null) ?? null,
    institutionId: (r["institution_id"] as string | null) ?? null,
    institutionName: (r["institution_name"] as string | null) ?? null,
    audienceRoles: roleArray(r["audience_roles"]),
    createdAt: String(r["created_at"]),
    readAt: (r["read_at"] as string | null) ?? null,
  };
}

export async function listMyNotifications(
  options: {
    unreadOnly?: boolean;
    before?: { createdAt: string; id: string } | null;
    limit?: number;
  } = {},
): Promise<NotificationPage> {
  const limit = options.limit ?? PAGE_SIZE;
  if (isDemo()) return demo.listMyNotifications({ ...options, limit });
  const { data, error } = await db.rpc("my_notifications", {
    p_unread_only: options.unreadOnly ?? false,
    p_before: options.before?.createdAt ?? null,
    p_before_id: options.before?.id ?? null,
    p_limit: limit,
  });
  if (error) throw error;
  const items = ((data as Record<string, unknown>[] | null) ?? []).map(toNotification);
  const last = items[items.length - 1];
  return {
    items,
    next: items.length === limit && last ? { createdAt: last.createdAt, id: last.id } : null,
  };
}

/** Unread count for the bell. 0 (not an error) until the SQL is applied. */
export async function unreadNotificationCount(): Promise<number> {
  if (isDemo()) return demo.unreadNotificationCount();
  const { data, error } = await db.rpc("my_unread_notification_count");
  if (error) {
    if (error.code === "PGRST202") return 0;
    throw error;
  }
  return Number(data ?? 0);
}

/** Mark these (or, with null, all) as read. Returns how many changed. */
export async function markNotificationsRead(ids: string[] | null): Promise<number> {
  if (isDemo()) return demo.markNotificationsRead(ids);
  const { data, error } = await db.rpc("mark_notifications_read", { p_ids: ids });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function markNotificationUnread(id: string): Promise<void> {
  if (isDemo()) return demo.markNotificationUnread(id);
  const { error } = await db.rpc("mark_notification_unread", { p_id: id });
  if (error) throw error;
}

export async function archiveNotifications(ids: string[]): Promise<number> {
  if (isDemo()) return demo.archiveNotifications(ids);
  const { data, error } = await db.rpc("archive_notifications", { p_ids: ids });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function myNotificationPreferences(): Promise<PreferenceRow[]> {
  if (isDemo()) return demo.myNotificationPreferences();
  const { data, error } = await db.rpc("my_notification_preferences");
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    category: String(r["category"]) as NotificationCategory,
    label: String(r["label"]),
    description: String(r["description"]),
    mandatory: Boolean(r["mandatory"]),
    channel: String(r["channel"]) as NotificationChannel,
    enabled: Boolean(r["enabled"]),
  }));
}

export async function setNotificationPreference(
  category: NotificationCategory,
  channel: NotificationChannel,
  enabled: boolean,
): Promise<void> {
  if (isDemo()) return demo.setNotificationPreference(category, channel, enabled);
  const { error } = await db.rpc("set_notification_preference", {
    p_category: category,
    p_channel: channel,
    p_enabled: enabled,
  });
  if (error) throw error;
}

/** Send a notice to roles at a school, or (institutionId null) across the platform. */
export async function sendNotice(
  institutionId: string | null,
  form: NoticeForm,
): Promise<{ noticeId: string; recipientCount: number }> {
  if (isDemo()) return demo.sendNotice(institutionId, form);
  const { data, error } = await db.rpc("send_notice", {
    p_institution_id: institutionId,
    p_roles: form.roles,
    p_title: form.title.trim(),
    p_body: form.body.trim(),
    p_link: form.link.trim() || null,
  });
  if (error) throw error;
  const row = ((data as Record<string, unknown>[] | null) ?? [])[0] ?? {};
  return {
    noticeId: String(row["notice_id"]),
    recipientCount: Number(row["recipient_count"] ?? 0),
  };
}

export async function listSentNotices(institutionId: string | null): Promise<SentNotice[]> {
  if (isDemo()) return demo.listSentNotices(institutionId);
  const { data, error } = await db.rpc("sent_notices", { p_institution_id: institutionId });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    audienceRoles: roleArray(r["audience_roles"]) ?? [],
    title: String(r["title"]),
    body: String(r["body"]),
    link: (r["link_path"] as string | null) ?? null,
    sentAt: String(r["sent_at"]),
    sentByEmail: (r["sent_by_email"] as string | null) ?? null,
    recipientCount: Number(r["recipient_count"] ?? 0),
    readCount: Number(r["read_count"] ?? 0),
  }));
}
