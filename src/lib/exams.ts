/**
 * Sitting a test (P8-04, db/pending/P8-04-exam-attempts.sql). The server
 * sets start, deadline, save and hand-in times.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ExamAnswer, ExamPaper, PaperQuestion } from "@/domain/exams";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P8-04): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export const paperKey = (attemptId: string) => ["exam-paper", attemptId] as const;

/** Start or resume; returns the attempt id. */
export async function startAttempt(sittingId: string): Promise<string> {
  if (isDemo()) return demo.startAttempt(sittingId);
  const { data, error } = await db.rpc("start_attempt", { p_sitting_id: sittingId });
  if (error) throw error;
  return String(data);
}

export async function attemptPaper(attemptId: string): Promise<ExamPaper> {
  if (isDemo()) return demo.attemptPaper(attemptId);
  const { data, error } = await db.rpc("attempt_paper", { p_attempt_id: attemptId });
  if (error) throw error;
  const r = data as Record<string, unknown>;
  const a = r["attempt"] as Record<string, unknown>;
  return {
    attempt: {
      id: String(a["id"]),
      sittingId: String(a["sitting_id"]),
      startedAt: String(a["started_at"]),
      deadlineAt: String(a["deadline_at"]),
      submittedAt: (a["submitted_at"] as string | null) ?? null,
      lastSavedAt: (a["last_saved_at"] as string | null) ?? null,
      serverNow: String(a["server_now"]),
      title: String(a["title"] ?? ""),
      instructions: String(a["instructions"] ?? ""),
      totalMarks: Number(a["total_marks"] ?? 0),
      allowBack: a["allow_back"] !== false,
    },
    questions: (r["questions"] as PaperQuestion[] | null) ?? [],
    answers: (r["answers"] as Record<string, ExamAnswer> | null) ?? {},
    seqs: (r["seqs"] as Record<string, number> | null) ?? {},
  };
}

export interface SaveResult {
  /** The server's save time. */
  savedAt: string;
  /** Questions the server took (older sequence numbers are skipped). */
  taken: string[];
}

/** Save changed answers under sequence number `seq` (P8-05). */
export async function saveAnswers(
  attemptId: string,
  answers: Record<string, ExamAnswer>,
  seq: number,
): Promise<SaveResult> {
  if (isDemo()) return demo.saveAnswers(attemptId, answers, seq);
  const { data, error } = await db.rpc("save_answers", {
    p_attempt_id: attemptId,
    p_answers: answers,
    p_seq: seq,
  });
  if (error) throw error;
  const r = data as Record<string, unknown>;
  return { savedAt: String(r["saved_at"]), taken: (r["taken"] as string[] | null) ?? [] };
}

/** Hand in; returns the server's hand-in time. */
export async function submitAttempt(attemptId: string): Promise<string> {
  if (isDemo()) return demo.submitAttempt(attemptId);
  const { data, error } = await db.rpc("submit_attempt", { p_attempt_id: attemptId });
  if (error) throw error;
  return String(data);
}
