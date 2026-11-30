/**
 * Subject offering calls (P3-09, db/pending/P3-09-subjects.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P3-09): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface OfferedSubject {
  code: string;
  name: string;
  phases: string[];
  /** Made by this school rather than from the CAPS catalogue. */
  isOwn: boolean;
  /** Grades it's offered in at this school (empty = not offered). */
  grades: string[];
  learnerCount: number;
}

export interface MySubject {
  code: string;
  name: string;
  institutionId: string;
  institutionName: string;
}

export async function listSchoolSubjects(institutionId: string): Promise<OfferedSubject[]> {
  if (isDemo()) return demo.listSchoolSubjects(institutionId);
  const { data, error } = await db.rpc("school_subjects", { p_institution_id: institutionId });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    code: String(r["code"]),
    name: String(r["name"]),
    phases: (r["phases"] as string[] | null) ?? [],
    isOwn: Boolean(r["is_own"]),
    grades: (r["grades"] as string[] | null) ?? [],
    learnerCount: Number(r["learner_count"] ?? 0),
  }));
}

export async function setSubjectOffering(
  institutionId: string,
  subjectCode: string,
  grades: string[],
): Promise<void> {
  if (isDemo()) return demo.setSubjectOffering(institutionId, subjectCode, grades);
  const { error } = await db.rpc("set_subject_offering", {
    p_institution_id: institutionId,
    p_subject_code: subjectCode,
    p_grades: grades,
  });
  if (error) throw error;
}

export async function addSchoolSubject(
  institutionId: string,
  name: string,
  grades: string[],
): Promise<string> {
  if (isDemo()) return demo.addSchoolSubject(institutionId, name, grades);
  const { data, error } = await db.rpc("add_school_subject", {
    p_institution_id: institutionId,
    p_name: name.trim(),
    p_grades: grades,
  });
  if (error) throw error;
  return String(data);
}

export async function classSubjects(classId: string): Promise<string[]> {
  if (isDemo()) return demo.classSubjects(classId);
  const { data, error } = await db.rpc("class_subject_codes", { p_class_id: classId });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as unknown[] | null) ?? []).map((r) =>
    typeof r === "string" ? r : String((r as Record<string, unknown>)["class_subject_codes"]),
  );
}

export async function setClassSubjects(classId: string, codes: string[]): Promise<void> {
  if (isDemo()) return demo.setClassSubjects(classId, codes);
  const { error } = await db.rpc("set_class_subjects", {
    p_class_id: classId,
    p_subject_codes: codes,
  });
  if (error) throw error;
}

/** Give every learner in the class the class's subjects. Returns how many learners gained some. */
export async function applyClassSubjects(classId: string): Promise<number> {
  if (isDemo()) return demo.applyClassSubjects(classId);
  const { data, error } = await db.rpc("apply_class_subjects", { p_class_id: classId });
  if (error) throw error;
  return Number(data ?? 0);
}

/** The signed-in learner's own subjects. Empty for everyone else. */
export async function mySubjects(): Promise<MySubject[]> {
  if (isDemo()) return demo.mySubjects();
  const { data, error } = await db.rpc("my_subjects");
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    code: String(r["code"]),
    name: String(r["name"]),
    institutionId: String(r["institution_id"]),
    institutionName: String(r["institution_name"]),
  }));
}

export function subjectError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBR90":
      return e["hint"] === "name"
        ? "Give the subject a name of 2 to 60 characters."
        : "CAPS subjects can only be offered in their own phase, and only in grades your school offers.";
    case "LBR91":
      return "A subject with this name already exists.";
    case "LBR92":
      return "That subject isn't offered for this class's grade. Offer it on the Subjects page first.";
    case "LBR03":
      return "That couldn't be found at your school.";
    case "42501":
      return "Only this school's administrators can change subjects.";
    case "PGRST202":
      return "This isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "That didn't save. Please try again.";
  }
}
