/**
 * Learner profiles (P3-11, db/pending/P3-11-learner-profiles.sql). The
 * database decides what each person may see; this only reads it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P3-11): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export type ProfileView = "school" | "teacher" | "parent" | "self";

export interface ProfileSchool {
  institutionId: string;
  name: string;
  enrolled: boolean;
  className: string | null;
  enrolments: {
    status: string;
    enrolledOn: string;
    endedOn: string | null;
    endedReason: string | null;
  }[];
  classHistory: { className: string; year: string; startedOn: string; endedOn: string | null }[];
  taughtByMe: string[];
}

export interface LearnerProfile {
  view: ProfileView;
  id: string;
  learnerNumber: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  gradeCode: string;
  learningMode: string;
  dateOfBirth: string | null;
  homeLanguage: string | null;
  schools: ProfileSchool[];
  subjects: string[];
  guardians: { name: string; relationship: string; isPrimary: boolean }[];
  /** Empty until attendance (P6-09), work (P7) and results (P8) exist. */
  attendance: unknown[];
  work: unknown[];
  results: unknown[];
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export function toProfile(d: Row): LearnerProfile {
  return {
    view: d["view"] as ProfileView,
    id: String(d["id"]),
    learnerNumber: String(d["learner_number"]),
    firstName: String(d["first_name"]),
    lastName: String(d["last_name"]),
    preferredName: str(d["preferred_name"]),
    gradeCode: String(d["grade_code"]),
    learningMode: String(d["learning_mode"]),
    dateOfBirth: str(d["date_of_birth"]),
    homeLanguage: str(d["home_language"]),
    schools: ((d["schools"] as Row[] | null) ?? []).map((s) => ({
      institutionId: String(s["institution_id"]),
      name: String(s["name"]),
      enrolled: Boolean(s["enrolled"]),
      className: str(s["class"]),
      enrolments: ((s["enrolments"] as Row[] | null) ?? []).map((e) => ({
        status: String(e["status"]),
        enrolledOn: String(e["enrolled_on"]),
        endedOn: str(e["ended_on"]),
        endedReason: str(e["ended_reason"]),
      })),
      classHistory: ((s["class_history"] as Row[] | null) ?? []).map((c) => ({
        className: String(c["class"]),
        year: String(c["year"]),
        startedOn: String(c["started_on"]),
        endedOn: str(c["ended_on"]),
      })),
      taughtByMe: ((s["taught_by_me"] as unknown[] | null) ?? []).map(String),
    })),
    subjects: ((d["subjects"] as unknown[] | null) ?? []).map(String),
    guardians: ((d["guardians"] as Row[] | null) ?? []).map((g) => ({
      name: String(g["name"]),
      relationship: String(g["relationship"]),
      isPrimary: Boolean(g["is_primary"]),
    })),
    attendance: (d["attendance"] as unknown[] | null) ?? [],
    work: (d["work"] as unknown[] | null) ?? [],
    results: (d["results"] as unknown[] | null) ?? [],
  };
}

export async function getLearnerProfile(learnerId: string): Promise<LearnerProfile> {
  if (isDemo()) return demo.learnerProfile(learnerId);
  const { data, error } = await db.rpc("learner_profile", { p_learner_id: learnerId });
  if (error) throw error;
  return toProfile(data as Row);
}

/** The signed-in learner's own record id, or null. */
export async function myLearnerId(): Promise<string | null> {
  if (isDemo()) return demo.myLearnerId();
  const { data, error } = await db.rpc("my_learner_id");
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  return data ? String(data) : null;
}
