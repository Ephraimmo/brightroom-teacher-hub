/**
 * Exam scheduling calls (P8-03, db/pending/P8-03-assessment-scheduling.sql).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { instantFromLocal } from "@/domain/assignments";
import type { AssessmentKind } from "@/domain/assessments";
import type { SittingAccess, SittingForm } from "@/domain/sittings";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P8-03): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface SittingLearner {
  learnerId: string;
  name: string;
  extraMinutes: number;
  excluded: boolean;
  note: string | null;
}

export interface Sitting {
  id: string;
  classId: string;
  className: string;
  version: number;
  opensAt: string;
  closesAt: string;
  lateEntryMinutes: number | null;
  cancelled: boolean;
  canManage: boolean;
  learners: SittingLearner[];
}

export interface MySitting {
  id: string;
  title: string;
  kind: AssessmentKind;
  subjectName: string;
  instructions: string;
  durationMinutes: number;
  totalMarks: number;
  questionCount: number;
  opensAt: string;
  closesAt: string;
  lateEntryMinutes: number | null;
  access: SittingAccess;
  /** P8-04: the learner's attempt, once started. */
  attemptId: string | null;
  deadlineAt: string | null;
  submittedAt: string | null;
}

export const sittingsKey = (assessmentId: string) => ["sittings", assessmentId] as const;
export const MY_SITTINGS_KEY = ["my-sittings"] as const;

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function listSittings(assessmentId: string): Promise<Sitting[]> {
  if (isDemo()) return demo.listSittings(assessmentId);
  const { data, error } = await db.rpc("assessment_sittings_for", {
    p_assessment_id: assessmentId,
  });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    version: Number(r["version"]),
    opensAt: String(r["opens_at"]),
    closesAt: String(r["closes_at"]),
    lateEntryMinutes: num(r["late_entry_minutes"]),
    cancelled: Boolean(r["cancelled"]),
    canManage: Boolean(r["can_manage"]),
    learners: ((r["learners"] as Record<string, unknown>[] | null) ?? []).map((l) => ({
      learnerId: String(l["learner_id"]),
      name: String(l["name"]),
      extraMinutes: Number(l["extra_minutes"] ?? 0),
      excluded: Boolean(l["excluded"]),
      note: (l["note"] as string | null) ?? null,
    })),
  }));
}

export async function listSittingClasses(
  assessmentId: string,
): Promise<{ id: string; name: string }[]> {
  if (isDemo()) return demo.listSittingClasses(assessmentId);
  const { data, error } = await db.rpc("sitting_classes", { p_assessment_id: assessmentId });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((c) => ({
    id: String(c["id"]),
    name: String(c["name"]),
  }));
}

/** Create (id null) or change a sitting. Form times are school time. */
export async function scheduleSitting(
  assessmentId: string,
  id: string | null,
  form: SittingForm,
): Promise<string> {
  const args = {
    opensAt: instantFromLocal(form.opensAt) ?? "",
    closesAt: instantFromLocal(form.closesAt) ?? "",
    lateEntryMinutes: form.lateEntry.trim() ? Number(form.lateEntry) : null,
  };
  if (isDemo()) return demo.scheduleSitting(assessmentId, id, form.classId, args);
  const { data, error } = await db.rpc("schedule_sitting", {
    p_sitting_id: id,
    p_assessment_id: assessmentId,
    p_class_id: form.classId,
    p_opens_at: args.opensAt,
    p_closes_at: args.closesAt,
    p_late_entry_minutes: args.lateEntryMinutes,
  });
  if (error) throw error;
  return String(data);
}

export async function cancelSitting(id: string): Promise<boolean> {
  if (isDemo()) return demo.cancelSitting(id);
  const { data, error } = await db.rpc("cancel_sitting", { p_sitting_id: id });
  if (error) throw error;
  return data === true;
}

export async function setSittingAdjustment(
  sittingId: string,
  learnerId: string,
  extraMinutes: number,
  excluded: boolean,
  note: string,
): Promise<boolean> {
  if (isDemo())
    return demo.setSittingAdjustment(sittingId, learnerId, extraMinutes, excluded, note);
  const { data, error } = await db.rpc("set_sitting_adjustment", {
    p_sitting_id: sittingId,
    p_learner_id: learnerId,
    p_extra_minutes: extraMinutes,
    p_excluded: excluded,
    p_note: note,
  });
  if (error) throw error;
  return data === true;
}

/** The signed-in learner's tests and exams. */
export async function listMySittings(): Promise<MySitting[]> {
  if (isDemo()) return demo.listMySittings();
  const { data, error } = await db.rpc("my_sittings");
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    title: String(r["title"]),
    kind: r["kind"] as AssessmentKind,
    subjectName: String(r["subject_name"]),
    instructions: String(r["instructions"] ?? ""),
    durationMinutes: Number(r["duration_minutes"]),
    totalMarks: Number(r["total_marks"] ?? 0),
    questionCount: Number(r["question_count"] ?? 0),
    opensAt: String(r["opens_at"]),
    closesAt: String(r["closes_at"]),
    lateEntryMinutes: num(r["late_entry_minutes"]),
    access: r["access"] as SittingAccess,
    attemptId: (r["attempt_id"] as string | null) ?? null,
    deadlineAt: (r["deadline_at"] as string | null) ?? null,
    submittedAt: (r["submitted_at"] as string | null) ?? null,
  }));
}
