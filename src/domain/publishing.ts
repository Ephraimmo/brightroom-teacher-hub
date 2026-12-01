/**
 * Publishing resources to classes (tracker P5-04). The database decides who
 * may publish and who sees what (db/pending/P5-04-resource-publishing.sql).
 * Dates are South African time (no daylight saving), whatever the device says.
 */
import type { StatusTone } from "@/components/design/status-pill";

export type PublicationState = "none" | "scheduled" | "live" | "ended";

export function publicationState(
  publishAt: string | null,
  unpublishAt: string | null,
  now: Date = new Date(),
): PublicationState {
  if (!publishAt) return "none";
  if (Date.parse(publishAt) > now.getTime()) return "scheduled";
  if (unpublishAt && Date.parse(unpublishAt) <= now.getTime()) return "ended";
  return "live";
}

export const PUBLICATION_LABELS: Record<PublicationState, string> = {
  none: "Not published",
  scheduled: "Scheduled",
  live: "Learners can see it",
  ended: "Taken down",
};

export const PUBLICATION_TONES: Record<PublicationState, StatusTone> = {
  none: "neutral",
  scheduled: "info",
  live: "success",
  ended: "neutral",
};

/** A date-and-time field's value ("2026-12-05T07:30"), read as South African time. */
export function southAfricanTime(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+02:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export interface PublishForm {
  classIds: string[];
  /** Empty means now. */
  from: string;
  /** Empty means until taken down. */
  until: string;
}

export const EMPTY_PUBLISH: PublishForm = { classIds: [], from: "", until: "" };

/** The same checks as publish_resource(); null when the form is fine. */
export function publishFormProblem(form: PublishForm, now: Date = new Date()): string | null {
  if (form.classIds.length === 0) return "Choose at least one class.";
  const from = form.from ? southAfricanTime(form.from) : null;
  if (form.from && !from) return "Check the start date and time.";
  const start = Math.max(from ? Date.parse(from) : now.getTime(), now.getTime());
  if (start > now.getTime() + 366 * 86_400_000) return "Publish within the next year.";
  if (form.until) {
    const until = southAfricanTime(form.until);
    if (!until) return "Check the end date and time.";
    if (Date.parse(until) <= start) return "The end must be after the start.";
  }
  return null;
}

export function publishErrorMessage(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  switch (code) {
    case "LBRP1":
      return "Check the dates: the end must be after the start, within the next year.";
    case "LBRP2":
      return "You can only publish to classes where you teach this subject.";
    case "LBRP3":
      return "Staff-only or archived resources can't be published.";
    case "LBRR1":
      return "Keep the notes under 20,000 characters.";
    case "LBR03":
      return "That resource no longer exists, or isn't yours to change.";
    case "PGRST202":
    case "PGRST205":
      return "Publishing isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "That didn't work. Please try again.";
  }
}

export const NOTES_MAX = 20_000;
