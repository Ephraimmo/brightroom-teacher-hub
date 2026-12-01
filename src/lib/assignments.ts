/**
 * Assignment calls (P7-01, db/pending/P7-01-assignments.sql). The database
 * decides who may write and what each learner can see.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { instantFromLocal, type AssignmentForm, type AssignmentStatus } from "@/domain/assignments";
import type { ResourceFile } from "@/lib/resources";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P7-01): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

/** React Query key for the teacher's assignment list. */
export const assignmentsKey = ["teacher-assignments"] as const;

export type AttachedFile = ResourceFile & { id: string };

export interface TeacherAssignment {
  id: string;
  institutionId: string;
  subjectCode: string;
  subjectName: string;
  title: string;
  instructions: string;
  maxMarks: number | null;
  releaseAt: string;
  dueAt: string;
  status: AssignmentStatus;
  cancelledReason: string | null;
  targets: { classId: string; className: string; learnerIds: string[] | null }[];
  learnerCount: number;
  files: AttachedFile[];
}

export interface LearnerAssignment {
  id: string;
  institutionName: string;
  subjectName: string;
  title: string;
  instructions: string;
  maxMarks: number | null;
  releaseAt: string;
  dueAt: string;
  files: AttachedFile[];
}

type Row = Record<string, unknown>;
const marks = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const files = (v: unknown): AttachedFile[] =>
  ((v as Row[] | null) ?? []).map((f) => ({
    id: String(f["id"]),
    path: String(f["path"]),
    name: String(f["name"]),
    type: String(f["type"]),
    size: Number(f["size"] ?? 0),
    blocked: Boolean(f["blocked"]),
  }));

/** Assignments the signed-in teacher may manage. Null before the database update. */
export async function listTeacherAssignments(): Promise<TeacherAssignment[] | null> {
  if (isDemo()) return demo.listTeacherAssignments();
  const { data, error } = await db.rpc("teacher_assignments");
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    institutionId: String(r["institution_id"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    title: String(r["title"]),
    instructions: String(r["instructions"] ?? ""),
    maxMarks: marks(r["max_marks"]),
    releaseAt: String(r["release_at"]),
    dueAt: String(r["due_at"]),
    status: r["status"] as AssignmentStatus,
    cancelledReason: (r["cancelled_reason"] as string | null) ?? null,
    targets: ((r["targets"] as Row[] | null) ?? []).map((t) => ({
      classId: String(t["class_id"]),
      className: String(t["class_name"]),
      learnerIds: (t["learner_ids"] as string[] | null) ?? null,
    })),
    learnerCount: Number(r["learner_count"] ?? 0),
    files: files(r["files"]),
  }));
}

/** Create (id null) or change an assignment. Returns its id. */
export async function saveAssignment(
  id: string | null,
  form: AssignmentForm,
  fileIds: string[],
  publish: boolean,
): Promise<string> {
  const [institutionId = "", subjectCode = ""] = form.subjectKey.split("|");
  if (isDemo()) return demo.saveAssignment(id, form, fileIds, publish);
  const { data, error } = await db.rpc("save_assignment", {
    p_assignment_id: id,
    p_institution_id: institutionId,
    p_subject_code: subjectCode,
    p_title: form.title.trim(),
    p_instructions: form.instructions,
    p_max_marks: form.maxMarks.trim() ? Number(form.maxMarks) : null,
    p_release_at: form.releaseAt ? instantFromLocal(form.releaseAt) : null,
    p_due_at: instantFromLocal(form.dueAt),
    p_targets: form.targets.map((t) => ({ class_id: t.classId, learner_ids: t.learnerIds })),
    p_file_ids: fileIds,
    p_publish: publish,
  });
  if (error) throw error;
  return String(data);
}

export async function cancelAssignment(id: string, reason: string): Promise<boolean> {
  if (isDemo()) return demo.cancelAssignment(id, reason);
  const { data, error } = await db.rpc("cancel_assignment", {
    p_assignment_id: id,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data === true;
}

/** The signed-in learner's released assignments. Null before the database update. */
export async function listMyAssignments(): Promise<LearnerAssignment[] | null> {
  if (isDemo()) return demo.listMyAssignments();
  const { data, error } = await db.rpc("my_assignments");
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    institutionName: String(r["institution_name"]),
    subjectName: String(r["subject_name"]),
    title: String(r["title"]),
    instructions: String(r["instructions"] ?? ""),
    maxMarks: marks(r["max_marks"]),
    releaseAt: String(r["release_at"]),
    dueAt: String(r["due_at"]),
    files: files(r["files"]),
  }));
}
