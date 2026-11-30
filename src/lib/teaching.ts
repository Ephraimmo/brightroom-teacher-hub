/**
 * Teaching assignments (P3-10, db/pending/P3-10-teaching-assignments.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P3-10): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export type TeachingRole = "lead" | "co_teacher";

export interface ClassTeaching {
  id: string;
  subjectCode: string;
  subjectName: string;
  membershipId: string;
  teacherName: string;
  teacherEmail: string;
  role: TeachingRole;
  canMark: boolean;
  startsOn: string;
  endsOn: string | null;
  endedReason: string | null;
}

export interface MyTeaching {
  id: string;
  institutionId: string;
  institutionName: string;
  classId: string;
  className: string;
  gradeCode: string;
  subjectCode: string;
  subjectName: string;
  role: TeachingRole;
  canMark: boolean;
  startsOn: string;
  endsOn: string | null;
  learnerCount: number;
}

export interface TaughtLearner {
  learnerId: string;
  learnerNumber: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function classTeaching(classId: string): Promise<ClassTeaching[]> {
  if (isDemo()) return demo.classTeaching(classId);
  const { data, error } = await db.rpc("class_teaching", { p_class_id: classId });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    membershipId: String(r["membership_id"]),
    teacherName: String(r["teacher_name"]),
    teacherEmail: String(r["teacher_email"]),
    role: r["role"] === "co_teacher" ? "co_teacher" : "lead",
    canMark: Boolean(r["can_mark"]),
    startsOn: String(r["starts_on"]),
    endsOn: str(r["ends_on"]),
    endedReason: str(r["ended_reason"]),
  }));
}

export async function assignTeacher(
  classId: string,
  subjectCode: string,
  membershipId: string,
  role: TeachingRole,
  startsOn: string | null,
  canMark: boolean,
): Promise<string> {
  if (isDemo())
    return demo.assignTeacher(classId, subjectCode, membershipId, role, startsOn, canMark);
  const { data, error } = await db.rpc("assign_teacher", {
    p_class_id: classId,
    p_subject_code: subjectCode,
    p_membership_id: membershipId,
    p_role: role,
    p_starts_on: startsOn,
    p_can_mark: canMark,
  });
  if (error) throw error;
  return String(data);
}

export async function endTeaching(
  assignmentId: string,
  endsOn: string | null,
  reason: string,
): Promise<boolean> {
  if (isDemo()) return demo.endTeaching(assignmentId, endsOn, reason);
  const { data, error } = await db.rpc("end_teaching_assignment", {
    p_assignment_id: assignmentId,
    p_ends_on: endsOn,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data === true;
}

/** The signed-in teacher's current and upcoming classes. Empty before the SQL is applied. */
export async function myTeaching(): Promise<MyTeaching[]> {
  if (isDemo()) return demo.myTeaching();
  const { data, error } = await db.rpc("my_teaching");
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    institutionId: String(r["institution_id"]),
    institutionName: String(r["institution_name"]),
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    gradeCode: String(r["grade_code"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    role: r["role"] === "co_teacher" ? "co_teacher" : "lead",
    canMark: Boolean(r["can_mark"]),
    startsOn: String(r["starts_on"]),
    endsOn: str(r["ends_on"]),
    learnerCount: Number(r["learner_count"] ?? 0),
  }));
}

/** A class list for a teacher of that class: names and learner numbers only. */
export async function myClassList(classId: string): Promise<TaughtLearner[]> {
  if (isDemo()) return demo.myClassList(classId);
  const { data, error } = await db.rpc("my_class_list", { p_class_id: classId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    learnerId: String(r["learner_id"]),
    learnerNumber: String(r["learner_number"]),
    firstName: String(r["first_name"]),
    lastName: String(r["last_name"]),
    preferredName: str(r["preferred_name"]),
  }));
}

export function teachingError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBR95":
      return e["hint"] === "subject"
        ? "This class doesn't take that subject. Add it to the class subjects first."
        : e["hint"] === "teacher"
          ? "Choose an active member of your school's staff."
          : e["hint"] === "starts_on"
            ? "The start date must fall inside the class's academic year."
            : "Check the details and try again.";
    case "LBR96":
      return "That teacher doesn't teach this grade. Add the grade to their grades on the Staff page, or choose someone else.";
    case "LBR97":
      return "This class already has a lead teacher for that subject. End their assignment first, or add a co-teacher.";
    case "LBR98":
      return "That teacher is already assigned to this class and subject.";
    case "LBR02":
      return "Say why the assignment is ending. It's kept in the history.";
    case "LBR03":
      return "That couldn't be found at your school.";
    case "42501":
      return "Only this school's administrators can assign teachers.";
    case "PGRST202":
      return "This isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "That didn't save. Please try again.";
  }
}
