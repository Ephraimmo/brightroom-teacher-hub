/**
 * Learning files (P5-02, db/pending/P5-02-file-storage.sql): upload in three
 * steps (ask, upload, confirm), attach to a resource, and open with a link
 * that lasts 5 minutes. The server decides who may do each step: the database
 * and storage policy on Supabase, the `rpc` Cloud Function on Firebase, which
 * hands out signed upload and download links (functions/src/rpc/storage.ts).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { usesFirebase } from "@/config/backend";
import { contentMatchesType, fileProblem, fileTypeFor, safeFileName } from "@/domain/files";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";
import { rpc, rpcOrThrow } from "@/lib/rpc";

// Supabase Storage (not in the generated types until Lovable applies the SQL).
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

/** Where begin_file_upload() (or a submission's equivalent) said to put the bytes. */
export interface UploadSlot {
  id: string;
  storage_path: string;
  /** Firebase only: the signed PUT link and the headers it was signed with. */
  upload_url?: string;
  upload_headers?: Record<string, string>;
}

/** Stores the file's bytes in the slot the server gave out (either backend). */
export async function putFileInSlot(slot: UploadSlot, file: File, type: string): Promise<void> {
  if (usesFirebase()) {
    if (!slot.upload_url) throw new Error("No upload link was given");
    const res = await fetch(slot.upload_url, {
      method: "PUT",
      headers: slot.upload_headers ?? { "Content-Type": type },
      body: file,
    });
    if (!res.ok) throw Object.assign(new Error("The upload failed"), { code: "LBRF4" });
    return;
  }
  const uploaded = await db.storage
    .from(LEARNING_FILES_BUCKET)
    .upload(slot.storage_path, file, { contentType: type, upsert: false });
  if (uploaded.error) throw uploaded.error;
}

/** Removes the bytes of an upload that wasn't confirmed (Firebase: the server already did). */
export async function removeUnfinishedUpload(slot: UploadSlot): Promise<void> {
  if (usesFirebase()) return;
  await db.storage.from(LEARNING_FILES_BUCKET).remove([slot.storage_path]);
}

export async function uploadLearningFile(institutionId: string, file: File): Promise<UploadedFile> {
  const { name, type } = await checkFile(file);
  if (isDemo()) return demo.uploadLearningFile(institutionId, file, name, type);

  const begun = await rpc<UploadSlot[]>("begin_file_upload", {
    p_institution_id: institutionId,
    p_file_name: name,
    p_mime_type: type,
    p_size_bytes: file.size,
  });
  if (begun.error) throw begun.error;
  const slot = (begun.data ?? [])[0];
  if (!slot) throw new Error("No upload slot was given");

  await putFileInSlot(slot, file, type);

  const finished = await rpc("finish_file_upload", { p_upload_id: slot.id });
  if (finished.error) {
    // Don't leave a half-finished upload behind.
    await removeUnfinishedUpload(slot);
    throw finished.error;
  }
  return { id: slot.id, name, type, size: file.size };
}

/** Attach a ready file to a resource, or take it off (null). */
export async function setResourceFile(resourceId: string, fileId: string | null): Promise<void> {
  if (isDemo()) return demo.setResourceFile(resourceId, fileId);
  const { error } = await rpc("set_resource_file", {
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
  if (usesFirebase()) {
    // The server checks the person may read it, then signs a 5-minute link.
    const url = await rpcOrThrow<string>("learning_file_link", {
      p_path: path,
      p_download_as: downloadAs ?? null,
    });
    if (!url) throw Object.assign(new Error("File not found"), { code: "LBR03" });
    return url;
  }
  const { data, error } = await db.storage
    .from(LEARNING_FILES_BUCKET)
    .createSignedUrl(path, FILE_LINK_SECONDS, downloadAs ? { download: downloadAs } : {});
  if (error) throw error;
  return data.signedUrl;
}
