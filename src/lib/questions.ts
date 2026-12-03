/**
 * Question bank calls (P8-01, db/pending/P8-01-question-bank.sql). The
 * database decides who may read, add and change questions.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  bodyFromForm,
  type Difficulty,
  type QuestionBody,
  type QuestionForm,
  type QuestionType,
} from "@/domain/questions";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P8-01): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface Question {
  id: string;
  gradeCode: string;
  gradeLabel: string;
  subjectCode: string;
  subjectName: string;
  topic: string;
  difficulty: Difficulty;
  type: QuestionType;
  prompt: string;
  marks: number;
  body: QuestionBody;
  archived: boolean;
  canEdit: boolean;
  mine: boolean;
  author: string;
}

export interface QuestionFilter {
  query: string;
  gradeCode: string;
  subjectCode: string;
  difficulty: Difficulty | "";
  type: QuestionType | "";
  archived: boolean;
}

export const EMPTY_QUESTION_FILTER: QuestionFilter = {
  query: "",
  gradeCode: "",
  subjectCode: "",
  difficulty: "",
  type: "",
  archived: false,
};

export async function listQuestions(
  institutionId: string,
  filter: QuestionFilter,
): Promise<Question[]> {
  if (isDemo()) return demo.listQuestions(institutionId, filter);
  const { data, error } = await db.rpc("school_questions", {
    p_institution_id: institutionId,
    p_query: filter.query.trim() || null,
    p_grade: filter.gradeCode || null,
    p_subject: filter.subjectCode || null,
    p_difficulty: filter.difficulty || null,
    p_type: filter.type || null,
    p_archived: filter.archived,
  });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    gradeCode: String(r["grade_code"]),
    gradeLabel: String(r["grade_label"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    topic: String(r["topic"] ?? ""),
    difficulty: r["difficulty"] as Difficulty,
    type: r["type"] as QuestionType,
    prompt: String(r["prompt"]),
    marks: Number(r["marks"]),
    body: r["body"] as QuestionBody,
    archived: Boolean(r["archived"]),
    canEdit: Boolean(r["can_edit"]),
    mine: Boolean(r["mine"]),
    author: String(r["author"] ?? ""),
  }));
}

/** Create (id null) or change a question. */
export async function saveQuestion(
  institutionId: string,
  id: string | null,
  form: QuestionForm,
): Promise<string> {
  if (isDemo()) return demo.saveQuestion(institutionId, id, form);
  const { data, error } = await db.rpc("save_question", {
    p_question_id: id,
    p_institution_id: institutionId,
    p_grade_code: form.gradeCode,
    p_subject_code: form.subjectCode,
    p_topic: form.topic.trim(),
    p_difficulty: form.difficulty,
    p_type: form.type,
    p_prompt: form.prompt.trim(),
    p_marks: Number(form.marks),
    p_body: bodyFromForm(form),
  });
  if (error) throw error;
  return String(data);
}

export async function setQuestionArchived(id: string, archived: boolean): Promise<boolean> {
  if (isDemo()) return demo.setQuestionArchived(id, archived);
  const { data, error } = await db.rpc("set_question_archived", {
    p_question_id: id,
    p_archived: archived,
  });
  if (error) throw error;
  return data === true;
}
