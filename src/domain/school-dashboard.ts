/**
 * The school administrator dashboard (tracker P4-02). The numbers come from
 * school_dashboard_summary() (db/pending/P4-02-school-dashboard.sql), which
 * only that school's admins and platform admins can call. This file holds the
 * pure rules: reading the database's answer and what needs attention.
 */
import { countOf, type AttentionItem } from "./platform-dashboard";

export interface GradeRow {
  gradeCode: string;
  label: string;
  learners: number;
  classes: number;
}

export interface SchoolSummary {
  generatedAt: string;
  /** The current academic year's label, or null when none is set. */
  academicYear: string | null;
  learners: {
    enrolled: number;
    newLast30Days: number;
    notInClass: number;
    withoutParent: number;
    withoutSubjects: number;
    withLogin: number;
    leftLast30Days: number;
  };
  grades: GradeRow[];
  staff: { teachers: number; admins: number; suspended: number; adminsWithoutMfa: number };
  invitations: { open: number; expiringSoon: number };
  /** Classes of the current academic year. */
  classes: { active: number; withoutSubjects: number; full: number; learnersPlaced: number };
  parents: { records: number; withAccount: number };
  subjectsOffered: number;
  activity: { last7Days: number; lastChangeAt: string | null };
}

const is = (n: number) => (n === 1 ? "is" : "are");
const has = (n: number) => (n === 1 ? "has" : "have");

/** What the school admin should look at first, most urgent first. */
export function schoolAttentionItems(s: SchoolSummary): AttentionItem[] {
  const items: AttentionItem[] = [];
  const add = (id: string, tone: AttentionItem["tone"], text: string, to: string, action: string) =>
    items.push({ id, tone, text, to, action });

  if (s.staff.adminsWithoutMfa > 0) {
    const n = s.staff.adminsWithoutMfa;
    add(
      "admin-mfa",
      "danger",
      `${countOf(n, "administrator")} ${n === 1 ? "hasn't" : "haven't"} set up two-step sign-in, so their admin tools stay locked.`,
      "/school/staff",
      "Open Staff",
    );
  }
  if (s.academicYear === null) {
    add(
      "no-year",
      "warning",
      "No current academic year is set, so classes and reports can't follow the calendar.",
      "/school/settings",
      "Open Settings",
    );
  }
  if (s.learners.notInClass > 0) {
    const n = s.learners.notInClass;
    add(
      "not-in-class",
      "warning",
      `${countOf(n, "learner")} ${is(n)} not in a class yet.`,
      "/school/classes",
      "Open Classes",
    );
  }
  if (s.learners.withoutParent > 0) {
    const n = s.learners.withoutParent;
    add(
      "without-parent",
      "warning",
      `${countOf(n, "learner")} ${has(n)} no active parent or guardian linked.`,
      "/school/learners",
      "Open Learners",
    );
  }
  if (s.invitations.expiringSoon > 0) {
    const n = s.invitations.expiringSoon;
    add(
      "expiring-invitations",
      "warning",
      `${countOf(n, "staff invitation")} ${n === 1 ? "expires" : "expire"} within 3 days.`,
      "/school/staff",
      "Open Staff",
    );
  }
  if (s.classes.withoutSubjects > 0) {
    const n = s.classes.withoutSubjects;
    add(
      "class-subjects",
      "info",
      `${countOf(n, "class", "classes")} ${has(n)} no subjects set.`,
      "/school/classes",
      "Open Classes",
    );
  }
  if (s.learners.withoutSubjects > 0) {
    const n = s.learners.withoutSubjects;
    add(
      "learner-subjects",
      "info",
      `${countOf(n, "learner")} ${has(n)} no subjects chosen.`,
      "/school/learners",
      "Open Learners",
    );
  }
  return items;
}

// ---------------------------------------------------------------------------
// Turning the database's JSON into the shape above

type Json = Record<string, unknown>;

const num = (o: Json | undefined, key: string): number => Number(o?.[key] ?? 0) || 0;
const obj = (o: Json, key: string): Json => (o[key] as Json | undefined) ?? {};

export function parseSchoolSummary(raw: unknown): SchoolSummary {
  const o = (raw ?? {}) as Json;
  const learners = obj(o, "learners");
  const staff = obj(o, "staff");
  const invitations = obj(o, "invitations");
  const classes = obj(o, "classes");
  const parents = obj(o, "parents");
  const activity = obj(o, "activity");
  const grades = Array.isArray(o["grades"]) ? (o["grades"] as Json[]) : [];
  return {
    generatedAt: String(o["generated_at"] ?? new Date().toISOString()),
    academicYear: (o["academic_year"] as string | null | undefined) ?? null,
    learners: {
      enrolled: num(learners, "enrolled"),
      newLast30Days: num(learners, "new_last_30_days"),
      notInClass: num(learners, "not_in_class"),
      withoutParent: num(learners, "without_parent"),
      withoutSubjects: num(learners, "without_subjects"),
      withLogin: num(learners, "with_login"),
      leftLast30Days: num(learners, "left_last_30_days"),
    },
    grades: grades.map((g) => ({
      gradeCode: String(g["grade_code"] ?? ""),
      label: String(g["label"] ?? ""),
      learners: num(g, "learners"),
      classes: num(g, "classes"),
    })),
    staff: {
      teachers: num(staff, "teachers"),
      admins: num(staff, "admins"),
      suspended: num(staff, "suspended"),
      adminsWithoutMfa: num(staff, "admins_without_mfa"),
    },
    invitations: {
      open: num(invitations, "open"),
      expiringSoon: num(invitations, "expiring_soon"),
    },
    classes: {
      active: num(classes, "active"),
      withoutSubjects: num(classes, "without_subjects"),
      full: num(classes, "full"),
      learnersPlaced: num(classes, "learners_placed"),
    },
    parents: { records: num(parents, "records"), withAccount: num(parents, "with_account") },
    subjectsOffered: Number(o["subjects_offered"] ?? 0) || 0,
    activity: {
      last7Days: num(activity, "last_7_days"),
      lastChangeAt: (activity["last_change_at"] as string | null | undefined) ?? null,
    },
  };
}
