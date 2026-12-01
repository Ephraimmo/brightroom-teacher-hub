/**
 * Marking and feedback (tracker P7-03). The database enforces the same rules
 * (db/pending/P7-03-marking.sql).
 */

export interface RubricRow {
  criterion: string;
  marks: number;
}

export const rubricTotal = (rubric: readonly RubricRow[]) =>
  rubric.reduce((sum, r) => sum + r.marks, 0);

/** Why this rubric can't be saved, or null. */
export function rubricProblem(
  rubric: readonly RubricRow[],
  maxMarks: number | null,
): string | null {
  if (rubric.length > 20) return "A rubric has at most 20 rows.";
  for (const row of rubric) {
    const name = row.criterion.trim();
    if (!name || name.length > 150) return "Every row needs a description.";
    if (!Number.isInteger(row.marks) || row.marks < 1 || row.marks > 1000) {
      return "Every row needs marks from 1 to 1000.";
    }
  }
  if (rubric.length > 0 && maxMarks !== null && rubricTotal(rubric) !== maxMarks) {
    return `The rows add up to ${rubricTotal(rubric)}; they must add up to ${maxMarks}.`;
  }
  return null;
}

/** A typed score as a whole number in range, or null when it isn't one. */
export function parseScore(value: string, max: number): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return n <= max ? n : null;
}

/** "14 / 20 (70%)", or "Comment only". */
export function scoreText(score: number | null, maxMarks: number | null): string {
  if (score === null) return "Comment only";
  if (!maxMarks) return `${score} marks`;
  return `${score} / ${maxMarks} (${Math.round((score / maxMarks) * 100)}%)`;
}

export function markingError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRM1":
      if (hint === "score") return "Enter a whole number between 0 and the total marks.";
      if (hint === "rubric_total") return "The rubric rows must add up to the assignment's marks.";
      if (hint === "rubric_used") return "Marking has started, so the rubric can't change.";
      if (hint === "comment") return "Write a comment saying what to correct.";
      return "Check the rubric scores.";
    case "LBRM2":
      return "There's nothing handed in to mark or release.";
    case "LBR03":
      return "You can't mark this work.";
    case "PGRST202":
      return "Marking isn't switched on in the database yet.";
    default:
      return "That didn't save. Please try again.";
  }
}
