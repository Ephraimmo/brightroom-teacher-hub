/**
 * Homework progress (P7-04, db/pending/P7-04-homework-progress.sql). The
 * database decides whose progress each person sees.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { HomeworkState } from "@/domain/homework";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P7-04): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface HomeworkItem {
  assignmentId: string;
  title: string;
  subjectName: string;
  dueAt: string;
  state: HomeworkState;
  submittedAt: string | null;
  maxMarks: number | null;
  /** Only once the mark is released. */
  score: number | null;
}

export interface AssignmentProgress {
  assignmentId: string;
  title: string;
  dueAt: string;
  released: boolean;
  /** Handed in and not yet marked. */
  toMark: number;
  learners: { learnerId: string; name: string; state: HomeworkState }[];
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** A learner's homework, for the learner or a linked parent. Null before the database update. */
export async function learnerHomework(learnerId: string): Promise<HomeworkItem[] | null> {
  if (isDemo()) return demo.learnerHomework(learnerId);
  const { data, error } = await db.rpc("learner_homework", { p_learner_id: learnerId });
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    assignmentId: String(r["assignment_id"]),
    title: String(r["title"]),
    subjectName: String(r["subject_name"]),
    dueAt: String(r["due_at"]),
    state: r["state"] as HomeworkState,
    submittedAt: (r["submitted_at"] as string | null) ?? null,
    maxMarks: num(r["max_marks"]),
    score: num(r["score"]),
  }));
}

export async function teacherHomeworkProgress(): Promise<AssignmentProgress[] | null> {
  if (isDemo()) return demo.teacherHomeworkProgress();
  const { data, error } = await db.rpc("teacher_homework_progress");
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    assignmentId: String(r["assignment_id"]),
    title: String(r["title"]),
    dueAt: String(r["due_at"]),
    released: Boolean(r["released"]),
    toMark: Number(r["to_mark"] ?? 0),
    learners: ((r["learners"] as Row[] | null) ?? []).map((l) => ({
      learnerId: String(l["learner_id"]),
      name: String(l["name"]),
      state: l["state"] as HomeworkState,
    })),
  }));
}
