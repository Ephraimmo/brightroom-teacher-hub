/**
 * Question papers (P5-05, db/pending/P5-05-question-papers.sql). The originals
 * are uploaded through P5-02 and never changed.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { PaperForm } from "@/domain/question-papers";
import { splitTarget } from "@/domain/resources";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";
import { uploadLearningFile } from "@/lib/files";
import type { ResourceFile } from "@/lib/resources";

// Not in the generated types until Lovable applies the SQL.
// TODO(P5-05): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface QuestionPaper {
  id: string;
  title: string;
  gradeCode: string;
  gradeLabel: string;
  subjectCode: string;
  subjectName: string;
  examYear: number | null;
  paperLabel: string | null;
  source: string | null;
  pageCount: number | null;
  archived: boolean;
  ownerName: string;
  canEdit: boolean;
  /** The originals, in page order. */
  files: ResourceFile[];
  createdAt: string;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function listQuestionPapers(
  institutionId: string,
  query: string,
  archived: boolean,
): Promise<QuestionPaper[]> {
  if (isDemo()) return demo.listQuestionPapers(institutionId, query, archived);
  const { data, error } = await db.rpc("school_question_papers", {
    p_institution_id: institutionId,
    p_query: query.trim() || null,
    p_archived: archived,
  });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    title: String(r["title"]),
    gradeCode: String(r["grade_code"]),
    gradeLabel: String(r["grade_label"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    examYear: num(r["exam_year"]),
    paperLabel: str(r["paper_label"]),
    source: str(r["source"]),
    pageCount: num(r["page_count"]),
    archived: r["archived"] === true,
    ownerName: String(r["owner_name"]),
    canEdit: r["can_edit"] === true,
    files: ((r["files"] as Row[] | null) ?? []).map((f) => ({
      path: String(f["path"]),
      name: String(f["name"]),
      type: String(f["type"]),
      size: Number(f["size"] ?? 0),
      blocked: f["blocked"] === true,
    })),
    createdAt: String(r["created_at"]),
  }));
}

/**
 * Upload the originals in page order, then create the paper around them.
 * `onProgress` reports how many files are up.
 */
export async function importQuestionPaper(
  institutionId: string,
  form: PaperForm,
  files: readonly File[],
  pageCount: number | null,
  onProgress?: (uploaded: number) => void,
): Promise<string> {
  const ids: string[] = [];
  for (const file of files) {
    ids.push((await uploadLearningFile(institutionId, file)).id);
    onProgress?.(ids.length);
  }
  const target = splitTarget(form.target);
  const year = form.examYear.trim() ? Number(form.examYear.trim()) : null;
  if (isDemo()) return demo.createQuestionPaper(institutionId, form, ids, pageCount);
  const { data, error } = await db.rpc("create_question_paper", {
    p_institution_id: institutionId,
    p_title: form.title.trim(),
    p_grade: target?.gradeCode ?? null,
    p_subject: target?.subjectCode ?? null,
    p_exam_year: year,
    p_paper_label: form.paperLabel.trim() || null,
    p_source: form.source.trim() || null,
    p_file_ids: ids,
    p_page_count: pageCount,
  });
  if (error) throw error;
  return String(data);
}

export async function updateQuestionPaper(
  id: string,
  form: PaperForm,
  archived: boolean,
): Promise<void> {
  if (isDemo()) return demo.updateQuestionPaper(id, form, archived);
  const { error } = await db.rpc("update_question_paper", {
    p_id: id,
    p_title: form.title.trim(),
    p_exam_year: form.examYear.trim() ? Number(form.examYear.trim()) : null,
    p_paper_label: form.paperLabel.trim() || null,
    p_source: form.source.trim() || null,
    p_archived: archived,
  });
  if (error) throw error;
}

/** The number of pages in a PDF, or null if it can't be read. */
export async function pdfPageCount(file: File): Promise<number | null> {
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return null;
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await task.promise;
    const pages = doc.numPages;
    await task.destroy();
    return pages;
  } catch {
    return null;
  }
}
