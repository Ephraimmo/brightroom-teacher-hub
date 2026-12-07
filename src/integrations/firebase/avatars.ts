/**
 * Profile photos in Cloud Storage for Firebase (P2-04, stage F1).
 * Paths are `avatars/<uid>/<file>`; storage.rules let only the owner touch
 * them. The profile stores the path without the `avatars/` prefix, as before.
 */
import { deleteObject, getBlob, ref, uploadBytes } from "firebase/storage";

import { firebaseStorage } from "./client";

const objectRef = (path: string) => ref(firebaseStorage(), `avatars/${path}`);

export async function uploadAvatar(path: string, file: File): Promise<void> {
  await uploadBytes(objectRef(path), file, { contentType: file.type });
}

export async function deleteAvatar(path: string): Promise<void> {
  await deleteObject(objectRef(path)).catch(() => undefined);
}

/**
 * A browser-local link to the photo. Read through the SDK so the rules are
 * checked each time; no shareable download URL is created (many users are children).
 */
export async function avatarObjectUrl(path: string): Promise<string> {
  return URL.createObjectURL(await getBlob(objectRef(path)));
}
