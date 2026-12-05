/**
 * Academic analytics (tracker P10-05). The server counts the records and
 * decides whose figures each person sees (functions/src/rpc/analytics.ts);
 * definitions are in src/domain/analytics.ts.
 */
import type { AttentionReason } from "@/domain/analytics";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { rpcOrThrow } from "@/lib/rpc";

export interface LiveCounts {
  expected: number;
  attended: number;
  onTime: number;
}
export interface HomeworkCounts {
  expected: number;
  handedIn: number;
  onTime: number;
  marked: number;
  averageMark: number | null;
}
export interface TestCounts {
  expected: number;
  written: number;
  marked: number;
  average: number | null;
  trend: number | null;
}

export interface ClassAnalytics {
  classId: string;
  name: string;
  gradeCode: string;
  /** Subjects counted; null = all (school admins). */
  subjects: string[] | null;
  learners: number;
  live: LiveCounts;
  homework: HomeworkCounts;
  tests: TestCounts;
  /** Learners with at least one attention reason. */
  attention: number;
}

export interface LearnerAnalytics {
  learnerId: string;
  name: string;
  live: LiveCounts & { minutes: number };
  homework: HomeworkCounts;
  tests: TestCounts;
  attention: AttentionReason[];
}

export interface SchoolAnalytics {
  from: string;
  to: string;
  scope: "school" | "teaching";
  classes: ClassAnalytics[];
}

export interface ClassLearnerAnalytics {
  from: string;
  to: string;
  class: ClassAnalytics;
  learners: LearnerAnalytics[];
}

export interface Period {
  from: string;
  to: string;
}

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const orNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const obj = (v: unknown): Row => (v && typeof v === "object" ? (v as Row) : {});

const live = (r: Row): LiveCounts => ({
  expected: n(r["expected"]),
  attended: n(r["attended"]),
  onTime: n(r["on_time"]),
});
const homework = (r: Row): HomeworkCounts => ({
  expected: n(r["expected"]),
  handedIn: n(r["handed_in"]),
  onTime: n(r["on_time"]),
  marked: n(r["marked"]),
  averageMark: orNull(r["average_mark"]),
});
const tests = (r: Row): TestCounts => ({
  expected: n(r["expected"]),
  written: n(r["written"]),
  marked: n(r["marked"]),
  average: orNull(r["average"]),
  trend: orNull(r["trend"]),
});

function classOf(r: Row): ClassAnalytics {
  return {
    classId: String(r["class_id"]),
    name: String(r["name"] ?? ""),
    gradeCode: String(r["grade_code"] ?? ""),
    subjects: Array.isArray(r["subjects"]) ? (r["subjects"] as unknown[]).map(String) : null,
    learners: n(r["learners"]),
    live: live(obj(r["live"])),
    homework: homework(obj(r["homework"])),
    tests: tests(obj(r["tests"])),
    attention: n(r["attention"]),
  };
}

export const schoolAnalyticsKey = (institutionId: string, p: Period) =>
  ["analytics", "school", institutionId, p.from, p.to] as const;
export const classAnalyticsKey = (classId: string, p: Period) =>
  ["analytics", "class", classId, p.from, p.to] as const;

/** The classes at a school the caller may see, with their figures. */
export async function schoolAnalytics(
  institutionId: string,
  p: Period,
  area: "school_admin" | "teacher",
): Promise<SchoolAnalytics> {
  if (isDemo()) return demo.schoolAnalytics(institutionId, p, area);
  const r = obj(
    await rpcOrThrow("school_analytics", {
      p_institution_id: institutionId,
      p_from: p.from,
      p_to: p.to,
    }),
  );
  return {
    from: String(r["from"]),
    to: String(r["to"]),
    scope: r["scope"] === "school" ? "school" : "teaching",
    classes: ((r["classes"] as Row[] | null) ?? []).map(classOf),
  };
}

/** One class, learner by learner. */
export async function classLearnerAnalytics(
  classId: string,
  p: Period,
  area: "school_admin" | "teacher",
): Promise<ClassLearnerAnalytics> {
  if (isDemo()) return demo.classLearnerAnalytics(classId, p, area);
  const r = obj(
    await rpcOrThrow("class_learner_analytics", {
      p_class_id: classId,
      p_from: p.from,
      p_to: p.to,
    }),
  );
  return {
    from: String(r["from"]),
    to: String(r["to"]),
    class: classOf(obj(r["class"])),
    learners: ((r["learners"] as Row[] | null) ?? []).map((l) => {
      const lv = obj(l["live"]);
      return {
        learnerId: String(l["learner_id"]),
        name: String(l["name"] ?? ""),
        live: { ...live(lv), minutes: n(lv["minutes"]) },
        homework: homework(obj(l["homework"])),
        tests: tests(obj(l["tests"])),
        attention: ((l["attention"] as unknown[] | null) ?? []).map(String) as AttentionReason[],
      };
    }),
  };
}
