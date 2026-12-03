/**
 * Parent-teacher meeting booking (tracker P7-06). The database applies the
 * same rules (db/pending/P7-06-meetings.sql); demo mode uses these directly.
 */
import { DEFAULT_TIMEZONE, localToInstant, minutesOf } from "./timetable";

export type MeetingMode = "online" | "in_person";

export const MEETING_MODES: readonly { code: MeetingMode; label: string }[] = [
  { code: "in_person", label: "In person" },
  { code: "online", label: "Online" },
];

export const MEETING_LENGTHS = [10, 15, 20, 30, 45, 60] as const;

export interface MeetingSlotForm {
  institutionId: string;
  /** "YYYY-MM-DD" at the school. */
  date: string;
  /** "HH:MM" at the school. */
  time: string;
  minutes: string;
  mode: MeetingMode;
  location: string;
}

export const EMPTY_MEETING_SLOT: MeetingSlotForm = {
  institutionId: "",
  date: "",
  time: "15:00",
  minutes: "15",
  mode: "in_person",
  location: "",
};

export type MeetingField = "institutionId" | "time" | "minutes" | "mode" | "location";
export type MeetingErrors = Partial<Record<MeetingField, string>>;

export const MEETING_MESSAGES: Record<MeetingField, string> = {
  institutionId: "Choose the school.",
  time: "Choose a date and time at least an hour from now and within 120 days.",
  minutes: "A meeting lasts from 10 to 60 minutes.",
  mode: "Choose online or in person.",
  location: "Keep the place or link description under 120 characters.",
};

/** The slot's start as a real instant, or null when date or time are missing or invalid. */
export function slotInstant(
  form: MeetingSlotForm,
  timeZone: string = DEFAULT_TIMEZONE,
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date) || Number.isNaN(minutesOf(form.time))) return null;
  return localToInstant(form.date, form.time, timeZone);
}

export function validateMeetingSlot(
  form: MeetingSlotForm,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): MeetingErrors {
  const errors: MeetingErrors = {};
  if (!form.institutionId) errors.institutionId = MEETING_MESSAGES.institutionId;
  const start = slotInstant(form, timeZone);
  const at = start ? new Date(start).getTime() : Number.NaN;
  if (Number.isNaN(at) || at < now.getTime() + 3_600_000 || at > now.getTime() + 120 * 86_400_000) {
    errors.time = MEETING_MESSAGES.time;
  }
  const minutes = Number(form.minutes);
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 60)
    errors.minutes = MEETING_MESSAGES.minutes;
  if (!MEETING_MODES.some((m) => m.code === form.mode)) errors.mode = MEETING_MESSAGES.mode;
  if (form.location.trim().length > 120) errors.location = MEETING_MESSAGES.location;
  return errors;
}

/** Two time ranges overlap (touching ends don't). */
export const rangesOverlap = (aStart: string, aEnd: string, bStart: string, bEnd: string) =>
  aStart < bEnd && bStart < aEnd;

const SETUP_MISSING =
  "Meeting booking isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

/** A message (and the form field it belongs to) for a meeting error. */
export function meetingError(error: unknown): { field: MeetingField | null; message: string } {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRP1": {
      const field: MeetingField | null =
        hint === "time" || hint === "minutes" || hint === "mode" || hint === "location"
          ? hint
          : null;
      return {
        field,
        message: field ? MEETING_MESSAGES[field] : "Keep the note under 300 characters.",
      };
    }
    case "LBRP2":
      return { field: "time", message: "You already offer a meeting at that time." };
    case "LBRP3":
      return {
        field: null,
        message: "Someone has just booked that meeting. Please choose another.",
      };
    case "LBRP4":
      return { field: null, message: "You already have a meeting at that time." };
    case "LBRP5":
      return {
        field: null,
        message:
          "That meeting can't be booked: it's no longer open, the teacher doesn't teach your child now, or the school has switched these messages off.",
      };
    case "LBR02":
      return { field: null, message: "Give a reason (at least 3 characters)." };
    case "LBR03":
      return { field: null, message: "That couldn't be found." };
    case "42501":
      return { field: null, message: "You don't have permission to do that." };
    case "PGRST202":
    case "42P01":
      return { field: null, message: SETUP_MISSING };
    default:
      return { field: null, message: "That didn't work. Please try again." };
  }
}
