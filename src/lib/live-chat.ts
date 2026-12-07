/**
 * Live lesson chat (P6-08, db/pending/P6-08-lesson-chat.sql). Every check
 * happens in the database.
 */
import type { ChatKind, ChatMessage, ChatState } from "@/domain/live-chat";
import { rpcOrThrow } from "@/lib/rpc";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** Messages after `afterId` (0 for all), oldest first, and whether learner chat is on. */
export async function getChat(lessonId: string, afterId = 0): Promise<ChatState> {
  const data = await rpcOrThrow<Row[]>("live_chat_messages", {
    p_lesson_id: lessonId,
    p_after_id: afterId,
  });
  const rows = data ?? [];
  const messages: ChatMessage[] = rows.map((r) => ({
    id: Number(r["id"]),
    senderName: String(r["sender_name"]),
    senderIsHost: Boolean(r["sender_is_host"]),
    mine: Boolean(r["mine"]),
    kind: String(r["kind"]) as ChatKind,
    body: str(r["body"]),
    createdAt: String(r["created_at"]),
    hidden: Boolean(r["hidden"]),
    answer: str(r["answer"]),
    answeredByName: str(r["answered_by_name"]),
    answeredAt: str(r["answered_at"]),
  }));
  return { messages, chatEnabled: rows.length === 0 ? true : Boolean(rows[0]?.["chat_enabled"]) };
}

export async function sendChat(lessonId: string, kind: ChatKind, body: string): Promise<void> {
  await rpcOrThrow("send_live_chat", { p_lesson_id: lessonId, p_kind: kind, p_body: body.trim() });
}

export async function answerQuestion(
  lessonId: string,
  messageId: number,
  answer: string,
): Promise<void> {
  await rpcOrThrow("answer_live_question", {
    p_lesson_id: lessonId,
    p_message_id: messageId,
    p_answer: answer.trim(),
  });
}

export async function hideChat(lessonId: string, messageId: number, reason: string): Promise<void> {
  await rpcOrThrow("hide_live_chat", {
    p_lesson_id: lessonId,
    p_message_id: messageId,
    p_reason: reason.trim(),
  });
}

export async function setChatEnabled(lessonId: string, enabled: boolean): Promise<void> {
  await rpcOrThrow("set_live_chat_enabled", { p_lesson_id: lessonId, p_enabled: enabled });
}
