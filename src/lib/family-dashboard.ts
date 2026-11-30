/**
 * Parent dashboard data (P4-05, db/pending/P4-05-parent-dashboard.sql). The
 * database only returns children linked to the signed-in parent.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { parseFamilyOverview, type FamilyChild } from "@/domain/family-dashboard";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P4-05): use `supabase` directly once the types include it.
const db = supabase as unknown as SupabaseClient;

/** The signed-in parent's children, or null before the database update is applied. */
export async function loadFamilyOverview(): Promise<FamilyChild[] | null> {
  if (isDemo()) return demo.myFamilyOverview();
  const { data, error } = await db.rpc("my_family_overview");
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  return parseFamilyOverview(data);
}
