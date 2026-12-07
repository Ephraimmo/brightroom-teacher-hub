/**
 * Exam scheduling and access rules (tracker P8-03). The database applies the
 * same rule in sitting_access() (db/pending/P8-03-assessment-scheduling.sql).
 * Times are absolute instants; the app enters and shows them in South African
 * time (see instantFromLocal in ./assignments).
 */
import { instantFromLocal } from "./assignments";

export type SittingAccess =
  "not_eligible" | "upcoming" | "open" | "late_closed" | "closed" | "cancelled";

export const ACCESS_LABEL: Record<SittingAccess, string> = {
  not_eligible: "Not for you",
  upcoming: "Not open yet",
  open: "Open now",
  late_closed: "Too late to start",
  closed: "Closed",
  cancelled: "Cancelled",
};

export interface SittingWindow {
  opensAt: string;
  closesAt: string;
  /** Minutes after opening a learner may still start; null = until it closes. */
  lateEntryMinutes: number | null;
  cancelled: boolean;
}

/** The access rule for an eligible learner at a moment. */
export function sittingAccess(
  w: SittingWindow,
  eligible: boolean,
  now: Date = new Date(),
): SittingAccess {
  if (!eligible) return "not_eligible";
  if (w.cancelled) return "cancelled";
  const t = now.getTime();
  const opens = Date.parse(w.opensAt);
  if (t < opens) return "upcoming";
  if (t >= Date.parse(w.closesAt)) return "closed";
  if (w.lateEntryMinutes !== null && t > opens + w.lateEntryMinutes * 60_000) return "late_closed";
  return "open";
}

/** When this learner's time runs out if they start at `startedAt`. */
export function sittingDeadline(
  w: Pick<SittingWindow, "closesAt">,
  minutes: number,
  startedAt: string,
): string {
  const end = Math.min(Date.parse(startedAt) + minutes * 60_000, Date.parse(w.closesAt));
  return new Date(end).toISOString();
}

export interface SittingForm {
  classId: string;
  /** datetime-local values in school time. */
  opensAt: string;
  closesAt: string;
  /** Empty = may start any time before it closes. */
  lateEntry: string;
}

export const EMPTY_SITTING: SittingForm = { classId: "", opensAt: "", closesAt: "", lateEntry: "" };

export type SittingField = "classId" | "opensAt" | "closesAt" | "lateEntry";
export type SittingErrors = Partial<Record<SittingField, string>>;

export function validateSitting(
  form: SittingForm,
  isNew: boolean,
  now: Date = new Date(),
): SittingErrors {
  const errors: SittingErrors = {};
  if (!form.classId) errors.classId = "Choose a class.";
  const opens = instantFromLocal(form.opensAt);
  const closes = instantFromLocal(form.closesAt);
  if (!opens) errors.opensAt = "Choose when it opens.";
  if (!closes) errors.closesAt = "Choose when it closes.";
  if (opens && closes) {
    const span = Date.parse(closes) - Date.parse(opens);
    if (span <= 0) errors.closesAt = "It must close after it opens.";
    else if (span > 30 * 86_400_000) errors.closesAt = "Keep the window to 30 days or less.";
    else if (isNew && Date.parse(closes) <= now.getTime()) errors.closesAt = "That's in the past.";
  }
  const late = form.lateEntry.trim();
  if (late && (!/^\d+$/.test(late) || Number(late) > 1440)) {
    errors.lateEntry = "Minutes from 0 to 1440, or leave empty.";
  }
  return errors;
}

export function sittingError(error: unknown): { field: SittingField | null; message: string } {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRS1":
      if (hint === "closes_at") return { field: "closesAt", message: "Check the close time." };
      if (hint === "late_entry")
        return { field: "lateEntry", message: "Check the late-entry minutes." };
      if (hint === "extra_minutes")
        return { field: null, message: "Extra time is 0 to 600 minutes." };
      return { field: null, message: "Check the details and try again." };
    case "LBRS2":
      return { field: null, message: "Publish the assessment before scheduling it." };
    case "LBRS3":
      return {
        field: "classId",
        message: "That class is in another grade, or you don't teach it this subject.",
      };
    case "LBRS4":
      return {
        field: null,
        message: "It has started: you can only close it later or cancel it.",
      };
    case "LBR03":
      return { field: null, message: "That sitting isn't yours to change." };
    case "PGRST202":
      return { field: null, message: "Exam scheduling isn't switched on in the database yet." };
    default:
      return { field: null, message: "That didn't save. Please try again." };
  }
}
