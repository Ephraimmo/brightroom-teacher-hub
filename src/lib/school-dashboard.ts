/**
 * School dashboard data (P4-02, db/pending/P4-02-school-dashboard.sql). The
 * database checks the caller administers this school (or is a platform admin).
 */
import { parseSchoolSummary, type SchoolSummary } from "@/domain/school-dashboard";
import { rpc } from "@/lib/rpc";

// The Firebase rpc function (docs/plan/13-firebase-migration.md).
const db = { rpc };

export async function loadSchoolSummary(institutionId: string): Promise<SchoolSummary> {
  const { data, error } = await db.rpc("school_dashboard_summary", {
    p_institution_id: institutionId,
  });
  if (error) throw error;
  return parseSchoolSummary(data);
}
