/**
 * Teacher dashboard alerts (P4-03, db/pending/P4-03-teacher-dashboard.sql).
 * Only the signed-in teacher's current classes are ever included.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P4-03): use `supabase` directly once the types include it.
const db = supabase as unknown as SupabaseClient;

export type TeachingAlertKind = "joined" | "left" | "missing_subject";

export interface TeachingAlert {
  kind: TeachingAlertKind;
  onDate: string | null;
  learnerId: string;
  learnerName: string;
  learnerNumber: string;
  classId: string;
  className: string;
  subjectName: string | null;
}

/** Alerts from the last `days` days; empty before the database update is applied. */
export async function myTeachingAlerts(days = 14): Promise<TeachingAlert[]> {
  if (isDemo()) return demo.myTeachingAlerts(days);
  const { data, error } = await db.rpc("my_teaching_alerts", { p_days: days });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    kind: r["kind"] as TeachingAlertKind,
    onDate: r["on_date"] ? String(r["on_date"]).slice(0, 10) : null,
    learnerId: String(r["learner_id"]),
    learnerName: String(r["learner_name"]),
    learnerNumber: String(r["learner_number"]),
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    subjectName: (r["subject_name"] as string | null) ?? null,
  }));
}

/** One line per alert, in words. */
export function alertText(a: TeachingAlert): string {
  switch (a.kind) {
    case "joined":
      return `${a.learnerName} joined ${a.className}`;
    case "left":
      return `${a.learnerName} left ${a.className}`;
    default:
      return `${a.learnerName} in ${a.className} isn't registered for ${a.subjectName ?? "your subject"}`;
  }
}
