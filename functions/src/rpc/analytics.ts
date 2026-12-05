/**
 * Academic analytics (tracker P10-05). Reads the records themselves (live
 * lesson presence, homework submissions and marks, test attempts and marks)
 * and counts them, so every figure matches what the teacher sees elsewhere.
 * The definitions are in src/domain/analytics.ts; keep the two in step.
 *
 * Who sees what:
 *   - School admins (and platform admins) see every class at their school, all subjects.
 *   - Teachers see the classes they teach now, and only the subjects they teach there.
 * Results are returned as counts (numerator and denominator) so the page can
 * show how each percentage was worked out.
 */
import {
  col,
  docId,
  getRow,
  isAccountActive,
  isPlatformAdmin,
  millis,
  rows,
  trimmed,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { schoolToday } from "./school-settings.js";
import { activeMemberships, isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const MINUTE = 60_000;
const DAY = 86_400_000;
const MAX_DAYS = 366;
const DEFAULT_DAYS = 90;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// --- Period -------------------------------------------------------------------------------------

/** p_from / p_to as South African dates; default the last 90 days. */
export function period(ctx: RpcContext): {
  from: string;
  to: string;
  fromMs: number;
  toMs: number;
} {
  const toText = trimmed(ctx.args["p_to"]) || schoolToday();
  const toDay = Date.parse(`${toText}T00:00:00+02:00`);
  const fromText =
    trimmed(ctx.args["p_from"]) ||
    new Date(toDay - DEFAULT_DAYS * DAY + 2 * 60 * MINUTE).toISOString().slice(0, 10);
  const fromMs = Date.parse(`${fromText}T00:00:00+02:00`);
  if (
    !DAY_PATTERN.test(toText) ||
    !DAY_PATTERN.test(fromText) ||
    !Number.isFinite(fromMs) ||
    !Number.isFinite(toDay) ||
    fromMs > toDay ||
    (toDay - fromMs) / DAY + 1 > MAX_DAYS
  ) {
    return fail("LBRY1", "Invalid period", "period");
  }
  return { from: fromText, to: toText, fromMs, toMs: Math.min(toDay + DAY - 1, Date.now()) };
}

// --- Scope --------------------------------------------------------------------------------------

/** Subjects I teach in this class today; null = all subjects (admin). */
export type Subjects = Set<string> | null;

export async function myMembershipIds(ctx: RpcContext): Promise<Set<string>> {
  if (!ctx.uid) return new Set();
  return new Set((await activeMemberships(ctx.uid)).map((m) => String(m.id)));
}

export async function taughtSubjects(classId: string, mine: Set<string>): Promise<Set<string>> {
  const today = schoolToday();
  const out = new Set<string>();
  for (const ta of await rows(col("teaching_assignments").where("class_id", "==", classId))) {
    if (!mine.has(String(ta["membership_id"]))) continue;
    if (String(ta["starts_on"]) > today) continue;
    if (ta["ends_on"] != null && String(ta["ends_on"]) < today) continue;
    out.add(String(ta["subject_code"]));
  }
  return out;
}

/** The subjects of this class the caller may see, or "none". */
async function classScope(ctx: RpcContext, cls: Row): Promise<Subjects | "none"> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return "none";
  if ((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(cls["institution_id"]))))
    return null;
  const subjects = await taughtSubjects(String(cls.id), await myMembershipIds(ctx));
  return subjects.size > 0 ? subjects : "none";
}

const inScope = (subjects: Subjects, code: unknown) =>
  subjects === null || subjects.has(String(code));

// --- Counting -----------------------------------------------------------------------------------

export interface LearnerCounts {
  learner_id: string;
  name: string;
  live_expected: number;
  live_attended: number;
  live_on_time: number;
  live_minutes: number;
  homework_expected: number;
  homework_handed_in: number;
  homework_on_time: number;
  homework_marks: number[];
  tests_expected: number;
  tests_written: number;
  /** Percentages of fully marked tests, in the order the tests closed. */
  test_results: number[];
}

const learnerName = (l: Row) =>
  `${(l["preferred_name"] as string | null) || l["first_name"]} ${l["last_name"]}`;

const round1 = (v: number) => Math.round(v * 10) / 10;
const mean = (v: number[]) => (v.length ? round1(v.reduce((t, x) => t + x, 0) / v.length) : null);
function trend(v: number[]): number | null {
  if (v.length < 2) return null;
  const half = Math.floor(v.length / 2);
  const early = mean(v.slice(0, half));
  const late = mean(v.slice(v.length - half));
  return early === null || late === null ? null : round1(late - early);
}

/** Same rule as live_lesson_attendance (P6-09) and liveAttendance() in the domain. */
function liveStatus(mine: Row[], start: number, end: number) {
  const spans = mine
    .map((p) => [
      Math.max(millis(p["joined_at"]) ?? 0, start),
      Math.min(millis(p["left_at"]) ?? Date.now(), end),
    ])
    .filter(([a, b]) => b! > a!)
    .sort((x, y) => x[0]! - y[0]! || x[1]! - y[1]!);
  const merged: number[][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0]! <= last[1]!) last[1] = Math.max(last[1]!, s[1]!);
    else merged.push([...s]);
  }
  const ms = merged.reduce((t, s) => t + (s[1]! - s[0]!), 0);
  const first = mine.length
    ? Math.min(...mine.map((p) => millis(p["joined_at"]) ?? Infinity))
    : Infinity;
  const status =
    merged.length === 0
      ? "absent"
      : ms / Math.max(end - start, 1) < 0.5
        ? "partial"
        : first > start + 5 * MINUTE
          ? "late"
          : "present";
  return { status, minutes: Math.round(ms / MINUTE) };
}

/** Counts for a class's current learners (or just one of them). */
export async function countClass(
  cls: Row,
  subjects: Subjects,
  fromMs: number,
  toMs: number,
  onlyLearner?: string,
): Promise<LearnerCounts[]> {
  const classId = String(cls.id);
  const members = await rows(
    col("class_memberships").where("class_id", "==", classId).where("ended_on", "==", null),
  );
  const byId = new Map<string, LearnerCounts>();
  const userOf = new Map<string, string>();
  for (const m of members) {
    if (onlyLearner && m["learner_id"] !== onlyLearner) continue;
    const l = await getRow("learners", String(m["learner_id"]));
    if (!l) continue;
    byId.set(String(l.id), {
      learner_id: String(l.id),
      name: learnerName(l),
      live_expected: 0,
      live_attended: 0,
      live_on_time: 0,
      live_minutes: 0,
      homework_expected: 0,
      homework_handed_in: 0,
      homework_on_time: 0,
      homework_marks: [],
      tests_expected: 0,
      tests_written: 0,
      test_results: [],
    });
    if (typeof l["user_id"] === "string") userOf.set(String(l.id), l["user_id"]);
  }
  if (byId.size === 0) return [];

  // Live lessons that have finished inside the period.
  const lessons = await rows(
    col("live_lessons")
      .where("class_id", "==", classId)
      .where("starts_at", ">=", new Date(fromMs))
      .where("starts_at", "<=", new Date(toMs)),
  );
  for (const lesson of lessons) {
    if (lesson["status"] === "cancelled" || !inScope(subjects, lesson["subject_code"])) continue;
    const start = millis(lesson["starts_at"]) ?? 0;
    const end = millis(lesson["ends_at"]) ?? 0;
    if (end > Date.now() && lesson["status"] !== "ended") continue;
    const presence = await rows(col("live_presence").where("lesson_id", "==", lesson.id));
    for (const c of byId.values()) {
      const uid = userOf.get(c.learner_id);
      const mine = uid ? presence.filter((p) => p["user_id"] === uid) : [];
      const r = liveStatus(mine, start, Math.min(end, Date.now()));
      c.live_expected++;
      c.live_minutes += r.minutes;
      if (r.status !== "absent") c.live_attended++;
      if (r.status === "present") c.live_on_time++;
    }
  }

  // Homework due inside the period (and already due).
  const takes = new Map<string, boolean>();
  const takesSubject = async (learnerId: string, subject: string) => {
    const key = docId(learnerId, subject);
    if (!takes.has(key)) takes.set(key, (await getRow("learner_subjects", key)) !== null);
    return takes.get(key)!;
  };
  const assignments = await rows(
    col("assignments").where("target_class_ids", "array-contains", classId),
  );
  for (const a of assignments) {
    const due = millis(a["due_at"]) ?? Infinity;
    if (a["status"] !== "published" || due < fromMs || due > toMs) continue;
    if (!inScope(subjects, a["subject_code"])) continue;
    const target = await getRow("assignment_targets", docId(String(a.id), classId));
    if (!target) continue;
    const chosen = target["learner_ids"] as string[] | null;
    const subs = await rows(col("submissions").where("assignment_id", "==", a.id));
    const max = a["max_marks"] == null ? null : Number(a["max_marks"]);
    for (const c of byId.values()) {
      const set = chosen
        ? chosen.includes(c.learner_id)
        : await takesSubject(c.learner_id, String(a["subject_code"]));
      if (!set) continue;
      c.homework_expected++;
      const s = subs.find((x) => x["learner_id"] === c.learner_id);
      const status = s?.["status"];
      if (status !== "submitted" && status !== "marked" && status !== "returned") continue;
      c.homework_handed_in++;
      if (s!["is_late"] !== true) c.homework_on_time++;
      if (status === "marked" && max && max > 0) {
        const m = await getRow("submission_marks", docId(String(s!.id), Number(s!["version"])));
        if (m && m["released_at"] != null && m["score"] != null)
          c.homework_marks.push(round1((Number(m["score"]) / max) * 100));
      }
    }
  }

  // Tests and exams that closed inside the period.
  const sittings = (await rows(col("assessment_sittings").where("class_id", "==", classId)))
    .filter((s) => s["cancelled_at"] == null)
    .filter((s) => {
      const closes = millis(s["closes_at"]) ?? Infinity;
      return closes >= fromMs && closes <= toMs;
    })
    .sort((x, y) => (millis(x["closes_at"]) ?? 0) - (millis(y["closes_at"]) ?? 0));
  const assessments = new Map<string, Row | null>();
  for (const st of sittings) {
    const aid = String(st["assessment_id"]);
    if (!assessments.has(aid)) assessments.set(aid, await getRow("assessments", aid));
    if (!inScope(subjects, assessments.get(aid)?.["subject_code"])) continue;
    const attempts = await rows(col("assessment_attempts").where("sitting_id", "==", st.id));
    for (const c of byId.values()) {
      const adj = await getRow("sitting_adjustments", docId(String(st.id), c.learner_id));
      if (adj?.["excluded"] === true) continue;
      c.tests_expected++;
      const t = attempts.find((x) => x["learner_id"] === c.learner_id);
      if (!t || t["submitted_at"] == null) continue;
      c.tests_written++;
      const marks = await rows(col("attempt_question_marks").where("attempt_id", "==", t.id));
      if (marks.length === 0) continue;
      let got = 0;
      let out = 0;
      let complete = true;
      for (const m of marks) {
        const value =
          m["manual_marks"] != null
            ? Number(m["manual_marks"])
            : m["needs_review"] === true || m["auto_marks"] == null
              ? null
              : Number(m["auto_marks"]);
        if (value === null) {
          complete = false;
          break;
        }
        got += value;
        out += Number(m["max_marks"] ?? 0);
      }
      if (complete && out > 0) c.test_results.push(round1((got / out) * 100));
    }
  }

  return [...byId.values()];
}

// --- Summaries ----------------------------------------------------------------------------------

const pct = (n: number, d: number) => (d > 0 ? Math.round((Math.min(n, d) / d) * 100) : null);

export function learnerSummary(c: LearnerCounts) {
  const attendance = pct(c.live_attended, c.live_expected);
  const handIn = pct(c.homework_handed_in, c.homework_expected);
  const testAverage = mean(c.test_results);
  const attention: string[] = [];
  if (attendance !== null && attendance < 80) attention.push("attendance");
  if (handIn !== null && handIn < 70) attention.push("handIn");
  if (testAverage !== null && testAverage < 40) attention.push("testAverage");
  return {
    learner_id: c.learner_id,
    name: c.name,
    live: {
      expected: c.live_expected,
      attended: c.live_attended,
      on_time: c.live_on_time,
      minutes: c.live_minutes,
    },
    homework: {
      expected: c.homework_expected,
      handed_in: c.homework_handed_in,
      on_time: c.homework_on_time,
      marked: c.homework_marks.length,
      average_mark: mean(c.homework_marks),
    },
    tests: {
      expected: c.tests_expected,
      written: c.tests_written,
      marked: c.test_results.length,
      average: testAverage,
      trend: trend(c.test_results),
    },
    attention,
  };
}

function classSummary(cls: Row, counts: LearnerCounts[], subjects: Subjects) {
  const sum = (f: (c: LearnerCounts) => number) => counts.reduce((t, c) => t + f(c), 0);
  const allMarks = counts.flatMap((c) => c.homework_marks);
  const allResults = counts.flatMap((c) => c.test_results);
  // Class trend: each learner's own change, averaged, so a learner who missed a test doesn't skew it.
  const trends = counts.map((c) => trend(c.test_results)).filter((t): t is number => t !== null);
  return {
    class_id: String(cls.id),
    name: String(cls["name"] ?? ""),
    grade_code: String(cls["grade_code"] ?? ""),
    subjects: subjects === null ? null : [...subjects].sort(),
    learners: counts.length,
    live: {
      expected: sum((c) => c.live_expected),
      attended: sum((c) => c.live_attended),
      on_time: sum((c) => c.live_on_time),
    },
    homework: {
      expected: sum((c) => c.homework_expected),
      handed_in: sum((c) => c.homework_handed_in),
      on_time: sum((c) => c.homework_on_time),
      marked: allMarks.length,
      average_mark: mean(allMarks),
    },
    tests: {
      expected: sum((c) => c.tests_expected),
      written: sum((c) => c.tests_written),
      marked: allResults.length,
      average: mean(allResults),
      trend: mean(trends),
    },
    attention: counts.filter((c) => learnerSummary(c).attention.length > 0).length,
  };
}

// --- Handlers -----------------------------------------------------------------------------------

/** Every class at a school the caller may see, with its figures for the period. */
const schoolAnalytics: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const p = period(ctx);
  if (!ctx.uid || !institutionId || !(await isAccountActive(ctx.uid))) {
    return fail("LBR03", "School not found");
  }
  const inst = await getRow("institutions", institutionId);
  if (!inst || inst["status"] !== "active") return fail("LBR03", "School not found");
  const admin = (await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, institutionId));
  const mine = admin ? new Set<string>() : await myMembershipIds(ctx);

  const classes = await rows(
    col("classes").where("institution_id", "==", institutionId).where("status", "==", "active"),
  );
  const out = [];
  for (const cls of classes) {
    let subjects: Subjects = null;
    if (!admin) {
      subjects = await taughtSubjects(String(cls.id), mine);
      if (subjects.size === 0) continue;
    }
    const counts = await countClass(cls, subjects, p.fromMs, p.toMs);
    out.push(classSummary(cls, counts, subjects));
  }
  if (!admin && out.length === 0 && mine.size === 0) return fail("LBR03", "School not found");
  out.sort(
    (a, b) =>
      a.grade_code.localeCompare(b.grade_code, undefined, { numeric: true }) ||
      a.name.localeCompare(b.name),
  );
  return { from: p.from, to: p.to, scope: admin ? "school" : "teaching", classes: out };
};

/** One class, learner by learner. */
const classLearnerAnalytics: RpcHandler = async (ctx) => {
  const classId = trimmed(ctx.args["p_class_id"]);
  const p = period(ctx);
  const cls = classId ? await getRow("classes", classId) : null;
  if (!cls) return fail("LBR03", "Class not found");
  const subjects = await classScope(ctx, cls);
  if (subjects === "none") return fail("LBR03", "Class not found");
  const counts = await countClass(cls, subjects, p.fromMs, p.toMs);
  return {
    from: p.from,
    to: p.to,
    class: classSummary(cls, counts, subjects),
    learners: counts
      .map(learnerSummary)
      .sort((a, b) => b.attention.length - a.attention.length || a.name.localeCompare(b.name)),
  };
};

export const ANALYTICS_HANDLERS: Record<string, RpcHandler> = {
  school_analytics: schoolAnalytics,
  class_learner_analytics: classLearnerAnalytics,
};
