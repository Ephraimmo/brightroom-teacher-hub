/**
 * Learning files (P5-02, db/pending/P5-02-file-storage.sql): upload in three
 * steps (ask, upload, confirm), attach to a resource, and open with a link
 * that lasts 5 minutes. The database and the storage policy decide who may
 * do each step.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { contentMatchesType, fileProblem, fileTypeFor, safeFileName } from "@/domain/files";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P5-02): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export const LEARNING_FILES_BUCKET = "learning-files";
/** How long a download link works, in seconds. */
export const FILE_LINK_SECONDS = 5 * 60;

export interface UploadedFile {
  id: string;
  name: string;
  type: string;
  size: number;
}

/** A refusal made on this device, before anything was sent. */
export class FileCheckError extends Error {}

async function firstBytes(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, 16).arrayBuffer());
}

/** Checks a file on this device: type, size, name, and that its content matches its type. */
export async function checkFile(file: File): Promise<{ name: string; type: string }> {
  const problem = fileProblem(file);
  if (problem) throw new FileCheckError(problem);
  const type = fileTypeFor(file.name, file.type)!;
  if (!contentMatchesType(type, await firstBytes(file))) {
    throw new FileCheckError(
      "This file's contents don't match its type. It may be damaged or renamed, so it wasn't uploaded.",
    );
  }
  return { name: safeFileName(file.name), type };
}

export async function uploadLearningFile(institutionId: string, file: File): Promise<UploadedFile> {
  const { name, type } = await checkFile(file);
  if (isDemo()) return demo.uploadLearningFile(institutionId, file, name, type);

  const begun = await db.rpc("begin_file_upload", {
    p_institution_id: institutionId,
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

  const finished = await db.rpc("finish_file_upload", { p_upload_id: row.id });
  if (finished.error) {
    // Don't leave a half-finished upload behind.
    await bucket.remove([row.storage_path]);
    throw finished.error;
  }
  return { id: row.id, name, type, size: file.size };
}

/** Attach a ready file to a resource, or take it off (null). */
export async function setResourceFile(resourceId: string, fileId: string | null): Promise<void> {
  if (isDemo()) return demo.setResourceFile(resourceId, fileId);
  const { error } = await db.rpc("set_resource_file", {
    p_resource_id: resourceId,
    p_upload_id: fileId,
  });
  if (error) throw error;
}

/**
 * A link to open the file, working for 5 minutes, if the person may see it.
 * Pass `downloadAs` for a link that saves the file under that name.
 */
export async function learningFileLink(path: string, downloadAs?: string): Promise<string> {
  if (isDemo()) return demo.learningFileLink(path);
  const { data, error } = await db.storage
    .from(LEARNING_FILES_BUCKET)
    .createSignedUrl(path, FILE_LINK_SECONDS, downloadAs ? { download: downloadAs } : {});
  if (error) throw error;
  return data.signedUrl;
}
