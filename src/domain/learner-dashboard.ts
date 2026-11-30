/**
 * The learner dashboard (tracker P4-04). The data comes from
 * my_learning_overview() (db/pending/P4-04-learner-dashboard.sql), which only
 * ever returns the signed-in learner's own record. This file holds the pure
 * rules: reading the database's answer and working out where the term is.
 */

export interface TermDates {
  number: number;
  startsOn: string;
  endsOn: string;
}

export interface LearnerSubjectRow {
  code: string;
  name: string;
  /** Teachers currently assigned to this subject for the learner's class. */
  teachers: string[];
}

export interface LearnerSchool {
  institutionId: string;
  name: string;
  className: string | null;
  academicYear: string | null;
  term: TermDates | null;
  nextTerm: TermDates | null;
  subjects: LearnerSubjectRow[];
}

export interface LearningOverview {
  learner: {
    firstName: string;
    preferredName: string | null;
    learnerNumber: string;
    gradeLabel: string;
  };
  schools: LearnerSchool[];
}

/** The name to greet the learner by. */
export const greetingName = (o: LearningOverview) =>
  o.learner.preferredName?.trim() || o.learner.firstName;

const DAY = 86_400_000;

/** Midnight UTC of a YYYY-MM-DD date, or of `today`'s South African date. */
function dayNumber(date: string | Date): number {
  const iso =
    typeof date === "string"
      ? date.slice(0, 10)
      : new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(date);
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
}

export interface TermProgress {
  /** Calendar days left after today, counting the last day of term. */
  daysLeft: number;
  /** How far through the term today is, 0 to 100. */
  percent: number;
}

/** Where today falls in a term (South African dates, so it's timezone-safe). */
export function termProgress(term: TermDates, today: Date = new Date()): TermProgress {
  const start = dayNumber(term.startsOn);
  const end = dayNumber(term.endsOn);
  const now = dayNumber(today);
  const length = Math.max(end - start + 1, 1);
  const done = Math.min(Math.max(now - start + 1, 0), length);
  return {
    daysLeft: Math.max(end - now, 0),
    percent: Math.round((done / length) * 100),
  };
}

/** "Taught by Amina Dlamini", "Taught by A and B", or a plain note when nobody is assigned. */
export function teachersLine(teachers: readonly string[]): string {
  if (teachers.length === 0) return "Teacher not assigned yet";
  if (teachers.length === 1) return `Taught by ${teachers[0]}`;
  return `Taught by ${teachers.slice(0, -1).join(", ")} and ${teachers[teachers.length - 1]}`;
}

// ---------------------------------------------------------------------------
// Turning the database's JSON into the shape above

type Json = Record<string, unknown>;

function term(raw: unknown): TermDates | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Json;
  return {
    number: Number(t["number"]) || 0,
    startsOn: String(t["starts_on"] ?? ""),
    endsOn: String(t["ends_on"] ?? ""),
  };
}

/** Null when the person has no learner record (or their account isn't active). */
export function parseLearningOverview(raw: unknown): LearningOverview | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Json;
  const learner = (o["learner"] as Json | undefined) ?? {};
  const schools = Array.isArray(o["schools"]) ? (o["schools"] as Json[]) : [];
  return {
    learner: {
      firstName: String(learner["first_name"] ?? ""),
      preferredName: (learner["preferred_name"] as string | null | undefined) ?? null,
      learnerNumber: String(learner["learner_number"] ?? ""),
      gradeLabel: String(learner["grade_label"] ?? ""),
    },
    schools: schools.map((s) => ({
      institutionId: String(s["institution_id"] ?? ""),
      name: String(s["name"] ?? ""),
      className: (s["class_name"] as string | null | undefined) ?? null,
      academicYear: (s["academic_year"] as string | null | undefined) ?? null,
      term: term(s["term"]),
      nextTerm: term(s["next_term"]),
      subjects: (Array.isArray(s["subjects"]) ? (s["subjects"] as Json[]) : []).map((x) => ({
        code: String(x["code"] ?? ""),
        name: String(x["name"] ?? ""),
        teachers: Array.isArray(x["teachers"]) ? (x["teachers"] as unknown[]).map(String) : [],
      })),
    })),
  };
}
