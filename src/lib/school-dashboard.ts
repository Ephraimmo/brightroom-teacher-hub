/**
 * School dashboard data (P4-02, db/pending/P4-02-school-dashboard.sql). The
 * database checks the caller administers this school (or is a platform admin).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { parseSchoolSummary, type SchoolSummary } from "@/domain/school-dashboard";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P4-02): use `supabase` directly once the types include it.
const db = supabase as unknown as SupabaseClient;

export async function loadSchoolSummary(institutionId: string): Promise<SchoolSummary> {
  if (isDemo()) return demo.schoolSummary(institutionId);
  const { data, error } = await db.rpc("school_dashboard_summary", {
    p_institution_id: institutionId,
  });
  if (error) throw error;
  return parseSchoolSummary(data);
}
