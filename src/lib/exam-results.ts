/**
 * Marks for a sitting (P8-06, db/pending/P8-06-auto-marking.sql).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P8-06): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface SittingResult {
  learnerId: string;
  name: string;
  attemptId: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  submitReason: "learner" | "time_up" | null;
  totalMarks: number;
  /** Null until marked. */
  score: number | null;
  /** Answers waiting for a teacher. */
  toReview: number;
}

export const sittingResultsKey = (sittingId: string) => ["sitting-results", sittingId] as const;

/** Closes time-up attempts and marks anything unmarked; then lists results. */
export async function sittingResults(sittingId: string): Promise<SittingResult[]> {
  if (isDemo()) return demo.sittingResults(sittingId);
  const marked = await db.rpc("mark_sitting", { p_sitting_id: sittingId });
  if (marked.error) throw marked.error;
  const { data, error } = await db.rpc("sitting_results", { p_sitting_id: sittingId });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    learnerId: String(r["learner_id"]),
    name: String(r["name"]),
    attemptId: (r["attempt_id"] as string | null) ?? null,
    startedAt: (r["started_at"] as string | null) ?? null,
    submittedAt: (r["submitted_at"] as string | null) ?? null,
    submitReason: (r["submit_reason"] as SittingResult["submitReason"]) ?? null,
    totalMarks: Number(r["total_marks"] ?? 0),
    score: r["score"] === null || r["score"] === undefined ? null : Number(r["score"]),
    toReview: Number(r["to_review"] ?? 0),
  }));
}
