/**
 * Assignments (tracker P7-01). The database enforces the same rules
 * (db/pending/P7-01-assignments.sql).
 */
import type { StatusTone } from "@/components/design/status-pill";

export type AssignmentStatus = "draft" | "published" | "cancelled";

/** What a teacher sees: a published assignment is scheduled, open or past due. */
export type AssignmentStage = "draft" | "scheduled" | "open" | "past_due" | "cancelled";

export const STAGE_LABELS: Record<AssignmentStage, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  open: "Open",
  past_due: "Past due",
  cancelled: "Cancelled",
};

export const STAGE_TONES: Record<AssignmentStage, StatusTone> = {
  draft: "neutral",
  scheduled: "info",
  open: "success",
  past_due: "warning",
  cancelled: "danger",
};

export function assignmentStage(
  a: { status: AssignmentStatus; releaseAt: string; dueAt: string },
  now: Date = new Date(),
): AssignmentStage {
  if (a.status !== "published") return a.status;
  if (Date.parse(a.releaseAt) > now.getTime()) return "scheduled";
  return Date.parse(a.dueAt) > now.getTime() ? "open" : "past_due";
}

/** South Africa has no daylight saving, so a school time is always UTC+2. */
const SA_OFFSET = "+02:00";

/** A datetime-local value ("2026-12-01T08:00") as an instant, or null. */
export function instantFromLocal(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00${SA_OFFSET}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** An instant as a datetime-local value in South African time. */
export function localFromInstant(instant: string): string {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() + 2 * 3_600_000).toISOString().slice(0, 16);
}

const DATE_TIME = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

export function whenText(instant: string): string {
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? instant : DATE_TIME.format(date);
}

export interface TargetChoice {
  classId: string;
  /** Null means the whole class. */
  learnerIds: string[] | null;
}

export interface AssignmentForm {
  /** "<institution id>|<subject code>" of one of the teacher's subjects. */
  subjectKey: string;
  title: string;
  instructions: string;
  maxMarks: string;
  /** datetime-local; empty means now. */
  releaseAt: string;
  dueAt: string;
  targets: TargetChoice[];
}

export const EMPTY_ASSIGNMENT: AssignmentForm = {
  subjectKey: "",
  title: "",
  instructions: "",
  maxMarks: "",
  releaseAt: "",
  dueAt: "",
  targets: [],
};

export type AssignmentField =
  "subject" | "title" | "instructions" | "maxMarks" | "releaseAt" | "dueAt" | "targets" | "files";
export type AssignmentErrors = Partial<Record<AssignmentField, string>>;

export const MAX_ATTACHMENTS = 10;

export function validateAssignment(
  form: AssignmentForm,
  { publishing, now = new Date() }: { publishing: boolean; now?: Date },
): AssignmentErrors {
  const errors: AssignmentErrors = {};
  if (!form.subjectKey) errors.subject = "Choose a subject you teach.";
  const title = form.title.trim();
  if (title.length < 2 || title.length > 150)
    errors.title = "Give it a title (2 to 150 characters).";
  if (form.instructions.length > 10_000) errors.instructions = "Keep the instructions shorter.";
  const marks = form.maxMarks.trim();
  if (marks && !(/^\d+$/.test(marks) && Number(marks) >= 1 && Number(marks) <= 1000)) {
    errors.maxMarks = "Marks are a number from 1 to 1000, or leave it empty.";
  }
  const release = form.releaseAt ? instantFromLocal(form.releaseAt) : now.toISOString();
  const due = instantFromLocal(form.dueAt);
  if (!release) errors.releaseAt = "Choose a release date and time.";
  if (!due) errors.dueAt = "Choose when it's due.";
  else if (release && due <= release) errors.dueAt = "The due time must be after the release time.";
  else if (publishing && due <= now.toISOString())
    errors.dueAt = "That due time has already passed.";
  if (form.targets.length === 0) errors.targets = "Choose at least one class.";
  else if (form.targets.some((t) => t.learnerIds !== null && t.learnerIds.length === 0)) {
    errors.targets = "Choose at least one learner, or give it to the whole class.";
  }
  return errors;
}

const HINTS: Record<string, AssignmentField> = {
  title: "title",
  instructions: "instructions",
  max_marks: "maxMarks",
  due_at: "dueAt",
  targets: "targets",
  files: "files",
};

export function assignmentError(error: unknown): {
  field: AssignmentField | null;
  message: string;
} {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRA1": {
      const field = HINTS[String(e["hint"] ?? "")] ?? null;
      return {
        field,
        message:
          field === "dueAt"
            ? "The due time must be after the release time, and still to come."
            : field === "files"
              ? "One of the files can't be attached."
              : "Check the details and try again.",
      };
    }
    case "LBRA2":
      return { field: "targets", message: "You don't teach this subject to one of those classes." };
    case "LBRA3":
      return { field: null, message: "This assignment can't be changed like that any more." };
    case "LBR02":
      return { field: null, message: "Say why you're cancelling it." };
    case "LBR03":
      return { field: null, message: "That assignment couldn't be found." };
    case "42501":
      return { field: null, message: "You're not allowed to do this." };
    case "PGRST202":
      return {
        field: null,
        message:
          "This isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.",
      };
    default:
      return { field: null, message: "That didn't save. Please try again." };
  }
}
