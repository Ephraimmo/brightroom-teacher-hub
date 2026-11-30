/**
 * Timetable and school calendar calls (P4-06, db/pending/P4-06-timetable.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { shortTime, type EventForm, type EventKind, type SlotForm } from "@/domain/timetable";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P4-06): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
/** Dates can arrive as "2026-03-02" or a full timestamp. */
const day = (v: unknown) => String(v).slice(0, 10);

/** A recurring weekly lesson, as the school admin manages it. */
export interface TimetableSlot {
  id: string;
  classId: string;
  className: string;
  gradeCode: string;
  subjectCode: string;
  subjectName: string;
  membershipId: string;
  teacherName: string;
  weekday: number;
  /** "08:00", the school's clock. */
  startsAt: string;
  endsAt: string;
  room: string | null;
  startsOn: string;
  endsOn: string;
}

export type LessonRelation = "teaching" | "learning" | "child";

/** One lesson on one date. */
export interface Lesson {
  slotId: string;
  date: string;
  /** Real instants (ISO, UTC). Show them in `timezone`. */
  startsAt: string;
  endsAt: string;
  relation: LessonRelation;
  learnerId: string | null;
  /** The child's name, for parents. */
  learnerName: string | null;
  institutionId: string;
  institutionName: string;
  timezone: string;
  classId: string;
  className: string;
  subjectCode: string;
  subjectName: string;
  teacherName: string;
  room: string | null;
  cancelled: boolean;
  cancelReason: string | null;
}

export interface CalendarEvent {
  id: string;
  institutionId: string | null;
  institutionName: string | null;
  title: string;
  kind: EventKind;
  startsOn: string;
  endsOn: string;
  cancelsLessons: boolean;
  details: string | null;
}

export async function listSchoolTimetable(institutionId: string): Promise<TimetableSlot[]> {
  if (isDemo()) return demo.listSchoolTimetable(institutionId);
  const { data, error } = await db.rpc("school_timetable", { p_institution_id: institutionId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    gradeCode: String(r["grade_code"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    membershipId: String(r["membership_id"]),
    teacherName: String(r["teacher_name"]),
    weekday: Number(r["weekday"]),
    startsAt: shortTime(String(r["starts_at"])),
    endsAt: shortTime(String(r["ends_at"])),
    room: str(r["room"]),
    startsOn: day(r["starts_on"]),
    endsOn: day(r["ends_on"]),
  }));
}

/** Add (slotId null) or change a recurring lesson. Returns its id. */
export async function saveTimetableSlot(
  institutionId: string,
  slotId: string | null,
  form: SlotForm,
): Promise<string> {
  if (isDemo()) return demo.saveTimetableSlot(institutionId, slotId, form);
  const { data, error } = await db.rpc("save_timetable_slot", {
    p_institution_id: institutionId,
    p_slot_id: slotId,
    p_class_id: form.classId,
    p_subject_code: form.subjectCode,
    p_membership_id: form.membershipId,
    p_weekday: Number(form.weekday),
    p_starts_at: form.startsAt,
    p_ends_at: form.endsAt,
    p_room: form.room.trim() || null,
    p_starts_on: form.startsOn || null,
    p_ends_on: form.endsOn || null,
  });
  if (error) throw error;
  return String(data);
}

/** Stop a recurring lesson from this date on (earlier lessons stay on record). */
export async function endTimetableSlot(slotId: string, from: string): Promise<void> {
  if (isDemo()) return demo.endTimetableSlot(slotId, from);
  const { error } = await db.rpc("end_timetable_slot", { p_slot_id: slotId, p_from: from });
  if (error) throw error;
}

/**
 * The signed-in person's lessons from `from` to `to` (dates, at most 62 days):
 * what they teach, their own class's, and their children's.
 */
export async function listMyLessons(from: string, to: string): Promise<Lesson[]> {
  if (isDemo()) return demo.listMyLessons(from, to);
  const { data, error } = await db.rpc("my_lessons", { p_from: from, p_to: to });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    slotId: String(r["slot_id"]),
    date: day(r["on_date"]),
    startsAt: new Date(String(r["starts_at"])).toISOString(),
    endsAt: new Date(String(r["ends_at"])).toISOString(),
    relation: String(r["relation"]) as LessonRelation,
    learnerId: str(r["learner_id"]),
    learnerName: str(r["learner_name"]),
    institutionId: String(r["institution_id"]),
    institutionName: String(r["institution_name"]),
    timezone: String(r["timezone"]),
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    teacherName: String(r["teacher_name"]),
    room: str(r["room"]),
    cancelled: Boolean(r["cancelled"]),
    cancelReason: str(r["cancel_reason"]),
  }));
}

export async function cancelLesson(slotId: string, date: string, reason: string): Promise<void> {
  if (isDemo()) return demo.cancelLesson(slotId, date, reason);
  const { error } = await db.rpc("cancel_lesson", {
    p_slot_id: slotId,
    p_on: date,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

export async function restoreLesson(slotId: string, date: string): Promise<void> {
  if (isDemo()) return demo.restoreLesson(slotId, date);
  const { error } = await db.rpc("restore_lesson", { p_slot_id: slotId, p_on: date });
  if (error) throw error;
}

function toEvent(r: Row): CalendarEvent {
  return {
    id: String(r["id"]),
    institutionId: str(r["institution_id"]),
    institutionName: str(r["institution_name"]),
    title: String(r["title"]),
    kind: String(r["kind"]) as EventKind,
    startsOn: day(r["starts_on"]),
    endsOn: day(r["ends_on"]),
    cancelsLessons: Boolean(r["cancels_lessons"]),
    details: str(r["details"]),
  };
}

/** Events at the signed-in person's schools between two dates. */
export async function listMyCalendarEvents(from: string, to: string): Promise<CalendarEvent[]> {
  if (isDemo()) return demo.listMyCalendarEvents(from, to);
  const { data, error } = await db.rpc("my_calendar_events", { p_from: from, p_to: to });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map(toEvent);
}

export async function listSchoolCalendar(institutionId: string): Promise<CalendarEvent[]> {
  if (isDemo()) return demo.listSchoolCalendar(institutionId);
  const { data, error } = await db.rpc("school_calendar_events", {
    p_institution_id: institutionId,
  });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map(toEvent);
}

export async function saveCalendarEvent(
  institutionId: string,
  eventId: string | null,
  form: EventForm,
): Promise<string> {
  if (isDemo()) return demo.saveCalendarEvent(institutionId, eventId, form);
  const { data, error } = await db.rpc("save_calendar_event", {
    p_institution_id: institutionId,
    p_event_id: eventId,
    p_title: form.title.trim(),
    p_kind: form.kind,
    p_starts_on: form.startsOn,
    p_ends_on: form.endsOn || null,
    p_cancels_lessons: form.cancelsLessons,
    p_details: form.details.trim() || null,
  });
  if (error) throw error;
  return String(data);
}

export async function deleteCalendarEvent(eventId: string): Promise<void> {
  if (isDemo()) return demo.deleteCalendarEvent(eventId);
  const { error } = await db.rpc("delete_calendar_event", { p_event_id: eventId });
  if (error) throw error;
}
