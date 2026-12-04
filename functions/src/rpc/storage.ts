/**
 * Learning files in Cloud Storage (stage F4; replaces the private Supabase
 * bucket "learning-files" of db/pending/P5-02-file-storage.sql).
 *
 * Objects live in the default bucket under learning-files/<storage_path>,
 * where storage_path is what the SQL used: <school>/<upload id>/<file name>.
 * storage.rules deny every direct read and write there. The app only gets:
 *   - an upload link (signed PUT, 15 minutes) for exactly one pending path,
 *     with the declared type and size enforced by the signature;
 *   - a download link (signed GET, 5 minutes) after a handler's permission check.
 *
 * Shared by F4 (resources, papers) and F6 (submissions). Not tested (developed only).
 *
 * Owner set-up: the Functions service account needs "Service Account Token
 * Creator" on itself to sign links, and the bucket needs a CORS rule allowing
 * PUT and GET from the site (docs/plan/13-firebase-migration.md, F4).
 */
import { getStorage } from "firebase-admin/storage";

import { trimmed } from "./core.js";
import { fail } from "./fail.js";

export const LEARNING_FILES_PREFIX = "learning-files/";
export const MAX_FILE_BYTES = 26_214_400;
/** How long a download link works, in seconds (as FILE_LINK_SECONDS in src/lib/files.ts). */
export const FILE_LINK_SECONDS = 5 * 60;
const UPLOAD_LINK_SECONDS = 15 * 60;

export const ALLOWED_FILE_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/png",
  "image/jpeg",
  "image/webp",
];

/** allowed_file_type() */
export const allowedFileType = (mime: unknown): mime is string =>
  typeof mime === "string" && ALLOWED_FILE_TYPES.includes(mime);

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]*$/;

/**
 * The checks begin_file_upload() made before giving out a path. Returns the
 * trimmed file name. LBRF1 type, LBRF2 size, LBRF3 name (HINTs as in the SQL).
 */
export function checkUploadRequest(
  fileName: unknown,
  mime: unknown,
  size: unknown,
): { name: string; mime: string; size: number } {
  if (!allowedFileType(mime)) fail("LBRF1", "File type not allowed", "type");
  if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > MAX_FILE_BYTES) {
    fail("LBRF2", "File too big or empty", "size");
  }
  const name = trimmed(fileName);
  if (name.length < 1 || name.length > 120 || !FILE_NAME.test(name) || name.includes("..")) {
    fail("LBRF3", "Invalid file name", "name");
  }
  return { name, mime, size };
}

const objectFor = (storagePath: string) =>
  getStorage()
    .bucket()
    .file(LEARNING_FILES_PREFIX + storagePath);

/**
 * A signed upload link for one pending path. The browser must PUT the file
 * with exactly these headers; the declared type and exact size are part of
 * the signature, so anything else is refused by Cloud Storage.
 */
export async function signedUploadUrl(
  storagePath: string,
  mime: string,
  size: number,
): Promise<{ url: string; headers: Record<string, string> }> {
  const headers = {
    "Content-Type": mime,
    "x-goog-content-length-range": `${size},${size}`,
    // Never replace an object that's already there.
    "x-goog-if-generation-match": "0",
  };
  const [url] = await objectFor(storagePath).getSignedUrl({
    version: "v4",
    action: "write",
    expires: Date.now() + UPLOAD_LINK_SECONDS * 1000,
    contentType: mime,
    extensionHeaders: {
      "x-goog-content-length-range": headers["x-goog-content-length-range"],
      "x-goog-if-generation-match": headers["x-goog-if-generation-match"],
    },
  });
  return { url, headers };
}

/** A download link working for FILE_LINK_SECONDS. Call only after the permission check. */
export async function signedReadUrl(
  storagePath: string,
  downloadAs?: string | null,
  seconds = FILE_LINK_SECONDS,
): Promise<string> {
  const safeName = downloadAs ? downloadAs.replace(/["\\\r\n]/g, "").slice(0, 120) : null;
  const [url] = await objectFor(storagePath).getSignedUrl({
    version: "v4",
    action: "read",
    expires: Date.now() + seconds * 1000,
    ...(safeName ? { responseDisposition: `attachment; filename="${safeName}"` } : {}),
  });
  return url;
}

/**
 * finish_file_upload()'s check: the object arrived and Cloud Storage's own
 * record of its size and type matches what was declared.
 */
export async function storedObjectMatches(
  storagePath: string,
  size: number,
  mime: string,
): Promise<"missing" | "mismatch" | "ok"> {
  const file = objectFor(storagePath);
  const [exists] = await file.exists();
  if (!exists) return "missing";
  const [meta] = await file.getMetadata();
  if (Number(meta.size) !== size || meta.contentType !== mime) return "mismatch";
  return "ok";
}

/** Removes an object (a failed or mismatched upload). Never throws. */
export async function deleteStoredObject(storagePath: string): Promise<void> {
  await objectFor(storagePath)
    .delete({ ignoreNotFound: true })
    .catch((e: unknown) => console.warn("could not delete upload", storagePath, e));
}
