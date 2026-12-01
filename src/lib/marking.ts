/**
 * Marking calls (P7-03, db/pending/P7-03-marking.sql). The database decides
 * who may mark, and only ever returns released results to learners and parents.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { RubricRow } from "@/domain/marking";
import type { SubmissionStatus } from "@/domain/submissions";
import type { AttachedFile } from "@/lib/assignments";
import { toFiles } from "@/lib/submissions";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P7-03): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface Mark {
  score: number | null;
  rubricScores: number[] | null;
  comment: string;
  returned: boolean;
  releasedAt: string | null;
}

export interface MarkingLearner {
  learnerId: string;
  name: string;
  learnerNumber: string;
  className: string;
  submissionId: string | null;
  status: SubmissionStatus | null;
  version: number;
  submittedAt: string | null;
  late: boolean;
  text: string;
  files: AttachedFile[];
  canMark: boolean;
  mark: Mark | null;
}

export interface Marking {
  assignmentId: string;
  title: string;
  maxMarks: number | null;
  rubric: RubricRow[];
  dueAt: string;
  learners: MarkingLearner[];
}

export interface Result {
  assignmentId: string;
  title: string;
  subjectName: string;
  maxMarks: number | null;
  rubric: RubricRow[];
  version: number;
  score: number | null;
  rubricScores: number[] | null;
  comment: string;
  returned: boolean;
  releasedAt: string;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function loadMarking(assignmentId: string): Promise<Marking> {
  if (isDemo()) return demo.loadMarking(assignmentId);
  const { data, error } = await db.rpc("assignment_marking", { p_assignment_id: assignmentId });
  if (error) throw error;
  const d = data as Row;
  return {
    assignmentId: String(d["assignment_id"]),
    title: String(d["title"]),
    maxMarks: num(d["max_marks"]),
    rubric: (d["rubric"] as RubricRow[] | null) ?? [],
    dueAt: String(d["due_at"]),
    learners: ((d["learners"] as Row[] | null) ?? []).map((l) => {
      const m = l["mark"] as Row | null;
      return {
        learnerId: String(l["learner_id"]),
        name: String(l["name"]),
        learnerNumber: String(l["learner_number"]),
        className: String(l["class_name"]),
        submissionId: (l["submission_id"] as string | null) ?? null,
        status: (l["status"] as SubmissionStatus | null) ?? null,
        version: Number(l["version"] ?? 0),
        submittedAt: (l["submitted_at"] as string | null) ?? null,
        late: Boolean(l["late"]),
        text: String(l["text"] ?? ""),
        files: toFiles(l["files"]),
        canMark: Boolean(l["can_mark"]),
        mark: m
          ? {
              score: num(m["score"]),
              rubricScores: (m["rubric_scores"] as number[] | null) ?? null,
              comment: String(m["comment"] ?? ""),
              returned: Boolean(m["returned"]),
              releasedAt: (m["released_at"] as string | null) ?? null,
            }
          : null,
      };
    }),
  };
}

export async function setRubric(assignmentId: string, rubric: RubricRow[]): Promise<void> {
  if (isDemo()) return demo.setRubric(assignmentId, rubric);
  const { error } = await db.rpc("set_assignment_rubric", {
    p_assignment_id: assignmentId,
    p_rubric: rubric,
  });
  if (error) throw error;
}

export async function saveMark(
  submissionId: string,
  score: number | null,
  rubricScores: number[] | null,
  comment: string,
): Promise<void> {
  if (isDemo()) return demo.saveMark(submissionId, score, rubricScores, comment);
  const { error } = await db.rpc("save_mark", {
    p_submission_id: submissionId,
    p_score: score,
    p_rubric_scores: rubricScores,
    p_comment: comment,
  });
  if (error) throw error;
}

export async function releaseMark(submissionId: string): Promise<boolean> {
  if (isDemo()) return demo.releaseMark(submissionId);
  const { data, error } = await db.rpc("release_mark", { p_submission_id: submissionId });
  if (error) throw error;
  return data === true;
}

/** Release every saved mark of an assignment. Returns how many. */
export async function releaseAllMarks(assignmentId: string): Promise<number> {
  if (isDemo()) return demo.releaseAllMarks(assignmentId);
  const { data, error } = await db.rpc("release_assignment_marks", {
    p_assignment_id: assignmentId,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function returnSubmission(submissionId: string, comment: string): Promise<void> {
  if (isDemo()) return demo.returnSubmission(submissionId, comment);
  const { error } = await db.rpc("return_submission", {
    p_submission_id: submissionId,
    p_comment: comment.trim(),
  });
  if (error) throw error;
}

/** Released results for the signed-in learner, or for a parent's child. */
export async function learnerResults(learnerId: string): Promise<Result[]> {
  if (isDemo()) return demo.learnerResults(learnerId);
  const { data, error } = await db.rpc("learner_results", { p_learner_id: learnerId });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    assignmentId: String(r["assignment_id"]),
    title: String(r["title"]),
    subjectName: String(r["subject_name"]),
    maxMarks: num(r["max_marks"]),
    rubric: (r["rubric"] as RubricRow[] | null) ?? [],
    version: Number(r["version"]),
    score: num(r["score"]),
    rubricScores: (r["rubric_scores"] as number[] | null) ?? null,
    comment: String(r["comment"] ?? ""),
    returned: Boolean(r["returned"]),
    releasedAt: String(r["released_at"]),
  }));
}
