/**
 * Academic analytics (tracker P10-05): what each number means and how it is
 * worked out, so a dashboard figure can always be explained and checked
 * against the records it came from. The server (functions/src/rpc/analytics.ts)
 * uses the same rules; keep the two in step.
 */

/** Days covered when nobody picks a period. */
export const DEFAULT_PERIOD_DAYS = 90;
/** The longest period one request may cover. */
export const MAX_PERIOD_DAYS = 366;

/** A learner needs attention below these. */
export const ATTENTION = {
  attendance: 80,
  handIn: 70,
  testAverage: 40,
} as const;

export type MetricId =
  | "attendance"
  | "punctuality"
  | "handIn"
  | "onTime"
  | "homeworkMark"
  | "testParticipation"
  | "testAverage"
  | "trend";

/** Plain-language definitions shown next to each figure. */
export const METRIC_DEFINITIONS: Record<MetricId, { label: string; explain: string }> = {
  attendance: {
    label: "Live lesson attendance",
    explain:
      "Learners who joined a finished live lesson (present, late or for part of it), divided by the learners in the class for each of those lessons. Cancelled lessons don't count. Reconnecting doesn't add time twice.",
  },
  punctuality: {
    label: "On time to live lessons",
    explain:
      "Of the learners who attended, those who joined within 5 minutes of the start and stayed for at least half of the lesson.",
  },
  handIn: {
    label: "Homework handed in",
    explain:
      "Homework handed in (on time or late), divided by the homework each learner was set with a due date inside the period that has passed.",
  },
  onTime: {
    label: "Handed in on time",
    explain: "Of the homework handed in, the share handed in before the due date.",
  },
  homeworkMark: {
    label: "Average homework mark",
    explain:
      "The average of released homework marks as a percentage of each piece's total. Marks not yet released to learners are left out.",
  },
  testParticipation: {
    label: "Tests written",
    explain:
      "Tests and exams handed in, divided by the learners expected to write each test that has closed. Learners excused from a sitting are left out.",
  },
  testAverage: {
    label: "Average test result",
    explain:
      "The average percentage over tests whose marking is complete (every question has a mark). Unmarked tests are left out until a teacher finishes them.",
  },
  trend: {
    label: "Progress in tests",
    explain:
      "The average of the later half of the period's tests minus the average of the earlier half, in percentage points. Needs at least two marked tests.",
  },
};

/** A part of a whole, kept as counts so the figure can be checked. */
export interface Ratio {
  numerator: number;
  denominator: number;
}

/** A whole-number percentage, or null when there is nothing to divide by. */
export function percent(r: Ratio): number | null {
  if (r.denominator <= 0) return null;
  return Math.round((Math.min(r.numerator, r.denominator) / r.denominator) * 100);
}

/** The mean of a list, rounded to one decimal place; null for an empty list. */
export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((t, v) => t + v, 0);
  return Math.round((total / values.length) * 10) / 10;
}

/**
 * The later half's average minus the earlier half's, from results in time order.
 * With an odd count the middle result is left out of both halves.
 */
export function trend(inOrder: readonly number[]): number | null {
  if (inOrder.length < 2) return null;
  const half = Math.floor(inOrder.length / 2);
  const early = mean(inOrder.slice(0, half));
  const late = mean(inOrder.slice(inOrder.length - half));
  if (early === null || late === null) return null;
  return Math.round((late - early) * 10) / 10;
}

export type LiveAttendanceStatus = "present" | "late" | "partial" | "absent";

const MINUTE = 60_000;

/**
 * One learner in one live lesson, from the times they were in the room
 * (milliseconds). Intervals are clipped to the lesson and merged, so a
 * reconnect or a repeated event never adds time. Same rule as the lesson's
 * own attendance list (P6-09).
 */
export function liveAttendance(
  intervals: readonly { joinedAt: number; leftAt: number | null }[],
  lessonStart: number,
  lessonEnd: number,
  nowMs: number = Date.now(),
): { status: LiveAttendanceStatus; minutes: number; reconnects: number } {
  const spans = intervals
    .map((p) => [Math.max(p.joinedAt, lessonStart), Math.min(p.leftAt ?? nowMs, lessonEnd)])
    .filter(([a, b]) => b! > a!)
    .sort((x, y) => x[0]! - y[0]! || x[1]! - y[1]!);
  const merged: number[][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0]! <= last[1]!) last[1] = Math.max(last[1]!, s[1]!);
    else merged.push([...s]);
  }
  const ms = merged.reduce((t, s) => t + (s[1]! - s[0]!), 0);
  const first = intervals.length ? Math.min(...intervals.map((p) => p.joinedAt)) : Infinity;
  const status: LiveAttendanceStatus =
    merged.length === 0
      ? "absent"
      : ms / Math.max(lessonEnd - lessonStart, 1) < 0.5
        ? "partial"
        : first > lessonStart + 5 * MINUTE
          ? "late"
          : "present";
  return { status, minutes: Math.round(ms / MINUTE), reconnects: Math.max(merged.length - 1, 0) };
}

/** Why a learner is flagged, in the order shown. */
export type AttentionReason = "attendance" | "handIn" | "testAverage";

export const ATTENTION_LABEL: Record<AttentionReason, string> = {
  attendance: `Live attendance below ${ATTENTION.attendance}%`,
  handIn: `Homework handed in below ${ATTENTION.handIn}%`,
  testAverage: `Test average below ${ATTENTION.testAverage}%`,
};

/** The reasons a learner needs attention; a figure with no data never flags. */
export function attentionReasons(m: {
  attendance: number | null;
  handIn: number | null;
  testAverage: number | null;
}): AttentionReason[] {
  const out: AttentionReason[] = [];
  if (m.attendance !== null && m.attendance < ATTENTION.attendance) out.push("attendance");
  if (m.handIn !== null && m.handIn < ATTENTION.handIn) out.push("handIn");
  if (m.testAverage !== null && m.testAverage < ATTENTION.testAverage) out.push("testAverage");
  return out;
}

/** "YYYY-MM-DD" in South African time. */
export function saDate(ms: number): string {
  return new Date(ms + 2 * 60 * MINUTE).toISOString().slice(0, 10);
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A period from the two date boxes; empty boxes give the last 90 days. */
export function analyticsPeriod(
  from: string,
  to: string,
  nowMs: number = Date.now(),
): { from: string; to: string } | { error: string } {
  const end = to.trim() || saDate(nowMs);
  const start =
    from.trim() || saDate(Date.parse(`${end}T12:00:00Z`) - DEFAULT_PERIOD_DAYS * 86_400_000);
  if (
    !DAY_PATTERN.test(start) ||
    !DAY_PATTERN.test(end) ||
    Number.isNaN(Date.parse(start)) ||
    Number.isNaN(Date.parse(end))
  )
    return { error: "Choose valid dates." };
  if (start > end) return { error: "The start date must be on or before the end date." };
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (days > MAX_PERIOD_DAYS) return { error: `Choose at most ${MAX_PERIOD_DAYS} days.` };
  return { from: start, to: end };
}

/** A figure for display: "84%", "+3.5 pts", or a dash when there's no data. */
export function showPercent(v: number | null): string {
  return v === null ? "—" : `${v}%`;
}

export function showTrend(v: number | null): string {
  if (v === null) return "—";
  return `${v > 0 ? "+" : ""}${v} pts`;
}

/** Turns an error from the server into a sentence. */
export function analyticsMessage(e: unknown): string {
  const code = (e as { code?: string } | null)?.code;
  if (code === "LBRY1") return "Choose a period of at most a year, with valid dates.";
  if (code === "LBR03") return "You don't have access to that class or school.";
  if (code === "PGRST202") return "Analytics isn't switched on yet.";
  return "Analytics couldn't load. Try again.";
}
