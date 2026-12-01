/**
 * The question paper import workspace (tracker P5-05). The database checks the
 * same rules (db/pending/P5-05-question-papers.sql). The uploaded originals are
 * never changed: they are the source of truth.
 */
import { fileTypeFor } from "./files";

export const PAPER_FILES_TEXT = "one PDF or Word file, or pictures of the pages (up to 40)";
export const PAPER_ACCEPT =
  ".pdf,.docx,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/webp";
export const MAX_PAGE_PICTURES = 40;

const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export interface PaperForm {
  title: string;
  /** "G09|MATH" */
  target: string;
  examYear: string;
  paperLabel: string;
  source: string;
}

export const EMPTY_PAPER: PaperForm = {
  title: "",
  target: "",
  examYear: "",
  paperLabel: "",
  source: "",
};

export type PaperField = "title" | "subject" | "exam_year" | "paper_label" | "source" | "files";
export type PaperErrors = Partial<Record<PaperField, string>>;

export const PAPER_FIELD_MESSAGES: Record<PaperField, string> = {
  title: "Give it a title of 3 to 150 characters.",
  subject: "Choose a grade and subject you teach.",
  exam_year: "Enter a year between 1990 and 2100, or leave it empty.",
  paper_label: "Keep the paper label under 60 characters.",
  source: "Keep the source under 150 characters.",
  files: `Add ${PAPER_FILES_TEXT}.`,
};

/** Whether this set of files can make a paper: one PDF/Word, or only pictures. */
export function paperFilesProblem(files: readonly { name: string; type: string }[]): string | null {
  if (files.length === 0 || files.length > MAX_PAGE_PICTURES) return PAPER_FIELD_MESSAGES.files;
  const types = files.map((f) => fileTypeFor(f.name, f.type));
  if (types.some((t) => !t || !(t.startsWith("image/") || t === "application/pdf" || t === WORD))) {
    return PAPER_FIELD_MESSAGES.files;
  }
  if (files.length > 1 && !types.every((t) => t!.startsWith("image/"))) {
    return "Several files must all be pictures of pages. Upload a PDF or Word paper on its own.";
  }
  return null;
}

/** Page pictures in the order a person expects: page 2 before page 10. */
export function sortPageFiles<T extends { name: string }>(files: readonly T[]): T[] {
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return [...files].sort((a, b) => collator.compare(a.name, b.name));
}

export function validatePaper(form: PaperForm): PaperErrors {
  const errors: PaperErrors = {};
  const title = form.title.trim();
  if (title.length < 3 || title.length > 150) errors.title = PAPER_FIELD_MESSAGES.title;
  if (!form.target.includes("|")) errors.subject = PAPER_FIELD_MESSAGES.subject;
  const year = form.examYear.trim();
  if (year && !(/^\d{4}$/.test(year) && Number(year) >= 1990 && Number(year) <= 2100)) {
    errors.exam_year = PAPER_FIELD_MESSAGES.exam_year;
  }
  if (form.paperLabel.trim().length > 60) errors.paper_label = PAPER_FIELD_MESSAGES.paper_label;
  if (form.source.trim().length > 150) errors.source = PAPER_FIELD_MESSAGES.source;
  return errors;
}

export type PaperProblem = { field: PaperField } | { message: string };

export function paperProblem(error: unknown): PaperProblem {
  const f = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const code = String(f["code"] ?? "");
  const hint = String(f["hint"] ?? "");
  switch (code) {
    case "LBRQ1":
      return { field: hint in PAPER_FIELD_MESSAGES ? (hint as PaperField) : "title" };
    case "LBRQ2":
      return { field: "files" };
    case "LBRR2":
      return { field: "subject" };
    case "LBR03":
      return { message: "That paper no longer exists, or isn't yours to change." };
    case "42501":
      return { message: "Only this school's staff can use question papers." };
    case "PGRST202":
    case "PGRST205":
      return {
        message:
          "Question papers aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.",
      };
    default:
      return { message: "That didn't work. Please try again." };
  }
}
