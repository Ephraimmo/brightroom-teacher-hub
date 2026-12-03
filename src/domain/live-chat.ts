/**
 * Chat, questions and answers in a live lesson (tracker P6-08). The database
 * applies the same rules (db/pending/P6-08-lesson-chat.sql); demo mode uses
 * these directly.
 */
import { hasContactDetails } from "./messaging";

export type ChatKind = "chat" | "question";

export const CHAT_MAX = 400;
export const ANSWER_MAX = 1000;
/** Learners can send this many messages a minute. */
export const CHAT_PER_MINUTE = 12;

export interface ChatMessage {
  id: number;
  senderName: string;
  senderIsHost: boolean;
  mine: boolean;
  kind: ChatKind;
  /** null when a host hid it and you aren't a host. */
  body: string | null;
  createdAt: string;
  hidden: boolean;
  answer: string | null;
  answeredByName: string | null;
  answeredAt: string | null;
}

export interface ChatState {
  messages: ChatMessage[];
  chatEnabled: boolean;
}

/** What stops a message being sent, or null when it's fine. */
export function validateChat(body: string, asHost: boolean): string | null {
  const text = body.trim();
  if (text.length < 1 || text.length > CHAT_MAX)
    return `Write a message of up to ${CHAT_MAX} characters.`;
  if (!asHost && hasContactDetails(text)) {
    return "Phone numbers, email addresses and links can't be shared in a lesson.";
  }
  return null;
}

/** Questions the teacher hasn't answered yet, oldest first. */
export const openQuestions = (messages: readonly ChatMessage[]): ChatMessage[] =>
  messages.filter((m) => m.kind === "question" && !m.hidden && !m.answer);

const SETUP_MISSING =
  "Chat isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function chatError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRC1":
      return `Write a message of up to ${CHAT_MAX} characters.`;
    case "LBRC2":
      return "Your teacher has switched chat off. You can still send a question.";
    case "LBRC3":
      return "You're sending messages very fast. Wait a moment.";
    case "LBRC4":
      return "Phone numbers, email addresses and links can't be shared in a lesson.";
    case "LBRJ2":
      return "You're not in this lesson, or it's over.";
    case "LBR02":
      return "Give a reason (at least 3 characters).";
    case "LBR03":
      return "That couldn't be found.";
    case "PGRST202":
    case "42P01":
      return SETUP_MISSING;
    default:
      return "That didn't send. Please try again.";
  }
}
