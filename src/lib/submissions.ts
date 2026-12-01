/**
 * Submission calls (P7-02, db/pending/P7-02-submissions.sql). The database
 * decides who may hand in what, and who may open a learner's files.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { SubmissionStatus } from "@/domain/submissions";
import type { AttachedFile } from "@/lib/assignments";
import { checkFile, LEARNING_FILES_BUCKET, type UploadedFile } from "@/lib/files";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P7-02): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface SubmissionVersion {
  version: number;
  submittedAt: string;
  late: boolean;
  text: string;
  files: AttachedFile[];
}

export interface MySubmission {
  assignmentId: string;
  status: SubmissionStatus;
  version: number;
  submittedAt: string | null;
  late: boolean;
  open: boolean;
  draftText: string;
  draftFiles: AttachedFile[];
  versions: SubmissionVersion[];
}

type Row = Record<string, unknown>;
export const toFiles = (v: unknown): AttachedFile[] =>
  ((v as Row[] | null) ?? []).map((f) => ({
    id: String(f["id"]),
    path: String(f["path"]),
    name: String(f["name"]),
    type: String(f["type"]),
    size: Number(f["size"] ?? 0),
    blocked: Boolean(f["blocked"]),
  }));

export async function listMySubmissions(): Promise<MySubmission[]> {
  if (isDemo()) return demo.listMySubmissions();
  const { data, error } = await db.rpc("my_submissions");
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    assignmentId: String(r["assignment_id"]),
    status: r["status"] as SubmissionStatus,
    version: Number(r["version"] ?? 0),
    submittedAt: (r["submitted_at"] as string | null) ?? null,
    late: Boolean(r["late"]),
    open: Boolean(r["open"]),
    draftText: String(r["draft_text"] ?? ""),
    draftFiles: toFiles(r["draft_files"]),
    versions: ((r["versions"] as Row[] | null) ?? []).map((v) => ({
      version: Number(v["version"]),
      submittedAt: String(v["submitted_at"]),
      late: Boolean(v["late"]),
      text: String(v["text"] ?? ""),
      files: toFiles(v["files"]),
    })),
  }));
}

/** Upload a file or photo as part of an answer: ask, upload, confirm. */
export async function uploadSubmissionFile(
  assignmentId: string,
  file: File,
): Promise<UploadedFile> {
  const { name, type } = await checkFile(file);
  if (isDemo()) return demo.uploadSubmissionFile(assignmentId, file, name, type);
  const begun = await db.rpc("begin_submission_upload", {
    p_assignment_id: assignmentId,
    p_file_name: name,
    p_mime_type: type,
    p_size_bytes: file.size,
  });
  if (begun.error) throw begun.error;
  const row = ((begun.data as { id: string; storage_path: string }[] | null) ?? [])[0];
  if (!row) throw new Error("No upload slot was given");
  const bucket = db.storage.from(LEARNING_FILES_BUCKET);
  const uploaded = await bucket.upload(row.storage_path, file, {
    contentType: type,
    upsert: false,
  });
  if (uploaded.error) throw uploaded.error;
  const finished = await db.rpc("finish_submission_upload", { p_upload_id: row.id });
  if (finished.error) {
    await bucket.remove([row.storage_path]);
    throw finished.error;
  }
  return { id: row.id, name, type, size: file.size };
}

export async function saveSubmissionDraft(
  assignmentId: string,
  text: string,
  fileIds: string[],
): Promise<void> {
  if (isDemo()) return demo.saveSubmissionDraft(assignmentId, text, fileIds);
  const { error } = await db.rpc("save_submission_draft", {
    p_assignment_id: assignmentId,
    p_text: text,
    p_file_ids: fileIds,
  });
  if (error) throw error;
}

/** Hand in. Returns the version number. */
export async function submitAssignment(
  assignmentId: string,
  text: string,
  fileIds: string[],
): Promise<number> {
  if (isDemo()) return demo.submitAssignment(assignmentId, text, fileIds);
  const { data, error } = await db.rpc("submit_assignment", {
    p_assignment_id: assignmentId,
    p_text: text,
    p_file_ids: fileIds,
  });
  if (error) throw error;
  return Number(data);
}
