/**
 * Homework states (tracker P7-04), the same as homework_state() in
 * db/pending/P7-04-homework-progress.sql.
 */
import type { StatusTone } from "@/components/design/status-pill";

import type { SubmissionStatus } from "./submissions";

export const HOMEWORK_STATES = [
  "not_started",
  "in_progress",
  "overdue",
  "submitted",
  "late",
  "returned",
  "marked",
] as const;
export type HomeworkState = (typeof HOMEWORK_STATES)[number];

export const HOMEWORK_LABELS: Record<HomeworkState, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  overdue: "Overdue",
  submitted: "Handed in",
  late: "Handed in late",
  returned: "Sent back",
  marked: "Marked",
};

export const HOMEWORK_TONES: Record<HomeworkState, StatusTone> = {
  not_started: "neutral",
  in_progress: "info",
  overdue: "danger",
  submitted: "success",
  late: "warning",
  returned: "warning",
  marked: "success",
};

export function homeworkState(
  submission: { status: SubmissionStatus; late: boolean } | null,
  dueAt: string,
  now: Date = new Date(),
): HomeworkState {
  if (submission?.status === "marked") return "marked";
  if (submission?.status === "returned") return "returned";
  if (submission?.status === "submitted") return submission.late ? "late" : "submitted";
  if (now.getTime() > Date.parse(dueAt)) return "overdue";
  return submission ? "in_progress" : "not_started";
}

/** How many are in each state, in the order above, leaving out empty ones. */
export function countStates(
  states: readonly HomeworkState[],
): { state: HomeworkState; count: number }[] {
  return HOMEWORK_STATES.map((state) => ({
    state,
    count: states.filter((s) => s === state).length,
  })).filter((x) => x.count > 0);
}
