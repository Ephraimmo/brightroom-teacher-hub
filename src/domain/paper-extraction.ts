/**
 * OCR and question extraction for question papers (tracker P5-06). The Cloud
 * Function (functions/src/rpc/paper-extraction.ts) checks the same rules. The
 * extracted text is a draft for a teacher to check: the original paper stays
 * the source of truth.
 */

export type ExtractionStatus = "queued" | "reading" | "ready" | "failed";
export type ReviewState = "unchecked" | "checked" | "rejected";
export type ExtractFlag =
  | "low_confidence"
  | "numbering_gap"
  | "no_marks"
  | "marks_total"
  | "figure"
  | "table"
  | "handwriting"
  | "empty";

/** Why a candidate is flagged, in the words shown next to it. */
export const FLAG_TEXT: Record<ExtractFlag, string> = {
  low_confidence: "Hard to read: check the wording against the original.",
  numbering_gap: "The numbering doesn't follow on: a question may be missing or misread.",
  no_marks: "No marks found for this part.",
  marks_total: "The parts' marks don't add up to the question total.",
  figure: "Has a diagram or picture that isn't copied: use the original.",
  table: "Has a table: check its rows and columns.",
  handwriting: "Contains handwriting.",
  empty: "No text was found here.",
};

export const flagText = (flag: string): string =>
  FLAG_TEXT[flag as ExtractFlag] ?? "Check this against the original.";

/** Why a run failed, for the teacher. */
export function failureText(code: string | null): string {
  switch (code) {
    case "not_configured":
      return "The paper reader isn't set up yet: the Mathpix keys still need to be added to the Cloud Functions secrets.";
    case "quota":
      return "The paper reader has reached its monthly limit. Try again next month, or ask for the limit to be raised.";
    case "unreachable":
      return "The paper reader couldn't be reached. Try again in a few minutes.";
    case "unreadable":
      return "The paper reader couldn't open this file. Page pictures or a PDF usually work better.";
    case "timeout":
      return "Reading the paper took too long and was stopped. Try again.";
    case "files":
      return "The original files can't be read.";
    default:
      return "The paper couldn't be read. Try again.";
  }
}

export function statusText(status: ExtractionStatus): string {
  switch (status) {
    case "queued":
      return "Waiting to be read";
    case "reading":
      return "Reading the paper…";
    case "ready":
      return "Ready to check";
    default:
      return "Couldn't be read";
  }
}

export interface ExtractionItemForm {
  number: string;
  text: string;
  /** Empty for none. */
  marks: string;
}

export type ItemField = "number" | "text" | "marks";
export type ItemErrors = Partial<Record<ItemField, string>>;

export const ITEM_FIELD_MESSAGES: Record<ItemField, string> = {
  number: "Keep the number under 30 characters, for example 2.1(b).",
  text: "Enter the question's text, up to 5000 characters.",
  marks: "Marks must be a whole number from 0 to 200, or empty.",
};

export function validateItem(form: ExtractionItemForm): ItemErrors {
  const errors: ItemErrors = {};
  if (form.number.trim().length > 30) errors.number = ITEM_FIELD_MESSAGES.number;
  const text = form.text.trim();
  if (text.length < 1 || text.length > 5000) errors.text = ITEM_FIELD_MESSAGES.text;
  const marks = form.marks.trim();
  if (marks && !(/^\d{1,3}$/.test(marks) && Number(marks) <= 200)) {
    errors.marks = ITEM_FIELD_MESSAGES.marks;
  }
  return errors;
}

export const marksArg = (marks: string): number | null =>
  marks.trim() ? Number(marks.trim()) : null;

/** How far the check has got. */
export function reviewProgress(items: readonly { review: ReviewState; flags: string[] }[]) {
  const checked = items.filter((i) => i.review === "checked").length;
  const rejected = items.filter((i) => i.review === "rejected").length;
  const flagged = items.filter((i) => i.flags.length > 0 && i.review === "unchecked").length;
  return {
    total: items.length,
    checked,
    rejected,
    unchecked: items.length - checked - rejected,
    flagged,
  };
}

/** Marks a question bank question needs: 1 to 100. */
export const bankMarks = (marks: number | null): number => Math.min(Math.max(marks ?? 1, 1), 100);

export function extractionProblem(error: unknown): string {
  const f = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const code = String(f["code"] ?? "");
  const hint = String(f["hint"] ?? "");
  switch (code) {
    case "LBRQ1":
      return ITEM_FIELD_MESSAGES[hint as ItemField] ?? "Check the details and try again.";
    case "LBRX1":
      return "The original files can't be read, so this paper can't be extracted.";
    case "LBRX2":
      return "This paper has already been read 5 times, which is the limit.";
    case "LBRX3":
      return "Wait until the paper has been read.";
    case "LBRX4":
      return "This paper has too many questions to add more.";
    case "LBR03":
      return "That paper or question no longer exists.";
    case "42501":
      return "Only the paper's teachers and school admins can do this.";
    case "PGRST202":
      return "Question extraction isn't switched on yet: the Cloud Functions need to be deployed.";
    default:
      return "That didn't work. Please try again.";
  }
}
