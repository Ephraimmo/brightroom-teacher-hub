/**
 * Automatic marking rules (tracker P8-06). Deterministic: the same answer
 * always gets the same mark. The database applies the same rules in
 * auto_mark_answer() (db/pending/P8-06-auto-marking.sql).
 */
import type { ExamAnswer } from "./exams";
import type { QuestionBody, QuestionType } from "./questions";

export interface AutoMark {
  /** Null when a teacher must mark it (long answers). */
  marks: number | null;
  /** A teacher should look at it (unmatched short answer, non-number, long answer). */
  review: boolean;
}

export const normaliseAnswerText = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** Parses "3,5", " -2 ", "+.5"; null when it isn't a plain number. */
export function parseNumber(text: string): number | null {
  const t = text.replace(/\s/g, "").replace(",", ".");
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

export function autoMark(
  type: QuestionType,
  body: QuestionBody,
  max: number,
  answer: ExamAnswer | undefined,
): AutoMark {
  const b = body as Partial<{
    options: { correct: boolean }[];
    answer: boolean;
    accepted: string[];
    value: number;
    tolerance: number;
  }>;
  if (type === "long_answer") {
    const text = answer && "text" in answer ? answer.text.trim() : "";
    return { marks: null, review: text.length > 0 };
  }
  if (type === "multiple_choice" || type === "multiple_select") {
    const picked = [...new Set(answer && "selected" in answer ? answer.selected : [])];
    if (picked.length === 0) return { marks: 0, review: false };
    const options = b.options ?? [];
    const correct = options.filter((o) => o.correct).length;
    const right = picked.filter((i) => options[i]?.correct === true).length;
    const wrong = picked.length - right;
    if (type === "multiple_choice") {
      return { marks: right === 1 && wrong === 0 ? max : 0, review: false };
    }
    const raw = (Math.max(0, right - wrong) * max) / Math.max(correct, 1);
    return { marks: Math.floor(raw * 2) / 2, review: false };
  }
  if (type === "true_false") {
    const v = answer && "value" in answer ? answer.value : null;
    if (v === null) return { marks: 0, review: false };
    return { marks: v === b.answer ? max : 0, review: false };
  }
  const text = answer && "text" in answer ? answer.text.trim() : "";
  if (!text) return { marks: 0, review: false };
  if (type === "short_answer") {
    const hit = (b.accepted ?? []).some(
      (a) => normaliseAnswerText(a) === normaliseAnswerText(text),
    );
    return hit ? { marks: max, review: false } : { marks: 0, review: true };
  }
  const n = parseNumber(text);
  if (n === null) return { marks: 0, review: true };
  return {
    marks: Math.abs(n - (b.value ?? 0)) <= (b.tolerance ?? 0) ? max : 0,
    review: false,
  };
}

/** The mark that counts: the teacher's when given, else the automatic one. */
export const finalMark = (m: { manualMarks: number | null; autoMarks: number | null }) =>
  m.manualMarks ?? m.autoMarks;
