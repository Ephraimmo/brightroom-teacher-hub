/**
 * A parent's pause and restore of one child's access (P9-07 and P9-08,
 * db/pending/P9-07-learner-suspension.sql and P9-08-learner-reactivation.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import type { SuspensionSource } from "@/domain/learner-suspensions";
import type { LearnerAccessView, SuspensionHistoryEntry } from "@/domain/parent-suspension";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P9-07): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

function toAccess(r: Row | undefined): LearnerAccessView {
  return {
    scope: (r?.["scope"] as LearnerAccessView["scope"] | undefined) ?? "none",
    subscribed: Boolean(r?.["subscribed"]),
    suspended: Boolean(r?.["suspended"]),
    suspendedBy: ((r?.["suspended_by"] as string[] | null) ?? []) as SuspensionSource[],
  };
}

export async function getLearnerAccess(learnerId: string): Promise<LearnerAccessView> {
  if (isDemo()) return demo.getLearnerAccess(learnerId);
  const { data, error } = await db.rpc("learner_access", { p_learner_id: learnerId });
  if (error) throw error;
  return toAccess(((data as Row[] | null) ?? [])[0]);
}

/** Pause this one child's access. Returns the suspension id. */
export async function suspendMyChild(learnerId: string, reason: string): Promise<string> {
  if (isDemo()) return demo.suspendMyChild(learnerId, reason);
  const { data, error } = await db.rpc("suspend_my_child", {
    p_learner_id: learnerId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return String(data);
}

/** Lift the parent's own pause. Returns the access that results. */
export async function reactivateMyChild(
  learnerId: string,
  note: string,
): Promise<LearnerAccessView> {
  if (isDemo()) return demo.reactivateMyChild(learnerId, note);
  const { data, error } = await db.rpc("reactivate_my_child", {
    p_learner_id: learnerId,
    p_note: note.trim() || null,
  });
  if (error) throw error;
  return toAccess(((data as Row[] | null) ?? [])[0]);
}

export async function listSuspensionHistory(learnerId: string): Promise<SuspensionHistoryEntry[]> {
  if (isDemo()) return demo.listSuspensionHistory(learnerId);
  const { data, error } = await db.rpc("learner_suspension_history", { p_learner_id: learnerId });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    source: String(r["source"]) as SuspensionSource,
    mine: Boolean(r["mine"]),
    reason: str(r["reason"]),
    startsAt: String(r["starts_at"]),
    liftedAt: str(r["lifted_at"]),
    liftNote: str(r["lift_note"]),
    open: Boolean(r["open"]),
  }));
}
