/**
 * Learner dashboard data (P4-04, db/pending/P4-04-learner-dashboard.sql). The
 * database only returns the signed-in learner's own record.
 */
import { parseLearningOverview, type LearningOverview } from "@/domain/learner-dashboard";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { rpc } from "@/lib/rpc";

// Supabase or the Firebase rpc function, by VITE_DATA_BACKEND (docs/plan/13).
const db = { rpc };

export async function loadLearningOverview(): Promise<LearningOverview | null> {
  if (isDemo()) return demo.myLearningOverview();
  const { data, error } = await db.rpc("my_learning_overview");
  if (error) throw error;
  return parseLearningOverview(data);
}
