/**
 * Learner registration calls (P3-05, db/pending/P3-05-learners.sql).
 * Every check happens in the database; this only sends requests.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Relationship } from "@/domain/guardians";
import type { LearnerCategory, LearnerForm, LearningMode, Subject } from "@/domain/learners";
import type { LanguageCode } from "@/domain/profile";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { usesFirebase } from "@/config/backend";
import { supabase } from "@/integrations/supabase/client";
import { rpc } from "@/lib/rpc";

// Supabase or the Firebase rpc function, by VITE_DATA_BACKEND (docs/plan/13).
const db = { rpc };
// Direct table read, Supabase only (see listSubjects).
const sb = supabase as unknown as SupabaseClient;

export interface LearnerSummary {
  id: string;
  learnerNumber: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  dateOfBirth: string;
  gradeCode: string;
  category: LearnerCategory;
  learningMode: LearningMode;
  enrolled: boolean;
  guardianCount: number;
  subjectCount: number;
  hasLogin: boolean;
  /** The learner's current class at this school (P3-08). */
  classId: string | null;
  className: string | null;
}

export interface LearnerGuardianLink {
  id: string;
  firstName: string;
  lastName: string;
  relationship: Relationship;
  isPrimary: boolean;
  hasAccount: boolean;
  /** "code" when the parent linked themself with a school code (P3-06). */
  linkedVia: "school" | "code";
}

export interface LearnerEnrolment {
  status: "active" | "transferred" | "withdrawn" | "promoted" | "completed";
  enrolledOn: string;
  endedOn: string | null;
  endedReason: string | null;
  academicYear: string | null;
}

export interface LearnerHistoryEntry {
  action: string;
  occurredAt: string;
  actorEmail: string | null;
  reason: string | null;
  after: Record<string, unknown> | null;
}

export interface LearnerDetail {
  id: string;
  learnerNumber: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  dateOfBirth: string;
  gradeCode: string;
  category: LearnerCategory;
  learningMode: LearningMode;
  homeLanguage: LanguageCode | null;
  hasLogin: boolean;
  createdAt: string;
  guardians: LearnerGuardianLink[];
  subjects: string[];
  enrolments: LearnerEnrolment[];
  consent: { granted: boolean; recordedAt: string; source: string } | null;
  history: LearnerHistoryEntry[];
}

export interface MyChild {
  id: string;
  learnerNumber: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  gradeCode: string;
  institutionName: string;
  enrolled: boolean;
  relationship: Relationship | null;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function listLearners(institutionId: string): Promise<LearnerSummary[]> {
  if (isDemo()) return demo.listLearners(institutionId);
  const { data, error } = await db.rpc("school_learners", { p_institution_id: institutionId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    learnerNumber: String(r["learner_number"]),
    firstName: String(r["first_name"]),
    lastName: String(r["last_name"]),
    preferredName: str(r["preferred_name"]),
    dateOfBirth: String(r["date_of_birth"]),
    gradeCode: String(r["grade_code"]),
    category: r["category"] as LearnerCategory,
    learningMode: r["learning_mode"] as LearningMode,
    enrolled: Boolean(r["enrolled"]),
    guardianCount: Number(r["guardian_count"] ?? 0),
    subjectCount: Number(r["subject_count"] ?? 0),
    hasLogin: Boolean(r["has_login"]),
    classId: str(r["class_id"]),
    className: str(r["class_name"]),
  }));
}

export function toLearnerDetail(d: Row): LearnerDetail {
  const consent = d["consent"] as Row | null;
  return {
    id: String(d["id"]),
    learnerNumber: String(d["learner_number"]),
    firstName: String(d["first_name"]),
    lastName: String(d["last_name"]),
    preferredName: str(d["preferred_name"]),
    dateOfBirth: String(d["date_of_birth"]),
    gradeCode: String(d["grade_code"]),
    category: d["category"] as LearnerCategory,
    learningMode: d["learning_mode"] as LearningMode,
    homeLanguage: (str(d["home_language"]) as LanguageCode | null) ?? null,
    hasLogin: Boolean(d["has_login"]),
    createdAt: String(d["created_at"]),
    guardians: ((d["guardians"] as Row[] | null) ?? []).map((g) => ({
      id: String(g["id"]),
      firstName: String(g["first_name"]),
      lastName: String(g["last_name"]),
      relationship: g["relationship"] as Relationship,
      isPrimary: Boolean(g["is_primary"]),
      hasAccount: Boolean(g["has_account"]),
      linkedVia: g["linked_via"] === "code" ? "code" : "school",
    })),
    subjects: ((d["subjects"] as unknown[] | null) ?? []).map(String),
    enrolments: ((d["enrolments"] as Row[] | null) ?? []).map((e) => ({
      status: e["status"] as LearnerEnrolment["status"],
      enrolledOn: String(e["enrolled_on"]),
      endedOn: str(e["ended_on"]),
      endedReason: str(e["ended_reason"]),
      academicYear: str(e["academic_year"]),
    })),
    consent: consent
      ? {
          granted: Boolean(consent["granted"]),
          recordedAt: String(consent["recorded_at"]),
          source: String(consent["source"]),
        }
      : null,
    history: ((d["history"] as Row[] | null) ?? []).map((h) => ({
      action: String(h["action"]),
      occurredAt: String(h["occurred_at"]),
      actorEmail: str(h["actor_email"]),
      reason: str(h["reason"]),
      after: (h["after"] as Record<string, unknown> | null) ?? null,
    })),
  };
}

export async function getLearner(learnerId: string, institutionId: string): Promise<LearnerDetail> {
  if (isDemo()) return demo.getLearner(learnerId, institutionId);
  const { data, error } = await db.rpc("learner_detail", {
    p_learner_id: learnerId,
    p_institution_id: institutionId,
  });
  if (error) throw error;
  return toLearnerDetail(data as Row);
}

function detailArgs(form: LearnerForm) {
  return {
    p_first_name: form.firstName.trim(),
    p_last_name: form.lastName.trim(),
    p_preferred_name: form.preferredName.trim() || null,
    p_date_of_birth: form.dateOfBirth,
    p_grade_code: form.gradeCode,
    p_category: form.category,
    p_learning_mode: form.learningMode,
    p_home_language: form.homeLanguage || null,
    p_guardian_ids: form.guardianIds,
    p_primary_guardian: form.primaryGuardianId ?? form.guardianIds[0] ?? null,
    p_subject_codes: form.subjectCodes,
  };
}

export async function registerLearner(
  institutionId: string,
  form: LearnerForm,
): Promise<{ id: string; learnerNumber: string }> {
  if (isDemo()) return demo.registerLearner(institutionId, form);
  const { data, error } = await db.rpc("register_learner", {
    p_institution_id: institutionId,
    ...detailArgs(form),
    p_consent_confirmed: form.consent,
  });
  if (error) throw error;
  const row = (data as Row[] | null)?.[0];
  if (!row) throw new Error("The learner wasn't registered.");
  return { id: String(row["id"]), learnerNumber: String(row["learner_number"]) };
}

/** True if anything changed. */
export async function updateLearner(
  learnerId: string,
  institutionId: string,
  form: LearnerForm,
): Promise<boolean> {
  if (isDemo()) return demo.updateLearner(learnerId, institutionId, form);
  const { data, error } = await db.rpc("update_learner", {
    p_learner_id: learnerId,
    p_institution_id: institutionId,
    ...detailArgs(form),
  });
  if (error) throw error;
  return data === true;
}

/** Withdraw (active = false) or reinstate a learner at this school. */
export async function setLearnerEnrolment(
  learnerId: string,
  institutionId: string,
  active: boolean,
  reason: string,
): Promise<boolean> {
  if (isDemo()) return demo.setLearnerEnrolment(learnerId, institutionId, active, reason);
  const { data, error } = await db.rpc("set_learner_enrolment", {
    p_learner_id: learnerId,
    p_institution_id: institutionId,
    p_active: active,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data === true;
}

export async function listSubjects(): Promise<Subject[]> {
  if (isDemo()) return demo.listSubjects();
  if (usesFirebase()) {
    // Firestore: CAPS subjects are constants; school subjects come from the function.
    const { data, error } = await db.rpc<Subject[]>("subjects");
    if (error) throw error;
    return (data ?? []).map(({ code, name, phases }) => ({ code, name, phases }));
  }
  const { data, error } = await sb
    .from("subjects")
    .select("code, name, phases")
    .order("sort_order");
  if (error) throw error;
  return (data as Subject[] | null) ?? [];
}

/** The signed-in parent's children. Empty before the SQL is applied. */
export async function myChildren(): Promise<MyChild[]> {
  if (isDemo()) return demo.myChildren();
  const { data, error } = await db.rpc("my_children");
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? [])
    .map((r) => ({
      id: String(r["id"]),
      learnerNumber: String(r["learner_number"]),
      firstName: String(r["first_name"]),
      lastName: String(r["last_name"]),
      preferredName: str(r["preferred_name"]),
      gradeCode: String(r["grade_code"]),
      institutionName: String(r["institution_name"]),
      enrolled: Boolean(r["enrolled"]),
      relationship: (r["relationship"] as Relationship | null) ?? null,
    }))
    .sort((a, b) => a.firstName.localeCompare(b.firstName));
}
