/**
 * School dashboard data (P4-02, db/pending/P4-02-school-dashboard.sql). The
 * database checks the caller administers this school (or is a platform admin).
 */
import { parseSchoolSummary, type SchoolSummary } from "@/domain/school-dashboard";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { rpc } from "@/lib/rpc";

// Supabase or the Firebase rpc function, by VITE_DATA_BACKEND (docs/plan/13).
const db = { rpc };

export async function loadSchoolSummary(institutionId: string): Promise<SchoolSummary> {
  if (isDemo()) return demo.schoolSummary(institutionId);
  const { data, error } = await db.rpc("school_dashboard_summary", {
    p_institution_id: institutionId,
  });
  if (error) throw error;
  return parseSchoolSummary(data);
}
