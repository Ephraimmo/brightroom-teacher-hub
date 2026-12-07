/**
 * Timetable and school calendar (tracker P4-06). The database applies the
 * same rules (db/pending/P4-06-timetable.sql); demo mode uses these directly.
 *
 * Lesson times are the school's wall-clock times ("08:00" at the school).
 * Real instants are worked out in the school's timezone, so the times shown
 * are right wherever the viewer is.
 */

export const WEEKDAYS = [
  { n: 1, short: "Mon", long: "Monday" },
  { n: 2, short: "Tue", long: "Tuesday" },
  { n: 3, short: "Wed", long: "Wednesday" },
  { n: 4, short: "Thu", long: "Thursday" },
  { n: 5, short: "Fri", long: "Friday" },
  { n: 6, short: "Sat", long: "Saturday" },
  { n: 7, short: "Sun", long: "Sunday" },
] as const;

export const weekdayName = (n: number): string => WEEKDAYS.find((d) => d.n === n)?.long ?? "";

export type EventKind = "holiday" | "exam" | "event" | "meeting";

export const EVENT_KINDS: readonly { code: EventKind; label: string }[] = [
  { code: "holiday", label: "Holiday or closure" },
  { code: "exam", label: "Exams" },
  { code: "event", label: "School event" },
  { code: "meeting", label: "Meeting" },
];

export const DEFAULT_TIMEZONE = "Africa/Johannesburg";
export const MAX_RANGE_DAYS = 62;

// ---------------------------------------------------------------------------
// Times and dates

/** Minutes after midnight for "HH:MM" (or "HH:MM:SS"); NaN if it isn't a time. */
export function minutesOf(time: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(time.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number.NaN;
}

/** "08:00:00" → "08:00". */
export const shortTime = (time: string): string => time.slice(0, 5);

/** A "YYYY-MM-DD" date as a UTC midnight Date (calendar maths only, no timezone). */
const utcDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

export function addDays(iso: string, days: number): string {
  const d = utcDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDate(d);
}

/** ISO weekday of a date: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(iso: string): number {
  const day = utcDate(iso).getUTCDay();
  return day === 0 ? 7 : day;
}

/** The Monday of the week holding this date. */
export const weekStart = (iso: string): string => addDays(iso, 1 - isoWeekday(iso));

export function daysBetween(from: string, to: string): number {
  return Math.round((utcDate(to).getTime() - utcDate(from).getTime()) / 86_400_000);
}

/** Today's date at the school ("YYYY-MM-DD" in its timezone). */
export function todayIn(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** How far ahead of UTC the zone is at that instant, in minutes. */
function offsetMinutes(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return Math.round((asUtc - instant) / 60_000);
}

/**
 * The real instant of a wall-clock time at the school, like Postgres's
 * `(date + time) AT TIME ZONE tz`. Returns an ISO string in UTC.
 */
export function localToInstant(date: string, time: string, timeZone: string): string {
  const minutes = minutesOf(time);
  const guess = utcDate(date).getTime() + minutes * 60_000;
  const first = guess - offsetMinutes(guess, timeZone) * 60_000;
  // Once more, in case the offset differs at the corrected instant (daylight saving).
  const second = guess - offsetMinutes(first, timeZone) * 60_000;
  return new Date(second).toISOString();
}

/** "08:00" for an instant, as the clock reads at the school. */
export function formatClock(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(instant));
}

/** "Mon 2 Mar" for a date. */
export function formatDay(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).formatToParts(utcDate(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("weekday")} ${Number(get("day"))} ${get("month")}`;
}

/** Whether the viewer's own timezone differs from the school's right now. */
export function viewerInOtherZone(timeZone: string, now: Date = new Date()): boolean {
  const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return offsetMinutes(now.getTime(), mine) !== offsetMinutes(now.getTime(), timeZone);
}

// ---------------------------------------------------------------------------
// Recurring lessons

export interface SlotForm {
  classId: string;
  subjectCode: string;
  membershipId: string;
  /** "1".."7" as chosen in a select. */
  weekday: string;
  startsAt: string;
  endsAt: string;
  room: string;
  /** Empty: the start / end of the class's academic year. */
  startsOn: string;
  endsOn: string;
}

export const EMPTY_SLOT: SlotForm = {
  classId: "",
  subjectCode: "",
  membershipId: "",
  weekday: "1",
  startsAt: "08:00",
  endsAt: "09:00",
  room: "",
  startsOn: "",
  endsOn: "",
};

export type SlotField = "teaching" | "weekday" | "times" | "room" | "dates";
export type SlotErrors = Partial<Record<SlotField, string>>;

export const SLOT_MESSAGES: Record<SlotField, string> = {
  teaching: "Choose the subject and its teacher (assign teachers on the class's page first).",
  weekday: "Choose a day of the week.",
  times: "Lessons last from 10 minutes to 4 hours, and end after they start.",
  room: "Keep the room under 40 characters.",
  dates: "The dates must fall within the class's academic year, and end after they start.",
};

export function validateSlot(
  form: SlotForm,
  year?: { startsOn: string; endsOn: string },
): SlotErrors {
  const errors: SlotErrors = {};
  if (!form.subjectCode || !form.membershipId) errors.teaching = SLOT_MESSAGES.teaching;
  const day = Number(form.weekday);
  if (!Number.isInteger(day) || day < 1 || day > 7) errors.weekday = SLOT_MESSAGES.weekday;
  const start = minutesOf(form.startsAt);
  const end = minutesOf(form.endsAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end - start < 10 || end - start > 240) {
    errors.times = SLOT_MESSAGES.times;
  }
  if (form.room.trim().length > 40) errors.room = SLOT_MESSAGES.room;
  if (year) {
    const from = form.startsOn || year.startsOn;
    const to = form.endsOn || year.endsOn;
    if (from < year.startsOn || to > year.endsOn || to < from) errors.dates = SLOT_MESSAGES.dates;
  }
  return errors;
}

/** What a clash check needs to know about a lesson. */
export interface SlotTimes {
  id: string;
  classId: string;
  /** Who teaches it (the person, not the membership: one person may teach at two schools). */
  teacherUserId: string;
  institutionId: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
  room: string | null;
  startsOn: string;
  endsOn: string;
}

export type ClashKind = "class" | "teacher" | "room";

const sameRoom = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The first clash for a lesson being saved, as timetable_clash() finds it. */
export function findClash(
  existing: readonly SlotTimes[],
  candidate: SlotTimes,
): { kind: ClashKind; with: SlotTimes } | null {
  const overlapping = existing.filter(
    (s) =>
      s.id !== candidate.id &&
      s.endsOn >= s.startsOn &&
      s.weekday === candidate.weekday &&
      minutesOf(s.startsAt) < minutesOf(candidate.endsAt) &&
      minutesOf(candidate.startsAt) < minutesOf(s.endsAt) &&
      s.startsOn <= candidate.endsOn &&
      candidate.startsOn <= s.endsOn,
  );
  const byClass = overlapping.find((s) => s.classId === candidate.classId);
  if (byClass) return { kind: "class", with: byClass };
  const byTeacher = overlapping.find((s) => s.teacherUserId === candidate.teacherUserId);
  if (byTeacher) return { kind: "teacher", with: byTeacher };
  const byRoom = overlapping.find(
    (s) => s.institutionId === candidate.institutionId && sameRoom(s.room, candidate.room),
  );
  return byRoom ? { kind: "room", with: byRoom } : null;
}

/**
 * The dates a lesson happens between `from` and `to`, as lesson_occurrences()
 * finds them: its weekday, within its own dates, inside a term (when the year
 * has terms), and not on a day that cancels lessons.
 */
export function lessonDates(
  slot: Pick<SlotTimes, "weekday" | "startsOn" | "endsOn">,
  from: string,
  to: string,
  terms: readonly { startsOn: string; endsOn: string }[],
  closures: readonly { startsOn: string; endsOn: string }[],
): string[] {
  const dates: string[] = [];
  const first = from > slot.startsOn ? from : slot.startsOn;
  const last = to < slot.endsOn ? to : slot.endsOn;
  for (let d = first; d <= last; d = addDays(d, 1)) {
    if (isoWeekday(d) !== slot.weekday) continue;
    if (terms.length > 0 && !terms.some((t) => d >= t.startsOn && d <= t.endsOn)) continue;
    if (closures.some((c) => d >= c.startsOn && d <= c.endsOn)) continue;
    dates.push(d);
  }
  return dates;
}

// ---------------------------------------------------------------------------
// Calendar events

export interface EventForm {
  title: string;
  kind: EventKind;
  startsOn: string;
  /** Empty: a one-day event. */
  endsOn: string;
  cancelsLessons: boolean;
  details: string;
}

export const EMPTY_EVENT: EventForm = {
  title: "",
  kind: "event",
  startsOn: "",
  endsOn: "",
  cancelsLessons: false,
  details: "",
};

export type EventField = "title" | "kind" | "dates" | "details";
export type EventErrors = Partial<Record<EventField, string>>;

export const EVENT_MESSAGES: Record<EventField, string> = {
  title: "Give the event a title of 2 to 120 characters.",
  kind: "Choose what kind of event it is.",
  dates: "Choose a start date, and an end date on or after it (up to a year).",
  details: "Keep the details under 500 characters.",
};

export function validateEvent(form: EventForm): EventErrors {
  const errors: EventErrors = {};
  const title = form.title.trim();
  if (title.length < 2 || title.length > 120) errors.title = EVENT_MESSAGES.title;
  if (!EVENT_KINDS.some((k) => k.code === form.kind)) errors.kind = EVENT_MESSAGES.kind;
  const end = form.endsOn || form.startsOn;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(form.startsOn) ||
    end < form.startsOn ||
    daysBetween(form.startsOn, end) > 366
  ) {
    errors.dates = EVENT_MESSAGES.dates;
  }
  if (form.details.trim().length > 500) errors.details = EVENT_MESSAGES.details;
  return errors;
}

// ---------------------------------------------------------------------------
// Errors from the database

const SETUP_MISSING =
  "The timetable isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

const CLASH_MESSAGES: Record<string, string> = {
  class: "This class already has a lesson then",
  teacher: "This teacher already teaches then",
  room: "This room is already in use then",
};

/** A message (and the form field it belongs to) for a timetable error. */
export function timetableError(error: unknown): {
  field: SlotField | EventField | null;
  message: string;
} {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  const detail = e["details"] ?? e["detail"];
  switch (String(e["code"] ?? "")) {
    case "LBRT1": {
      if (hint === "range") return { field: null, message: `Choose up to ${MAX_RANGE_DAYS} days.` };
      if (hint === "date") return { field: null, message: "There's no lesson on that date." };
      if (hint === "reason")
        return { field: null, message: "Keep the reason under 300 characters." };
      if (hint === "class") return { field: null, message: "That class is archived." };
      if (hint in SLOT_MESSAGES)
        return { field: hint as SlotField, message: SLOT_MESSAGES[hint as SlotField] };
      if (hint in EVENT_MESSAGES) {
        return { field: hint as EventField, message: EVENT_MESSAGES[hint as EventField] };
      }
      return { field: null, message: "Check the details and try again." };
    }
    case "LBRT2":
      return {
        field: "times",
        message: `${CLASH_MESSAGES[hint] ?? "That clashes with another lesson"}${detail ? `: ${String(detail)}` : ""}.`,
      };
    case "LBRT3":
      return {
        field: "teaching",
        message: "That teacher isn't assigned to teach this subject to the class for those dates.",
      };
    case "LBR02":
      return { field: null, message: "Give a reason (at least 3 characters)." };
    case "LBR03":
      return { field: null, message: "That couldn't be found." };
    case "42501":
      return { field: null, message: "You don't have permission to do that." };
    case "PGRST202":
    case "42P01":
      return { field: null, message: SETUP_MISSING };
    default:
      return { field: null, message: "That didn't work. Please try again." };
  }
}
