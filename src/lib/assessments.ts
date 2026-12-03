/**
 * Test and exam calls (P8-02, db/pending/P8-02-assessments.sql). The database
 * decides who may build, publish and see assessments.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  AssessmentForm,
  AssessmentKind,
  AssessmentRules,
  AssessmentStatus,
} from "@/domain/assessments";
import type { QuestionBody, QuestionType } from "@/domain/questions";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P8-02): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface AssessmentQuestion {
  id: string;
  sourceQuestionId: string | null;
  type: QuestionType;
  prompt: string;
  marks: number;
  body: QuestionBody;
}

export interface Assessment {
  id: string;
  gradeCode: string;
  gradeLabel: string;
  subjectCode: string;
  subjectName: string;
  kind: AssessmentKind;
  title: string;
  instructions: string;
  durationMinutes: number;
  rules: AssessmentRules;
  status: AssessmentStatus;
  version: number;
  publishedAt: string | null;
  canManage: boolean;
  author: string;
  questionCount: number;
  totalMarks: number;
  questions: AssessmentQuestion[];
}

export const assessmentsKey = (institutionId: string) => ["assessments", institutionId] as const;

export function toAssessment(r: Record<string, unknown>): Assessment {
  return {
    id: String(r["id"]),
    gradeCode: String(r["grade_code"]),
    gradeLabel: String(r["grade_label"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    kind: r["kind"] as AssessmentKind,
    title: String(r["title"]),
    instructions: String(r["instructions"] ?? ""),
    durationMinutes: Number(r["duration_minutes"]),
    rules: (r["rules"] as AssessmentRules | null) ?? {},
    status: r["status"] as AssessmentStatus,
    version: Number(r["version"] ?? 0),
    publishedAt: (r["published_at"] as string | null) ?? null,
    canManage: Boolean(r["can_manage"]),
    author: String(r["author"] ?? ""),
    questionCount: Number(r["question_count"] ?? 0),
    totalMarks: Number(r["total_marks"] ?? 0),
    questions: ((r["questions"] as Record<string, unknown>[] | null) ?? []).map((q) => ({
      id: String(q["id"]),
      sourceQuestionId: (q["source_question_id"] as string | null) ?? null,
      type: q["type"] as QuestionType,
      prompt: String(q["prompt"]),
      marks: Number(q["marks"]),
      body: q["body"] as QuestionBody,
    })),
  };
}

export async function listAssessments(institutionId: string): Promise<Assessment[]> {
  if (isDemo()) return demo.listAssessments(institutionId);
  const { data, error } = await db.rpc("school_assessments", { p_institution_id: institutionId });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map(toAssessment);
}

/** Create (id null) or change a draft's settings. */
export async function saveAssessment(
  institutionId: string,
  id: string | null,
  form: AssessmentForm,
): Promise<string> {
  if (isDemo()) return demo.saveAssessment(institutionId, id, form);
  const { data, error } = await db.rpc("save_assessment", {
    p_assessment_id: id,
    p_institution_id: institutionId,
    p_grade_code: form.gradeCode,
    p_subject_code: form.subjectCode,
    p_kind: form.kind,
    p_title: form.title.trim(),
    p_instructions: form.instructions,
    p_duration_minutes: Number(form.duration),
    p_rules: form.rules,
  });
  if (error) throw error;
  return String(data);
}

/** The draft's questions, in order, as bank question ids. */
export async function setAssessmentQuestions(id: string, questionIds: string[]): Promise<number> {
  if (isDemo()) return demo.setAssessmentQuestions(id, questionIds);
  const { data, error } = await db.rpc("set_assessment_questions", {
    p_assessment_id: id,
    p_question_ids: questionIds,
  });
  if (error) throw error;
  return Number(data);
}

/** Freezes the next version; returns its number. */
export async function publishAssessment(id: string): Promise<number> {
  if (isDemo()) return demo.publishAssessment(id);
  const { data, error } = await db.rpc("publish_assessment", { p_assessment_id: id });
  if (error) throw error;
  return Number(data);
}

/** "draft" reopens a published assessment; "archived" files it away. */
export async function setAssessmentStatus(
  id: string,
  status: Exclude<AssessmentStatus, "published">,
): Promise<boolean> {
  if (isDemo()) return demo.setAssessmentStatus(id, status);
  const { data, error } = await db.rpc("set_assessment_status", {
    p_assessment_id: id,
    p_status: status,
  });
  if (error) throw error;
  return data === true;
}
