/**
 * A learner's released test and exam results (P8-08,
 * db/pending/P8-08-exam-results.sql), for the learner and linked parents.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { AssessmentKind } from "@/domain/assessments";
import type { ExamAnswer } from "@/domain/exams";
import type { QuestionBody, QuestionType } from "@/domain/questions";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P8-08): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface ResultQuestion {
  number: number;
  type: QuestionType;
  prompt: string;
  marks: number;
  body: QuestionBody;
  answer: ExamAnswer | null;
  awarded: number | null;
  feedback: string | null;
}

export interface ExamResult {
  attemptId: string;
  title: string;
  kind: AssessmentKind;
  subjectName: string;
  submittedAt: string;
  totalMarks: number;
  /** False until released; the fields below are then null. */
  visible: boolean;
  releasedAt: string | null;
  score: number | null;
  percent: number | null;
  level: number | null;
  feedback: string | null;
  questions: ResultQuestion[] | null;
}

export interface ExamResults {
  learnerName: string;
  results: ExamResult[];
}

export const examResultsKey = (learnerId: string | null) => ["exam-results", learnerId] as const;

const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Null learnerId: the signed-in learner. Otherwise a linked parent's child. */
export async function learnerExamResults(learnerId: string | null): Promise<ExamResults> {
  if (isDemo()) return demo.learnerExamResults(learnerId);
  const { data, error } = await db.rpc("learner_exam_results", { p_learner_id: learnerId });
  if (error) throw error;
  const r = data as Record<string, unknown>;
  return {
    learnerName: String(r["learner_name"] ?? ""),
    results: ((r["results"] as Record<string, unknown>[] | null) ?? []).map((x) => ({
      attemptId: String(x["attempt_id"]),
      title: String(x["title"] ?? ""),
      kind: x["kind"] as AssessmentKind,
      subjectName: String(x["subject_name"] ?? ""),
      submittedAt: String(x["submitted_at"]),
      totalMarks: Number(x["total_marks"] ?? 0),
      visible: Boolean(x["visible"]),
      releasedAt: (x["released_at"] as string | null) ?? null,
      score: numOrNull(x["score"]),
      percent: numOrNull(x["percent"]),
      level: numOrNull(x["level"]),
      feedback: (x["feedback"] as string | null) ?? null,
      questions: x["questions"]
        ? (x["questions"] as Record<string, unknown>[]).map((q) => ({
            number: Number(q["number"]),
            type: q["type"] as QuestionType,
            prompt: String(q["prompt"]),
            marks: Number(q["marks"]),
            body: q["body"] as QuestionBody,
            answer: (q["answer"] as ExamAnswer | null) ?? null,
            awarded: numOrNull(q["awarded"]),
            feedback: (q["feedback"] as string | null) ?? null,
          }))
        : null,
    })),
  };
}
