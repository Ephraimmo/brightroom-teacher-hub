/**
 * Teacher marking, moderation and release (P8-07,
 * db/pending/P8-07-exam-marking.sql).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ExamAnswer } from "@/domain/exams";
import type { QuestionBody, QuestionType } from "@/domain/questions";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P8-07): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface MarkingQuestion {
  id: string;
  number: number;
  type: QuestionType;
  prompt: string;
  marks: number;
  body: QuestionBody;
  answer: ExamAnswer | null;
  autoMarks: number | null;
  manualMarks: number | null;
  needsReview: boolean;
  feedback: string | null;
}

export interface MarkChange {
  questionId: string;
  before: number | null;
  after: number | null;
  reason: string | null;
  moderation: boolean;
  at: string;
  by: string;
}

export interface AttemptMarking {
  attemptId: string;
  learnerName: string;
  submittedAt: string;
  submitReason: "learner" | "time_up" | null;
  feedback: string | null;
  released: boolean;
  questions: MarkingQuestion[];
  changes: MarkChange[];
}

export const attemptMarkingKey = (attemptId: string) => ["attempt-marking", attemptId] as const;
export const releaseKey = (sittingId: string) => ["sitting-release", sittingId] as const;

const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function attemptMarking(attemptId: string): Promise<AttemptMarking> {
  if (isDemo()) return demo.attemptMarking(attemptId);
  const { data, error } = await db.rpc("attempt_marking", { p_attempt_id: attemptId });
  if (error) throw error;
  const r = data as Record<string, unknown>;
  return {
    attemptId: String(r["attempt_id"]),
    learnerName: String(r["learner_name"] ?? ""),
    submittedAt: String(r["submitted_at"]),
    submitReason: (r["submit_reason"] as AttemptMarking["submitReason"]) ?? null,
    feedback: (r["feedback"] as string | null) ?? null,
    released: Boolean(r["released"]),
    questions: ((r["questions"] as Record<string, unknown>[] | null) ?? []).map((q) => ({
      id: String(q["id"]),
      number: Number(q["number"]),
      type: q["type"] as QuestionType,
      prompt: String(q["prompt"]),
      marks: Number(q["marks"]),
      body: q["body"] as QuestionBody,
      answer: (q["answer"] as ExamAnswer | null) ?? null,
      autoMarks: numOrNull(q["auto_marks"]),
      manualMarks: numOrNull(q["manual_marks"]),
      needsReview: Boolean(q["needs_review"]),
      feedback: (q["feedback"] as string | null) ?? null,
    })),
    changes: ((r["changes"] as Record<string, unknown>[] | null) ?? []).map((c) => ({
      questionId: String(c["question_id"]),
      before: numOrNull(c["before"]),
      after: numOrNull(c["after"]),
      reason: (c["reason"] as string | null) ?? null,
      moderation: Boolean(c["moderation"]),
      at: String(c["at"]),
      by: String(c["by"] ?? ""),
    })),
  };
}

/** The teacher's mark (null clears it, back to the automatic mark) and feedback. */
export async function setExamMark(
  attemptId: string,
  questionId: string,
  marks: number | null,
  feedback: string,
  reason: string,
): Promise<boolean> {
  if (isDemo()) return demo.setExamMark(attemptId, questionId, marks, feedback, reason);
  const { data, error } = await db.rpc("set_exam_mark", {
    p_attempt_id: attemptId,
    p_question_id: questionId,
    p_marks: marks,
    p_feedback: feedback,
    p_reason: reason || null,
  });
  if (error) throw error;
  return data === true;
}

export async function setAttemptFeedback(attemptId: string, feedback: string): Promise<boolean> {
  if (isDemo()) return demo.setAttemptFeedback(attemptId, feedback);
  const { data, error } = await db.rpc("set_attempt_feedback", {
    p_attempt_id: attemptId,
    p_feedback: feedback,
  });
  if (error) throw error;
  return data === true;
}

export async function sittingReleasedAt(sittingId: string): Promise<string | null> {
  if (isDemo()) return demo.sittingReleasedAt(sittingId);
  const { data, error } = await db.rpc("sitting_release_state", { p_sitting_id: sittingId });
  if (error) throw error;
  return ((data as Record<string, unknown> | null)?.["released_at"] as string | null) ?? null;
}

export async function setSittingRelease(sittingId: string, release: boolean): Promise<boolean> {
  if (isDemo()) return demo.setSittingRelease(sittingId, release);
  const { data, error } = await db.rpc("set_sitting_release", {
    p_sitting_id: sittingId,
    p_release: release,
  });
  if (error) throw error;
  return data === true;
}

export function markingError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRM1":
      return hint === "feedback"
        ? "Feedback is too long."
        : "Marks go from 0 to the question's total, in half marks.";
    case "LBRM2":
      return "Results are released: say why you're changing this mark.";
    case "LBRM3":
      return `${hint || "Some"} answer${hint === "1" ? "" : "s"} still need${hint === "1" ? "s" : ""} marking before release.`;
    case "LBR03":
      return "Only the class's subject teacher or a school admin can mark this.";
    case "PGRST202":
      return "Exam marking isn't switched on in the database yet.";
    default:
      return "That didn't save. Please try again.";
  }
}

/** A typed mark: "", "3", "2.5" or "2,5"; undefined when invalid. */
export function parseMark(text: string, max: number): number | null | undefined {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  if (!/^\d+(\.\d)?$/.test(t)) return undefined;
  const v = Number(t);
  return v <= max && v * 2 === Math.floor(v * 2) ? v : undefined;
}
