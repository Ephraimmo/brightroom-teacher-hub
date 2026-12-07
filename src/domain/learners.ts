/**
 * Learner registration rules (tracker P3-05). The database enforces the same
 * checks (db/pending/P3-05-learners.sql); these give instant feedback.
 */
import { isLanguageCode, type LanguageCode } from "./profile";

export const LEARNER_CATEGORIES = [
  { value: "school_learner", label: "School learner" },
  { value: "matric_rewrite", label: "Matric rewrite" },
  { value: "matric_upgrade", label: "Matric upgrade" },
  { value: "exam_prep", label: "Exam preparation" },
  { value: "independent", label: "Independent learner" },
] as const;
export type LearnerCategory = (typeof LEARNER_CATEGORIES)[number]["value"];

export const LEARNING_MODES = [
  { value: "in_person", label: "In the classroom" },
  { value: "online", label: "Online" },
  { value: "hybrid", label: "Hybrid (both)" },
] as const;
export type LearningMode = (typeof LEARNING_MODES)[number]["value"];

export const categoryLabel = (v: string) =>
  LEARNER_CATEGORIES.find((c) => c.value === v)?.label ?? v;
export const learningModeLabel = (v: string) =>
  LEARNING_MODES.find((m) => m.value === v)?.label ?? v;

export interface Subject {
  code: string;
  name: string;
  phases: string[];
}

export interface GradeOption {
  code: string;
  label: string;
  phase: string;
}

/** Matric rewrite, upgrade and exam preparation use the FET subjects. */
export function subjectsForGrade(
  subjects: readonly Subject[],
  grade: GradeOption | undefined,
): Subject[] {
  if (!grade) return [];
  const phase = grade.phase === "adult" ? "fet" : grade.phase;
  return subjects.filter((s) => s.phases.includes(phase));
}

export interface LearnerForm {
  firstName: string;
  lastName: string;
  preferredName: string;
  dateOfBirth: string;
  gradeCode: string;
  category: LearnerCategory;
  learningMode: LearningMode;
  homeLanguage: LanguageCode | "";
  guardianIds: string[];
  primaryGuardianId: string | null;
  subjectCodes: string[];
  /** Only asked when registering. */
  consent: boolean;
}

export const EMPTY_LEARNER: LearnerForm = {
  firstName: "",
  lastName: "",
  preferredName: "",
  dateOfBirth: "",
  gradeCode: "",
  category: "school_learner",
  learningMode: "in_person",
  homeLanguage: "",
  guardianIds: [],
  primaryGuardianId: null,
  subjectCodes: [],
  consent: false,
};

export type LearnerField =
  | "firstName"
  | "lastName"
  | "preferredName"
  | "dateOfBirth"
  | "gradeCode"
  | "homeLanguage"
  | "guardians"
  | "subjects"
  | "consent";
export type LearnerErrors = Partial<Record<LearnerField, string>>;

export const LEARNER_MESSAGES: Record<LearnerField, string> = {
  firstName: "Enter the learner's first name.",
  lastName: "Enter the learner's surname.",
  preferredName: "Keep the preferred name under 80 characters.",
  dateOfBirth: "Enter a date of birth from 1940 onwards. Learners must be at least 3 years old.",
  gradeCode: "Choose a grade your school offers. Add grades in Settings.",
  homeLanguage: "Choose a language from the list.",
  guardians: "Link at least one parent or guardian for learners under 18.",
  subjects: "Choose subjects that fit the learner's grade.",
  consent: "Confirm the parent or guardian has agreed, or the learner if they're 18 or older.",
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Whole years between `dob` and `today` (both YYYY-MM-DD). */
export function ageOn(dob: string, today: string): number {
  const [y1, m1, d1] = dob.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = today.split("-").map(Number) as [number, number, number];
  return y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0);
}

export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function validateLearner(
  form: LearnerForm,
  {
    today = todayIso(),
    registering = true,
    offeredGrades,
  }: { today?: string; registering?: boolean; offeredGrades?: readonly string[] } = {},
): LearnerErrors {
  const errors: LearnerErrors = {};
  const first = form.firstName.trim();
  const last = form.lastName.trim();
  if (!first || first.length > 80) errors.firstName = LEARNER_MESSAGES.firstName;
  if (!last || last.length > 80) errors.lastName = LEARNER_MESSAGES.lastName;
  if (form.preferredName.trim().length > 80) errors.preferredName = LEARNER_MESSAGES.preferredName;
  const dobOk =
    DATE.test(form.dateOfBirth) &&
    !Number.isNaN(Date.parse(form.dateOfBirth)) &&
    form.dateOfBirth >= "1940-01-01" &&
    ageOn(form.dateOfBirth, today) >= 3;
  if (!dobOk) errors.dateOfBirth = LEARNER_MESSAGES.dateOfBirth;
  if (!form.gradeCode || (offeredGrades && !offeredGrades.includes(form.gradeCode))) {
    errors.gradeCode = LEARNER_MESSAGES.gradeCode;
  }
  if (form.homeLanguage && !isLanguageCode(form.homeLanguage)) {
    errors.homeLanguage = LEARNER_MESSAGES.homeLanguage;
  }
  if (dobOk && form.guardianIds.length === 0 && ageOn(form.dateOfBirth, today) < 18) {
    errors.guardians = LEARNER_MESSAGES.guardians;
  }
  if (form.primaryGuardianId && !form.guardianIds.includes(form.primaryGuardianId)) {
    errors.guardians = "The main contact must be one of the linked parents or guardians.";
  }
  if (registering && !form.consent) errors.consent = LEARNER_MESSAGES.consent;
  return errors;
}

const HINTS: Record<string, LearnerField> = {
  first_name: "firstName",
  last_name: "lastName",
  preferred_name: "preferredName",
  date_of_birth: "dateOfBirth",
  grade: "gradeCode",
  home_language: "homeLanguage",
  guardians: "guardians",
  subjects: "subjects",
  consent: "consent",
};

const SETUP_MISSING =
  "This isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

/** Where a database refusal belongs, and what to say. */
export function learnerError(error: unknown): { field: LearnerField | null; message: string } {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const code = String(e["code"] ?? "");
  const hint = String(e["hint"] ?? "");
  switch (code) {
    case "LBR70":
    case "LBR72":
    case "LBR73":
    case "LBR74":
    case "LBR75": {
      const field = HINTS[hint] ?? null;
      if (code === "LBR74") {
        return {
          field: "guardians",
          message:
            "Link at least one of your school's active parents or guardians (needed for learners under 18).",
        };
      }
      return {
        field,
        message: field ? LEARNER_MESSAGES[field] : "Check the details and try again.",
      };
    }
    case "LBR71":
      return {
        field: "firstName",
        message: `A learner with this name and date of birth is already registered at your school${hint ? ` (${hint})` : ""}.`,
      };
    case "LBR03":
      return { field: null, message: "That learner couldn't be found at your school." };
    case "LBR02":
      return {
        field: null,
        message: "Say why you're making this change. It's saved in the learner's history.",
      };
    case "42501":
      return { field: null, message: "Only this school's administrators can manage learners." };
    case "PGRST202":
    case "PGRST205":
    case "42P01":
      return { field: null, message: SETUP_MISSING };
    default:
      return { field: null, message: "That didn't save. Please try again." };
  }
}

/** Case-insensitive search over name, preferred name and learner number. */
export function learnerMatches(
  l: { firstName: string; lastName: string; preferredName: string | null; learnerNumber: string },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const name = `${l.firstName} ${l.lastName} ${l.preferredName ?? ""}`.toLowerCase();
  if (name.includes(q)) return true;
  const compact = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");
  return compact(q).length >= 3 && compact(l.learnerNumber).includes(compact(q));
}

const HISTORY_LABELS: Record<string, string> = {
  "learner.register": "Registered",
  "learner.update": "Details changed",
  "learner.withdraw": "Withdrawn",
  "learner.reinstate": "Reinstated",
};
const FIELD_LABELS: Record<string, string> = {
  first_name: "first name",
  last_name: "surname",
  preferred_name: "preferred name",
  date_of_birth: "date of birth",
  grade: "grade",
  category: "category",
  learning_mode: "learning mode",
  home_language: "home language",
  guardians: "parents and guardians",
  subjects: "subjects",
};

export function historyLabel(action: string): string {
  return HISTORY_LABELS[action] ?? action;
}

export function historyDetail(after: Record<string, unknown> | null): string {
  const fields = after?.["fields"];
  if (!Array.isArray(fields) || fields.length === 0) return "";
  return `Changed: ${fields.map((f) => FIELD_LABELS[String(f)] ?? String(f)).join(", ")}`;
}
