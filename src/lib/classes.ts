/**
 * Class calls (P3-08, db/pending/P3-08-classes.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ClassForm } from "@/domain/classes";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P3-08): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface SchoolClass {
  id: string;
  name: string;
  gradeCode: string;
  academicYearId: string;
  academicYear: string;
  yearIsCurrent: boolean;
  capacity: number | null;
  room: string | null;
  status: "active" | "archived";
  learnerCount: number;
}

export interface ClassListEntry {
  learnerId: string;
  learnerNumber: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  gradeCode: string;
  startedOn: string;
  endedOn: string | null;
  endedReason: string | null;
}

export interface ClassHistoryEntry {
  classId: string;
  className: string;
  gradeCode: string;
  academicYear: string;
  startedOn: string;
  endedOn: string | null;
  endedReason: string | null;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function listClasses(institutionId: string): Promise<SchoolClass[]> {
  if (isDemo()) return demo.listClasses(institutionId);
  const { data, error } = await db.rpc("school_classes", { p_institution_id: institutionId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    name: String(r["name"]),
    gradeCode: String(r["grade_code"]),
    academicYearId: String(r["academic_year_id"]),
    academicYear: String(r["academic_year"]),
    yearIsCurrent: Boolean(r["year_is_current"]),
    capacity: r["capacity"] === null || r["capacity"] === undefined ? null : Number(r["capacity"]),
    room: str(r["room"]),
    status: r["status"] === "archived" ? "archived" : "active",
    learnerCount: Number(r["learner_count"] ?? 0),
  }));
}

export async function saveClass(
  institutionId: string,
  classId: string | null,
  form: ClassForm,
): Promise<string> {
  if (isDemo()) return demo.saveClass(institutionId, classId, form);
  const { data, error } = await db.rpc("save_class", {
    p_institution_id: institutionId,
    p_class_id: classId,
    p_year_id: form.academicYearId,
    p_grade_code: form.gradeCode,
    p_name: form.name.trim(),
    p_capacity: form.capacity.trim() ? Number(form.capacity) : null,
    p_room: form.room.trim() || null,
  });
  if (error) throw error;
  return String(data);
}

export async function setClassStatus(
  classId: string,
  status: "active" | "archived",
): Promise<boolean> {
  if (isDemo()) return demo.setClassStatus(classId, status);
  const { data, error } = await db.rpc("set_class_status", {
    p_class_id: classId,
    p_status: status,
  });
  if (error) throw error;
  return data === true;
}

/** Put learners in a class (or take them out with classId = null). Returns how many changed. */
export async function assignToClass(
  institutionId: string,
  learnerIds: string[],
  classId: string | null,
  reason: string,
): Promise<number> {
  if (isDemo()) return demo.assignToClass(institutionId, learnerIds, classId, reason);
  const { data, error } = await db.rpc("assign_learners_to_class", {
    p_institution_id: institutionId,
    p_learner_ids: learnerIds,
    p_class_id: classId,
    p_reason: reason.trim() || null,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function promoteClass(fromClassId: string, toClassId: string): Promise<number> {
  if (isDemo()) return demo.promoteClass(fromClassId, toClassId);
  const { data, error } = await db.rpc("promote_class", {
    p_from_class: fromClassId,
    p_to_class: toClassId,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function classList(classId: string): Promise<ClassListEntry[]> {
  if (isDemo()) return demo.classList(classId);
  const { data, error } = await db.rpc("class_list", { p_class_id: classId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    learnerId: String(r["learner_id"]),
    learnerNumber: String(r["learner_number"]),
    firstName: String(r["first_name"]),
    lastName: String(r["last_name"]),
    preferredName: str(r["preferred_name"]),
    gradeCode: String(r["grade_code"]),
    startedOn: String(r["started_on"]),
    endedOn: str(r["ended_on"]),
    endedReason: str(r["ended_reason"]),
  }));
}

export async function learnerClassHistory(
  learnerId: string,
  institutionId: string,
): Promise<ClassHistoryEntry[]> {
  if (isDemo()) return demo.learnerClassHistory(learnerId, institutionId);
  const { data, error } = await db.rpc("learner_class_history", {
    p_learner_id: learnerId,
    p_institution_id: institutionId,
  });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    gradeCode: String(r["grade_code"]),
    academicYear: String(r["academic_year"]),
    startedOn: String(r["started_on"]),
    endedOn: str(r["ended_on"]),
    endedReason: str(r["ended_reason"]),
  }));
}
