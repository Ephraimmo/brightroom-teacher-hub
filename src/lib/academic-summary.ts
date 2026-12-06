/**
 * Parent academic summary (tracker P9-09): this week for one child, from the
 * child_academic_summary Cloud Function operation. The server checks that the
 * caller is the child or a linked parent. The weekly email and the alerts are
 * sent by scheduled functions, not from here.
 */
import { parseWeekSummary, type WeekSummary } from "@/domain/academic-summary";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { rpc } from "@/lib/rpc";

const db = { rpc };

/** Null before the server operation is deployed. Demo mode builds it from the demo data. */
export async function childWeekSummary(learnerId: string): Promise<WeekSummary | null> {
  if (isDemo()) return parseWeekSummary(await demo.childWeekSummary(learnerId));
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
