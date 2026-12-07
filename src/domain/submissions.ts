/**
 * Assignment submissions (tracker P7-02). The database enforces the same
 * rules (db/pending/P7-02-submissions.sql).
 */
import type { StatusTone } from "@/components/design/status-pill";

export type SubmissionStatus = "draft" | "submitted" | "returned" | "marked";

export const MAX_ANSWER_LENGTH = 20_000;
export const MAX_ANSWER_FILES = 10;

/** May the learner still change and hand in their answer? */
export function submissionOpen(
  status: SubmissionStatus | null,
  dueAt: string,
  now: Date = new Date(),
): boolean {
  if (status === null || status === "draft" || status === "returned") return true;
  return status === "submitted" && now.getTime() <= Date.parse(dueAt);
}

/** What the learner is told about where their answer stands. */
export function submissionSummary(
  submission: { status: SubmissionStatus; late: boolean } | null,
  dueAt: string,
  now: Date = new Date(),
): { label: string; tone: StatusTone } {
  const overdue = now.getTime() > Date.parse(dueAt);
  if (!submission || submission.status === "draft") {
    if (overdue) return { label: "Late: not handed in", tone: "danger" };
    return submission
      ? { label: "Draft saved", tone: "warning" }
      : { label: "Not started", tone: "neutral" };
  }
  if (submission.status === "returned") return { label: "Sent back to correct", tone: "warning" };
  if (submission.status === "marked") return { label: "Marked", tone: "success" };
  return submission.late
    ? { label: "Handed in late", tone: "warning" }
    : { label: "Handed in", tone: "success" };
}

export function submissionError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRS1":
      return e["hint"] === "text"
        ? "Your answer is too long."
        : "Write an answer or add a file before handing in.";
    case "LBRS2":
      return "One of your files can't be used. Remove it and add it again.";
    case "LBRS3":
      return "You can't change this any more.";
    case "LBR03":
      return "This assignment isn't available to you.";
    case "PGRST202":
      return "Handing in isn't switched on yet.";
    default:
      return "That didn't save. Check your connection and try again.";
  }
}
