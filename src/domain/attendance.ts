/**
 * Live lesson attendance (tracker P6-09). Attendance comes from join and leave
 * events the server receives from LiveKit, never from the learner's browser.
 * Overlapping intervals (a reconnect, a duplicate event, two tabs) are merged,
 * so time is never counted twice. The database applies the same rules
 * (db/pending/P6-09-attendance.sql); demo mode uses these directly.
 */

export type AttendanceStatus = "present" | "late" | "partial" | "absent";

export interface Interval {
  /** ISO instants. */
  joinedAt: string;
  /** null while still in the room. */
  leftAt: string | null;
}

/** Share of the lesson someone must be in the room to count as present. */
export const PRESENT_SHARE = 0.5;
/** Arriving more than this long after the start is late. */
export const LATE_AFTER_MINUTES = 5;

/** Merges overlapping or touching intervals; open ones end at `now`. */
export function mergeIntervals(intervals: readonly Interval[], now: Date): [number, number][] {
  const spans = intervals
    .map((i): [number, number] => [
      new Date(i.joinedAt).getTime(),
      new Date(i.leftAt ?? now).getTime(),
    ])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const span of spans) {
    const last = out[out.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else out.push([span[0], span[1]]);
  }
  return out;
}

export interface AttendanceSummary {
  status: AttendanceStatus;
  /** Whole minutes in the room during the lesson, with overlaps counted once. */
  minutes: number;
  firstJoinedAt: string | null;
  /** Times they came back after leaving (merged intervals minus one). */
  reconnects: number;
}

/** Works out one person's attendance for a lesson from their intervals. */
export function summarizeAttendance(
  lesson: { startsAt: string; endsAt: string },
  intervals: readonly Interval[],
  now: Date = new Date(),
): AttendanceSummary {
  const start = new Date(lesson.startsAt).getTime();
  const end = new Date(lesson.endsAt).getTime();
  // Only time inside the lesson counts, so someone who stays on after the end isn't over-counted.
  const merged = mergeIntervals(intervals, now)
    .map(([a, b]): [number, number] => [Math.max(a, start), Math.min(b, end)])
    .filter(([a, b]) => b > a);
  if (merged.length === 0)
    return { status: "absent", minutes: 0, firstJoinedAt: null, reconnects: 0 };
  const ms = merged.reduce((sum, [a, b]) => sum + (b - a), 0);
  const first = Math.min(...intervals.map((i) => new Date(i.joinedAt).getTime()));
  const share = ms / Math.max(end - start, 1);
  const status: AttendanceStatus =
    share < PRESENT_SHARE
      ? "partial"
      : first > start + LATE_AFTER_MINUTES * 60_000
        ? "late"
        : "present";
  return {
    status,
    minutes: Math.round(ms / 60_000),
    firstJoinedAt: new Date(first).toISOString(),
    reconnects: Math.max(0, mergeIntervals(intervals, now).length - 1),
  };
}

export interface AttendanceRow extends AttendanceSummary {
  learnerId: string;
  name: string;
  /** Counted present because the teacher marked them as in the room (hybrid lessons). */
  inRoom?: boolean;
  /** Messages they sent in the lesson chat. */
  messages: number;
  /** Questions they asked. */
  questions: number;
}

export const STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: "Present",
  late: "Late",
  partial: "Left early or briefly",
  absent: "Absent",
};

export const STATUS_TONES: Record<AttendanceStatus, "success" | "warning" | "danger" | "neutral"> =
  {
    present: "success",
    late: "warning",
    partial: "warning",
    absent: "danger",
  };

/** Counts for the header: how many in each status. */
export function attendanceCounts(rows: readonly AttendanceRow[]): Record<AttendanceStatus, number> {
  const counts: Record<AttendanceStatus, number> = { present: 0, late: 0, partial: 0, absent: 0 };
  for (const r of rows) counts[r.status] += 1;
  return counts;
}

const SETUP_MISSING =
  "Attendance isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function attendanceError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBR03":
      return "You can only see attendance for lessons you teach or your school's lessons.";
    case "PGRST202":
    case "42P01":
      return SETUP_MISSING;
    default:
      return "Attendance didn't load. Please try again.";
  }
}
