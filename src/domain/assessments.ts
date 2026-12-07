/**
 * Test and exam rules (tracker P8-02). The database enforces the same checks
 * (db/pending/P8-02-assessments.sql).
 */

export const ASSESSMENT_KINDS = [
  { value: "quiz", label: "Quiz" },
  { value: "test", label: "Test" },
  { value: "exam", label: "Exam" },
] as const;
export type AssessmentKind = (typeof ASSESSMENT_KINDS)[number]["value"];
export type AssessmentStatus = "draft" | "published" | "archived";

export const assessmentKindLabel = (v: string) =>
  ASSESSMENT_KINDS.find((k) => k.value === v)?.label ?? v;

export interface AssessmentRules {
  shuffle_questions?: boolean;
  shuffle_options?: boolean;
  /** Learners may go back to earlier questions. */
  allow_back?: boolean;
  /** When marks reach learners: after the teacher releases them, or as soon as they hand in. */
  release?: "manual" | "on_submit";
}

export const DEFAULT_RULES: Required<AssessmentRules> = {
  shuffle_questions: false,
  shuffle_options: false,
  allow_back: true,
  release: "manual",
};

export const withDefaults = (rules: AssessmentRules): Required<AssessmentRules> => ({
  ...DEFAULT_RULES,
  ...rules,
});

export interface AssessmentForm {
  gradeCode: string;
  subjectCode: string;
  kind: AssessmentKind;
  title: string;
  instructions: string;
  duration: string;
  rules: Required<AssessmentRules>;
}

export const EMPTY_ASSESSMENT: AssessmentForm = {
  gradeCode: "",
  subjectCode: "",
  kind: "test",
  title: "",
  instructions: "",
  duration: "45",
  rules: DEFAULT_RULES,
};

export type AssessmentField =
  "target" | "title" | "instructions" | "duration" | "rules" | "questions";
export type AssessmentErrors = Partial<Record<AssessmentField, string>>;

export function validateAssessment(form: AssessmentForm): AssessmentErrors {
  const errors: AssessmentErrors = {};
  if (!form.gradeCode || !form.subjectCode) errors.target = "Choose a grade and subject.";
  const title = form.title.trim();
  if (title.length < 3 || title.length > 150)
    errors.title = "Give it a title (3 to 150 characters).";
  if (form.instructions.length > 5000)
    errors.instructions = "Keep the instructions under 5000 characters.";
  const d = form.duration.trim();
  if (!/^\d+$/.test(d) || Number(d) < 5 || Number(d) > 600) {
    errors.duration = "Duration is 5 to 600 minutes.";
  }
  return errors;
}

/** What still stops publishing, in words; empty when it's ready. */
export function publishProblems(a: { instructions: string; questionCount: number }): string[] {
  const problems: string[] = [];
  if (a.questionCount === 0) problems.push("Add at least one question.");
  if (!a.instructions.trim()) problems.push("Write instructions for learners.");
  return problems;
}

export const formatDuration = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
};

export function assessmentError(error: unknown): {
  field: AssessmentField | null;
  message: string;
} {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRT1": {
      const field =
        (["target", "title", "instructions", "duration", "rules", "questions"] as const).find(
          (f) => f === hint,
        ) ?? null;
      return {
        field,
        message:
          field === "target"
            ? "Remove the questions before changing the grade or subject."
            : field === "questions"
              ? "Each question can be used once, up to 200 questions."
              : "Check the details and try again.",
      };
    }
    case "LBRT2":
      return {
        field: "target",
        message: "You can only set assessments for grades and subjects you teach.",
      };
    case "LBRT3":
      return {
        field: null,
        message:
          hint === "no_questions"
            ? "Add at least one question before publishing."
            : hint === "no_instructions"
              ? "Write instructions for learners before publishing."
              : "A question is incomplete. Check it in the question bank and add it again.",
      };
    case "LBRT4":
      return { field: null, message: "It's published. Reopen it as a draft to change it." };
    case "LBRT5":
      return {
        field: "questions",
        message: "A question can't be used: it's archived, or for another grade or subject.",
      };
    case "LBR03":
      return { field: null, message: "Only the author or a school admin can change this." };
    case "42501":
      return { field: null, message: "Only this school's staff can open assessments." };
    case "PGRST202":
      return { field: null, message: "Tests and exams aren't switched on in the database yet." };
    default:
      return { field: null, message: "That didn't save. Please try again." };
  }
}
