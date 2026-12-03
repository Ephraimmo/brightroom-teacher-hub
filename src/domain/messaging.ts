/**
 * Class announcements and messaging (tracker P7-05). The database applies the
 * same rules (db/pending/P7-05-messaging.sql); demo mode uses these directly.
 *
 * Conversations are only ever teacher ↔ parent or teacher ↔ learner, about a
 * learner the teacher teaches now. Learners never message each other.
 */

export type AnnouncementAudience = "learners" | "parents" | "both";
export type ConversationKind = "parent" | "learner";

export const AUDIENCES: readonly { code: AnnouncementAudience; label: string }[] = [
  { code: "both", label: "Learners and parents" },
  { code: "learners", label: "Learners" },
  { code: "parents", label: "Parents" },
];

export const MESSAGE_MAX = 2000;
export const MESSAGES_PER_10_MIN = 30;

/** Phone numbers, emails and links, which aren't allowed in messages with learners. */
export function hasContactDetails(text: string): boolean {
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text)) return true;
  if (/(https?:\/\/|www\.)/i.test(text)) return true;
  return /\+?\d{9,}/.test(text.replace(/[\s().-]/g, ""));
}

export function validateMessage(body: string, kind: ConversationKind): string | null {
  const text = body.trim();
  if (text.length < 1 || text.length > MESSAGE_MAX) {
    return `Write a message of up to ${MESSAGE_MAX.toLocaleString("en-ZA")} characters.`;
  }
  if (kind === "learner" && hasContactDetails(text)) {
    return "Messages with learners can't include phone numbers, email addresses or links.";
  }
  return null;
}

export interface AnnouncementForm {
  classId: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
}

export const EMPTY_ANNOUNCEMENT: AnnouncementForm = {
  classId: "",
  title: "",
  body: "",
  audience: "both",
};

export type AnnouncementField = "classId" | "title" | "body" | "audience";
export type AnnouncementErrors = Partial<Record<AnnouncementField, string>>;

export const ANNOUNCEMENT_MESSAGES: Record<AnnouncementField, string> = {
  classId: "Choose one of your classes.",
  title: "Give the announcement a title of 3 to 120 characters.",
  body: `Write a message of up to ${MESSAGE_MAX.toLocaleString("en-ZA")} characters.`,
  audience: "Choose who should see it.",
};

export function validateAnnouncement(form: AnnouncementForm): AnnouncementErrors {
  const errors: AnnouncementErrors = {};
  if (!form.classId) errors.classId = ANNOUNCEMENT_MESSAGES.classId;
  const title = form.title.trim();
  if (title.length < 3 || title.length > 120) errors.title = ANNOUNCEMENT_MESSAGES.title;
  const body = form.body.trim();
  if (body.length < 1 || body.length > MESSAGE_MAX) errors.body = ANNOUNCEMENT_MESSAGES.body;
  if (!AUDIENCES.some((a) => a.code === form.audience))
    errors.audience = ANNOUNCEMENT_MESSAGES.audience;
  return errors;
}

const SETUP_MISSING =
  "Messaging isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function messagingError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRM1":
      if (hint === "title") return ANNOUNCEMENT_MESSAGES.title;
      if (hint === "audience") return ANNOUNCEMENT_MESSAGES.audience;
      if (hint === "reason") return "Keep the reason under 500 characters.";
      return ANNOUNCEMENT_MESSAGES.body;
    case "LBRM2":
      return "Messaging isn't possible here: the teacher no longer teaches this learner, or the school has switched these messages off.";
    case "LBRM3":
      return "Messages with learners can't include phone numbers, email addresses or links.";
    case "LBRM4":
      return `You've sent ${MESSAGES_PER_10_MIN} messages in 10 minutes. Please wait a little.`;
    case "LBR02":
      return "Give a reason (at least 3 characters).";
    case "LBR03":
      return "That couldn't be found.";
    case "42501":
      return "You don't have permission to do that.";
    case "PGRST202":
    case "42P01":
      return SETUP_MISSING;
    default:
      return "That didn't work. Please try again.";
  }
}
