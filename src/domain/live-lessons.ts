/**
 * Live lesson sessions (tracker P6-02). The database applies the same rules
 * (db/pending/P6-02-live-lessons.sql); demo mode uses these directly.
 */
import { DEFAULT_TIMEZONE, localToInstant, minutesOf } from "./timetable";

export type LiveLessonMode = "online" | "hybrid";
export type LiveLessonStatus = "scheduled" | "live" | "ended" | "cancelled";
export type LiveLessonRelation = "teaching" | "learning" | "child";

export const LESSON_MODES: readonly { code: LiveLessonMode; label: string }[] = [
  { code: "online", label: "Online" },
  { code: "hybrid", label: "Hybrid (some learners in the room)" },
];

export const LESSON_LENGTHS = [30, 40, 45, 50, 60, 90, 120] as const;

export const STATUS_TEXT: Record<LiveLessonStatus, string> = {
  scheduled: "Scheduled",
  live: "Live now",
  ended: "Ended",
  cancelled: "Cancelled",
};

export interface LiveLessonForm {
  classId: string;
  /** "<subject code>" of a subject the teacher teaches that class. */
  subjectCode: string;
  title: string;
  description: string;
  /** "YYYY-MM-DD" and "HH:MM" at the school. */
  date: string;
  time: string;
  minutes: string;
  mode: LiveLessonMode;
}

export const EMPTY_LIVE_LESSON: LiveLessonForm = {
  classId: "",
  subjectCode: "",
  title: "",
  description: "",
  date: "",
  time: "09:00",
  minutes: "45",
  mode: "online",
};

export type LiveLessonField = "class" | "title" | "description" | "time" | "minutes" | "mode";
export type LiveLessonErrors = Partial<Record<LiveLessonField, string>>;

export const LESSON_MESSAGES: Record<LiveLessonField, string> = {
  class: "Choose the class and subject you teach.",
  title: "Give the lesson a title of 3 to 120 characters.",
  description: "Keep the description under 1,000 characters.",
  time: "Choose a date and time that isn't in the past.",
  minutes: "A lesson lasts from 10 minutes to 4 hours.",
  mode: "Choose online or hybrid.",
};

/** The start as a real instant at the school, or null when date or time are missing. */
export function lessonStart(
  form: Pick<LiveLessonForm, "date" | "time">,
  timeZone: string = DEFAULT_TIMEZONE,
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date) || Number.isNaN(minutesOf(form.time))) return null;
  return localToInstant(form.date, form.time, timeZone);
}

export function validateLiveLesson(form: LiveLessonForm, now: Date = new Date()): LiveLessonErrors {
  const errors: LiveLessonErrors = {};
  if (!form.classId || !form.subjectCode) errors.class = LESSON_MESSAGES.class;
  const title = form.title.trim();
  if (title.length < 3 || title.length > 120) errors.title = LESSON_MESSAGES.title;
  if (form.description.trim().length > 1000) errors.description = LESSON_MESSAGES.description;
  const start = lessonStart(form);
  if (!start || new Date(start).getTime() < now.getTime() - 5 * 60_000)
    errors.time = LESSON_MESSAGES.time;
  const minutes = Number(form.minutes);
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 240)
    errors.minutes = LESSON_MESSAGES.minutes;
  if (!LESSON_MODES.some((m) => m.code === form.mode)) errors.mode = LESSON_MESSAGES.mode;
  return errors;
}

/** Whether a scheduled lesson can still be changed or cancelled. */
export const canChange = (status: LiveLessonStatus): boolean => status === "scheduled";

/** Two time ranges overlap (touching ends don't). */
export const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) =>
  aStart < bEnd && bStart < aEnd;

const SETUP_MISSING =
  "Live lessons aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function liveLessonError(error: unknown): {
  field: LiveLessonField | null;
  message: string;
} {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRL1": {
      const field =
        (["title", "description", "time", "minutes", "mode"] as const).find((f) => f === hint) ??
        null;
      if (hint === "range") return { field: null, message: "Choose up to 90 days." };
      return {
        field,
        message: field ? LESSON_MESSAGES[field] : "Check the details and try again.",
      };
    }
    case "LBRL2":
      return { field: "time", message: "You already host a lesson at that time." };
    case "LBRL3":
      return { field: "class", message: "You aren't assigned to teach that class and subject." };
    case "LBRL4":
      return {
        field: null,
        message: "That lesson has started, ended or been cancelled, so it can't be changed.",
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
