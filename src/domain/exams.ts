/**
 * The learner's exam paper and answers (tracker P8-04). Shapes match
 * db/pending/P8-04-exam-attempts.sql.
 */
import type { QuestionType } from "./questions";

export interface PaperOption {
  /** The option's original position; answers refer to this. */
  index: number;
  text: string;
}

export interface PaperQuestion {
  id: string;
  type: QuestionType;
  prompt: string;
  marks: number;
  options: PaperOption[] | null;
}

export type ExamAnswer = { selected: number[] } | { value: boolean | null } | { text: string };

export interface ExamAttempt {
  id: string;
  sittingId: string;
  startedAt: string;
  deadlineAt: string;
  submittedAt: string | null;
  /** P8-05: the server's last save. */
  lastSavedAt: string | null;
  /** The server's clock when the paper was read, to correct a wrong device clock. */
  serverNow: string;
  title: string;
  instructions: string;
  totalMarks: number;
  allowBack: boolean;
}

export interface ExamPaper {
  attempt: ExamAttempt;
  questions: PaperQuestion[];
  answers: Record<string, ExamAnswer>;
  /** P8-05: the sequence number of each saved answer. */
  seqs: Record<string, number>;
}

export function isAnswered(answer: ExamAnswer | undefined): boolean {
  if (!answer) return false;
  if ("selected" in answer) return answer.selected.length > 0;
  if ("value" in answer) return answer.value !== null;
  return answer.text.trim().length > 0;
}

export const emptyAnswer = (type: QuestionType): ExamAnswer =>
  type === "multiple_choice" || type === "multiple_select"
    ? { selected: [] }
    : type === "true_false"
      ? { value: null }
      : { text: "" };

/** Milliseconds the device clock is behind the server (add to Date.now()). */
export const clockSkew = (serverNow: string, readAt: number) => Date.parse(serverNow) - readAt;

export function remainingMs(deadlineAt: string, skewMs: number, now: number = Date.now()): number {
  return Math.max(0, Date.parse(deadlineAt) - (now + skewMs));
}

export function countdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

export function examError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRE1":
      return hint === "upcoming"
        ? "It isn't open yet."
        : hint === "late_closed"
          ? "It's too late to start this one."
          : hint === "closed"
            ? "It has closed."
            : "You can't start this one.";
    case "LBRE2":
      return "Time is up or it's handed in, so answers can't change any more.";
    case "LBRE3":
      return "An answer couldn't be saved. Check it and try again.";
    case "LBR03":
      return "That test isn't available.";
    case "PGRST202":
      return "Online tests aren't switched on in the database yet.";
    default:
      return "Something went wrong. Your answers are kept on this device; try again.";
  }
}
