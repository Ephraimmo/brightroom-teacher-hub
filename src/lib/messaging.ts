/**
 * Class announcements and messaging calls (P7-05, db/pending/P7-05-messaging.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import type { AnnouncementAudience, AnnouncementForm, ConversationKind } from "@/domain/messaging";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P7-05): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const rows = (data: unknown) => (data as Row[] | null) ?? [];

export interface ClassAnnouncement {
  id: string;
  classId: string;
  className: string;
  institutionName: string;
  authorName: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  createdAt: string;
  mine: boolean;
}

export interface MessageContact {
  learnerId: string;
  learnerName: string;
  teacherMembershipId: string;
  teacherName: string;
  otherUserId: string;
  otherName: string;
  kind: ConversationKind;
  institutionName: string;
}

export interface Conversation {
  id: string;
  institutionName: string;
  learnerId: string;
  learnerName: string;
  kind: ConversationKind;
  withName: string;
  iAmTeacher: boolean;
  lastMessageAt: string | null;
  lastMessage: string | null;
  unreadCount: number;
  canSend: boolean;
}

export interface Message {
  id: string;
  senderName: string;
  mine: boolean;
  /** null when the school removed it (the two people don't see the text). */
  body: string | null;
  createdAt: string;
  hidden: boolean;
  hiddenReason: string | null;
}

export interface MessageReport {
  id: string;
  messageId: string;
  conversationId: string;
  reason: string;
  status: "open" | "dismissed" | "removed";
  createdAt: string;
  reportedByName: string;
  senderName: string;
  messageBody: string;
  messageHidden: boolean;
  learnerName: string;
  teacherName: string;
  otherName: string;
  kind: ConversationKind;
  note: string | null;
}

export async function listMyAnnouncements(): Promise<ClassAnnouncement[]> {
  if (isDemo()) return demo.listMyAnnouncements();
  const { data, error } = await db.rpc("my_class_announcements");
  if (error) throw error;
  return rows(data).map((r) => ({
    id: String(r["id"]),
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    institutionName: String(r["institution_name"]),
    authorName: String(r["author_name"]),
    title: String(r["title"]),
    body: String(r["body"]),
    audience: String(r["audience"]) as AnnouncementAudience,
    createdAt: String(r["created_at"]),
    mine: Boolean(r["mine"]),
  }));
}

export async function postAnnouncement(form: AnnouncementForm): Promise<number> {
  if (isDemo()) return demo.postAnnouncement(form);
  const { data, error } = await db.rpc("post_class_announcement", {
    p_class_id: form.classId,
    p_title: form.title.trim(),
    p_body: form.body.trim(),
    p_audience: form.audience,
  });
  if (error) throw error;
  return Number(rows(data)[0]?.["recipient_count"] ?? 0);
}

export async function removeAnnouncement(id: string, reason: string): Promise<void> {
  if (isDemo()) return demo.removeAnnouncement(id, reason);
  const { error } = await db.rpc("remove_class_announcement", {
    p_id: id,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

export async function listMessageContacts(): Promise<MessageContact[]> {
  if (isDemo()) return demo.listMessageContacts();
  const { data, error } = await db.rpc("message_contacts");
  if (error) throw error;
  return rows(data).map((r) => ({
    learnerId: String(r["learner_id"]),
    learnerName: String(r["learner_name"]),
    teacherMembershipId: String(r["teacher_membership_id"]),
    teacherName: String(r["teacher_name"]),
    otherUserId: String(r["other_user_id"]),
    otherName: String(r["other_name"]),
    kind: String(r["kind"]) as ConversationKind,
    institutionName: String(r["institution_name"]),
  }));
}

export async function startConversation(contact: MessageContact): Promise<string> {
  if (isDemo()) return demo.startConversation(contact);
  const { data, error } = await db.rpc("start_conversation", {
    p_learner_id: contact.learnerId,
    p_teacher_membership_id: contact.teacherMembershipId,
    p_other_user_id: contact.otherUserId,
  });
  if (error) throw error;
  return String(data);
}

export async function listMyConversations(): Promise<Conversation[]> {
  if (isDemo()) return demo.listMyConversations();
  const { data, error } = await db.rpc("my_conversations");
  if (error) throw error;
  return rows(data).map((r) => ({
    id: String(r["id"]),
    institutionName: String(r["institution_name"]),
    learnerId: String(r["learner_id"]),
    learnerName: String(r["learner_name"]),
    kind: String(r["kind"]) as ConversationKind,
    withName: String(r["with_name"]),
    iAmTeacher: Boolean(r["i_am_teacher"]),
    lastMessageAt: str(r["last_message_at"]),
    lastMessage: str(r["last_message"]),
    unreadCount: Number(r["unread_count"] ?? 0),
    canSend: Boolean(r["can_send"]),
  }));
}

export async function listMessages(conversationId: string): Promise<Message[]> {
  if (isDemo()) return demo.listMessages(conversationId);
  const { data, error } = await db.rpc("conversation_messages", {
    p_conversation_id: conversationId,
  });
  if (error) throw error;
  return rows(data).map((r) => ({
    id: String(r["id"]),
    senderName: String(r["sender_name"]),
    mine: Boolean(r["mine"]),
    body: str(r["body"]),
    createdAt: String(r["created_at"]),
    hidden: Boolean(r["hidden"]),
    hiddenReason: str(r["hidden_reason"]),
  }));
}

export async function sendMessage(conversationId: string, body: string): Promise<void> {
  if (isDemo()) return demo.sendMessage(conversationId, body);
  const { error } = await db.rpc("send_message", {
    p_conversation_id: conversationId,
    p_body: body.trim(),
  });
  if (error) throw error;
}

export async function markConversationRead(conversationId: string): Promise<void> {
  if (isDemo()) return demo.markConversationRead(conversationId);
  const { error } = await db.rpc("mark_conversation_read", { p_conversation_id: conversationId });
  if (error) throw error;
}

export async function reportMessage(messageId: string, reason: string): Promise<void> {
  if (isDemo()) return demo.reportMessage(messageId, reason);
  const { error } = await db.rpc("report_message", {
    p_message_id: messageId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

export async function listMessageReports(institutionId: string): Promise<MessageReport[]> {
  if (isDemo()) return demo.listMessageReports(institutionId);
  const { data, error } = await db.rpc("school_message_reports", {
    p_institution_id: institutionId,
  });
  if (error) throw error;
  return rows(data).map((r) => ({
    id: String(r["id"]),
    messageId: String(r["message_id"]),
    conversationId: String(r["conversation_id"]),
    reason: String(r["reason"]),
    status: String(r["status"]) as MessageReport["status"],
    createdAt: String(r["created_at"]),
    reportedByName: String(r["reported_by_name"]),
    senderName: String(r["sender_name"]),
    messageBody: String(r["message_body"]),
    messageHidden: Boolean(r["message_hidden"]),
    learnerName: String(r["learner_name"]),
    teacherName: String(r["teacher_name"]),
    otherName: String(r["other_name"]),
    kind: String(r["kind"]) as ConversationKind,
    note: str(r["note"]),
  }));
}

export async function resolveMessageReport(
  reportId: string,
  action: "dismiss" | "remove",
  note: string,
): Promise<void> {
  if (isDemo()) return demo.resolveMessageReport(reportId, action, note);
  const { error } = await db.rpc("resolve_message_report", {
    p_report_id: reportId,
    p_action: action,
    p_note: note.trim(),
  });
  if (error) throw error;
}
