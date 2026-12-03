/**
 * Live lesson calls (P6-02, db/pending/P6-02-live-lessons.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import {
  lessonStart,
  type LiveLessonForm,
  type LiveLessonMode,
  type LiveLessonRelation,
  type LiveLessonStatus,
} from "@/domain/live-lessons";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P6-02): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const instant = (v: unknown) => new Date(String(v)).toISOString();

export interface LiveLesson {
  id: string;
  institutionName: string;
  classId: string;
  className: string;
  subjectCode: string;
  subjectName: string;
  teacherName: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  mode: LiveLessonMode;
  status: LiveLessonStatus;
  cancelledReason: string | null;
  /** LiveKit's room name for this lesson. */
  roomName: string;
  timezone: string;
  relation: LiveLessonRelation;
  /** The child's name, for parents. */
  learnerName: string | null;
}

/** The signed-in person's lessons between two moments (ISO instants, at most 90 days). */
export async function listMyLiveLessons(from: string, to: string): Promise<LiveLesson[]> {
  if (isDemo()) return demo.listMyLiveLessons(from, to);
  const { data, error } = await db.rpc("my_live_lessons", { p_from: from, p_to: to });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    institutionName: String(r["institution_name"]),
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    teacherName: String(r["teacher_name"]),
    title: String(r["title"]),
    description: str(r["description"]),
    startsAt: instant(r["starts_at"]),
    endsAt: instant(r["ends_at"]),
    mode: String(r["mode"]) as LiveLessonMode,
    status: String(r["status"]) as LiveLessonStatus,
    cancelledReason: str(r["cancelled_reason"]),
    roomName: String(r["room_name"]),
    timezone: String(r["timezone"]),
    relation: String(r["relation"]) as LiveLessonRelation,
    learnerName: str(r["learner_name"]),
  }));
}

export async function scheduleLiveLesson(form: LiveLessonForm): Promise<string> {
  if (isDemo()) return demo.scheduleLiveLesson(form);
  const { data, error } = await db.rpc("schedule_live_lesson", {
    p_class_id: form.classId,
    p_subject_code: form.subjectCode,
    p_title: form.title.trim(),
    p_description: form.description.trim() || null,
    p_starts_at: lessonStart(form),
    p_minutes: Number(form.minutes),
    p_mode: form.mode,
  });
  if (error) throw error;
  return String(data);
}

export async function updateLiveLesson(lessonId: string, form: LiveLessonForm): Promise<void> {
  if (isDemo()) return demo.updateLiveLesson(lessonId, form);
  const { error } = await db.rpc("update_live_lesson", {
    p_lesson_id: lessonId,
    p_title: form.title.trim(),
    p_description: form.description.trim() || null,
    p_starts_at: lessonStart(form),
    p_minutes: Number(form.minutes),
    p_mode: form.mode,
  });
  if (error) throw error;
}

export async function cancelLiveLesson(lessonId: string, reason: string): Promise<void> {
  if (isDemo()) return demo.cancelLiveLesson(lessonId, reason);
  const { error } = await db.rpc("cancel_live_lesson", {
    p_lesson_id: lessonId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}
