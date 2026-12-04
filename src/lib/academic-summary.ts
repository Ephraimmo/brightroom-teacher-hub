/**
 * Parent academic summary (tracker P9-09): this week for one child, from the
 * child_academic_summary Cloud Function operation. The server checks that the
 * caller is the child or a linked parent. The weekly email and the alerts are
 * sent by scheduled functions, not from here.
 */
import { parseWeekSummary, type WeekSummary } from "@/domain/academic-summary";
import { isDemo } from "@/demo/demo-session";
import { rpc } from "@/lib/rpc";

const db = { rpc };

/** Null before the server operation is deployed, and in demo mode. */
export async function childWeekSummary(learnerId: string): Promise<WeekSummary | null> {
  if (isDemo()) return null;
  const { data, error } = await db.rpc("child_academic_summary", {
    p_learner_id: learnerId,
    p_days: 7,
  });
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  return parseWeekSummary(data);
}
