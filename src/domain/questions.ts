/**
 * Question bank rules (tracker P8-01). The database enforces the same checks
 * (db/pending/P8-01-question-bank.sql).
 */

export const QUESTION_TYPES = [
  { value: "multiple_choice", label: "Multiple choice" },
  { value: "multiple_select", label: "Choose all that apply" },
  { value: "true_false", label: "True or false" },
  { value: "short_answer", label: "Short answer" },
  { value: "numeric", label: "Number" },
  { value: "long_answer", label: "Long answer" },
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number]["value"];

export const DIFFICULTIES = [
  { value: "easy", label: "Easy" },
  { value: "medium", label: "Medium" },
  { value: "hard", label: "Hard" },
] as const;
export type Difficulty = (typeof DIFFICULTIES)[number]["value"];

export const questionTypeLabel = (v: string) =>
  QUESTION_TYPES.find((t) => t.value === v)?.label ?? v;
export const difficultyLabel = (v: string) => DIFFICULTIES.find((d) => d.value === v)?.label ?? v;

export interface QuestionOption {
  text: string;
  correct: boolean;
}

export type QuestionBody =
  | { options: QuestionOption[] }
  | { answer: boolean }
  | { accepted: string[] }
  | { value: number; tolerance: number }
  | { guide: string };

export interface QuestionForm {
  gradeCode: string;
  subjectCode: string;
  topic: string;
  difficulty: Difficulty;
  type: QuestionType;
  prompt: string;
  marks: string;
  options: QuestionOption[];
  answer: boolean;
  /** One accepted answer per line. */
  accepted: string;
  value: string;
  tolerance: string;
  guide: string;
}

export const EMPTY_QUESTION: QuestionForm = {
  gradeCode: "",
  subjectCode: "",
  topic: "",
  difficulty: "medium",
  type: "multiple_choice",
  prompt: "",
  marks: "1",
  options: [
    { text: "", correct: true },
    { text: "", correct: false },
  ],
  answer: true,
  accepted: "",
  value: "",
  tolerance: "0",
  guide: "",
};

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
const number = (text: string) => {
  const v = text.trim().replace(",", ".");
  return v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
};

/** The answer part as the database stores it. */
export function bodyFromForm(form: QuestionForm): QuestionBody {
  switch (form.type) {
    case "multiple_choice":
    case "multiple_select":
      return { options: form.options.map((o) => ({ text: o.text.trim(), correct: o.correct })) };
    case "true_false":
      return { answer: form.answer };
    case "short_answer":
      return { accepted: lines(form.accepted) };
    case "numeric":
      return { value: number(form.value) ?? 0, tolerance: number(form.tolerance) ?? 0 };
    default:
      return { guide: form.guide.trim() };
  }
}

/** A stored question back into the form. */
export function formFromQuestion(q: {
  gradeCode: string;
  subjectCode: string;
  topic: string;
  difficulty: Difficulty;
  type: QuestionType;
  prompt: string;
  marks: number;
  body: QuestionBody;
}): QuestionForm {
  const body = q.body as Partial<{
    options: QuestionOption[];
    answer: boolean;
    accepted: string[];
    value: number;
    tolerance: number;
    guide: string;
  }>;
  return {
    ...EMPTY_QUESTION,
    gradeCode: q.gradeCode,
    subjectCode: q.subjectCode,
    topic: q.topic,
    difficulty: q.difficulty,
    type: q.type,
    prompt: q.prompt,
    marks: String(q.marks),
    options: body.options?.map((o) => ({ ...o })) ?? EMPTY_QUESTION.options,
    answer: body.answer ?? true,
    accepted: body.accepted?.join("\n") ?? "",
    value: body.value === undefined ? "" : String(body.value),
    tolerance: body.tolerance === undefined ? "0" : String(body.tolerance),
    guide: body.guide ?? "",
  };
}

export type QuestionField = "target" | "prompt" | "marks" | "topic" | "body";
export type QuestionErrors = Partial<Record<QuestionField, string>>;

export function validateQuestion(form: QuestionForm): QuestionErrors {
  const errors: QuestionErrors = {};
  if (!form.gradeCode || !form.subjectCode) errors.target = "Choose a grade and subject.";
  const prompt = form.prompt.trim();
  if (prompt.length < 3 || prompt.length > 4000) errors.prompt = "Write the question.";
  const marks = form.marks.trim();
  if (!/^\d+$/.test(marks) || Number(marks) < 1 || Number(marks) > 100) {
    errors.marks = "Marks are a whole number from 1 to 100.";
  }
  if (form.topic.trim().length > 100) errors.topic = "Keep the topic under 100 characters.";
  if (form.type === "multiple_choice" || form.type === "multiple_select") {
    const correct = form.options.filter((o) => o.correct).length;
    if (form.options.length < 2 || form.options.some((o) => !o.text.trim())) {
      errors.body = "Give at least two options, each with text.";
    } else if (form.type === "multiple_choice" ? correct !== 1 : correct < 1) {
      errors.body =
        form.type === "multiple_choice"
          ? "Mark exactly one option as correct."
          : "Mark at least one option as correct.";
    }
  } else if (form.type === "short_answer") {
    const accepted = lines(form.accepted);
    if (accepted.length < 1 || accepted.length > 10 || accepted.some((a) => a.length > 200)) {
      errors.body = "List 1 to 10 accepted answers, one per line.";
    }
  } else if (form.type === "numeric") {
    const tolerance = number(form.tolerance);
    if (number(form.value) === null || tolerance === null || tolerance < 0) {
      errors.body = "Enter the correct number, and how far off still counts (0 or more).";
    }
  }
  return errors;
}

/** The correct answer in words, for staff. */
export function answerText(type: QuestionType, body: QuestionBody): string {
  const b = body as Partial<{
    options: QuestionOption[];
    answer: boolean;
    accepted: string[];
    value: number;
    tolerance: number;
    guide: string;
  }>;
  switch (type) {
    case "multiple_choice":
    case "multiple_select":
      return (b.options ?? [])
        .filter((o) => o.correct)
        .map((o) => o.text)
        .join("; ");
    case "true_false":
      return b.answer ? "True" : "False";
    case "short_answer":
      return (b.accepted ?? []).join(" or ");
    case "numeric":
      return b.tolerance ? `${b.value} (± ${b.tolerance})` : String(b.value);
    default:
      return b.guide || "Marked by the teacher";
  }
}

export function questionError(error: unknown): { field: QuestionField | null; message: string } {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRQ1": {
      const field = (["prompt", "marks", "topic", "body"] as const).find((f) => f === hint) ?? null;
      return {
        field,
        message:
          field === "body" ? "Check the answer details." : "Check the details and try again.",
      };
    }
    case "LBRQ2":
      return {
        field: "target",
        message: "You can only add questions for grades and subjects you teach.",
      };
    case "LBR03":
      return {
        field: null,
        message: "Only the author or a school admin can change this question.",
      };
    case "42501":
      return { field: null, message: "Only this school's staff can use the question bank." };
    case "PGRST202":
      return { field: null, message: "The question bank isn't switched on in the database yet." };
    default:
      return { field: null, message: "That didn't save. Please try again." };
  }
}
