/**
 * Parent academic summary (tracker P9-09): parsing the server's weekly summary
 * (child_academic_summary, functions/src/rpc/academic-summary.ts) and the
 * lines shown on the parent dashboard. Pure, so it can be tested alone.
 */
import { achievementLevel } from "./results";

/** Below this a released mark is flagged (CAPS levels 1 and 2), as on the server. */
export const LOW_MARK_PERCENT = 40;

export type AttendanceMark = "present" | "late" | "partial" | "absent";

export interface WeekResult {
  kind: "homework" | "test";
  id: string;
  title: string;
  subjectName: string;
  score: number;
  maxMarks: number;
  percent: number;
  releasedAt: string | null;
}

export interface WeekSummary {
  learnerId: string;
  name: string;
  from: string;
  to: string;
  attendance: {
    lessons: number;
    present: number;
    late: number;
    partial: number;
    absent: number;
  } | null;
  homework: {
    due: number;
    handedIn: number;
    late: number;
    overdue: number;
    overdueItems: {
      assignmentId: string;
      title: string;
      subjectName: string;
      dueAt: string | null;
    }[];
  };
  results: WeekResult[];
  averagePercent: number | null;
}

type Row = Record<string, unknown>;
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const s = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown): Row[] =>
  Array.isArray(v) ? v.filter((x): x is Row => Boolean(x) && typeof x === "object") : [];

/** Null-safe: anything malformed becomes an empty week. */
export function parseWeekSummary(raw: unknown): WeekSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Row;
  const att =
    r["attendance"] && typeof r["attendance"] === "object" ? (r["attendance"] as Row) : null;
  const hw = (r["homework"] && typeof r["homework"] === "object" ? r["homework"] : {}) as Row;
  return {
    learnerId: s(r["learner_id"]),
    name: s(r["name"]),
    from: s(r["from"]),
    to: s(r["to"]),
    attendance: att
      ? {
          lessons: n(att["lessons"]),
          present: n(att["present"]),
          late: n(att["late"]),
          partial: n(att["partial"]),
          absent: n(att["absent"]),
        }
      : null,
    homework: {
      due: n(hw["due"]),
      handedIn: n(hw["handed_in"]),
      late: n(hw["late"]),
      overdue: n(hw["overdue"]),
      overdueItems: list(hw["items"])
        .filter((i) => i["state"] === "overdue")
        .map((i) => ({
          assignmentId: s(i["assignment_id"]),
          title: s(i["title"]),
          subjectName: s(i["subject_name"]),
          dueAt: s(i["due_at"]) || null,
        })),
    },
    results: list(r["results"]).map((x) => ({
      kind: x["kind"] === "test" ? "test" : "homework",
      id: s(x["id"]),
      title: s(x["title"]),
      subjectName: s(x["subject_name"]),
      score: n(x["score"]),
      maxMarks: n(x["max_marks"]),
      percent: n(x["percent"]),
      releasedAt: s(x["released_at"]) || null,
    })),
    averagePercent: typeof r["average_percent"] === "number" ? r["average_percent"] : null,
  };
}

export const isLowMark = (percent: number) => percent < LOW_MARK_PERCENT;

/** "4 lessons: 3 on time, 1 missed", or a reason there's nothing to show. */
export function attendanceLine(w: WeekSummary): string {
  const a = w.attendance;
  if (!a) return "Online attendance is only recorded for children with their own login.";
  if (a.lessons === 0) return "No live lessons this week.";
  const parts = [`${a.present} on time`];
  if (a.late) parts.push(`${a.late} late`);
  if (a.partial) parts.push(`${a.partial} for less than half`);
  if (a.absent) parts.push(`${a.absent} missed`);
  return `${a.lessons} ${a.lessons === 1 ? "lesson" : "lessons"}: ${parts.join(", ")}.`;
}

export function homeworkLine(w: WeekSummary): string {
  const h = w.homework;
  if (h.due === 0) return "No homework was due this week.";
  const parts = [`${h.handedIn} handed in`];
  if (h.late) parts.push(`${h.late} of them late`);
  if (h.overdue) parts.push(`${h.overdue} not handed in`);
  return `${h.due} due: ${parts.join(", ")}.`;
}

export function resultsLine(w: WeekSummary): string {
  if (w.results.length === 0) return "No marks were released this week.";
  const level = achievementLevel(w.averagePercent);
  return `${w.results.length} released, average ${w.averagePercent}%${level ? ` (level ${level})` : ""}.`;
}
