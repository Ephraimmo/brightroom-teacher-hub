/**
 * Learner dashboard data (P4-04, db/pending/P4-04-learner-dashboard.sql). The
 * database only returns the signed-in learner's own record.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { parseLearningOverview, type LearningOverview } from "@/domain/learner-dashboard";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P4-04): use `supabase` directly once the types include it.
const db = supabase as unknown as SupabaseClient;

export async function loadLearningOverview(): Promise<LearningOverview | null> {
  if (isDemo()) return demo.myLearningOverview();
  const { data, error } = await db.rpc("my_learning_overview");
  if (error) throw error;
  return parseLearningOverview(data);
}
