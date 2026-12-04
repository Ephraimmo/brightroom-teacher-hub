/**
 * Reading and saving your own profile (tracker P2-04).
 *
 * Every save goes through update_my_profile() / set_my_avatar() in the `rpc`
 * Cloud Function, which validate and audit. Photos are in Firebase Storage
 * (src/integrations/firebase/avatars.ts).
 */

import { isLanguageCode, normalizeSaMobile, type ProfileForm } from "@/domain/profile";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { rpc, rpcOrThrow } from "@/lib/rpc";

export const AVATAR_BUCKET = "avatars";

export interface MyProfile extends ProfileForm {
  avatarPath: string | null;
  /** Always true on Firebase; kept so the screen's checks still type. */
  extended: boolean;
}

interface ProfileRow {
  full_name: string;
  display_name: string | null;
  phone?: string | null;
  preferred_language?: string;
  contact_email?: boolean;
  contact_sms?: boolean;
  contact_whatsapp?: boolean;
  avatar_url: string | null;
}

function toProfile(row: ProfileRow, extended: boolean): MyProfile {
  const language = row.preferred_language ?? "en";
  return {
    fullName: row.full_name,
    displayName: row.display_name ?? "",
    phone: row.phone ?? "",
    language: isLanguageCode(language) ? language : "en",
    contactEmail: row.contact_email ?? true,
    contactSms: row.contact_sms ?? false,
    contactWhatsapp: row.contact_whatsapp ?? false,
    // Before the update, avatar_url isn't a path in our bucket, so ignore it.
    avatarPath: extended ? row.avatar_url : null,
    extended,
  };
}

export async function loadMyProfile(_userId: string): Promise<MyProfile> {
  if (isDemo()) return demo.loadMyProfile();
  let row = await rpcOrThrow<ProfileRow>("my_profile");
  if (!row) {
    // First visit after sign-up on another device, or migrated account.
    await rpcOrThrow("ensure_my_profile");
    row = await rpcOrThrow<ProfileRow>("my_profile");
  }
  if (!row) throw new Error("Your profile is not available yet.");
  return toProfile(row, true);
}

/** Save the form. Returns true if anything changed. */
export async function saveMyProfile(
  _userId: string,
  form: ProfileForm,
  _extended: boolean,
): Promise<boolean> {
  if (isDemo()) return demo.saveMyProfile(form);
  const phone = form.phone.trim() ? normalizeSaMobile(form.phone) : null;
  const { data, error } = await rpc<boolean>("update_my_profile", {
    p_full_name: form.fullName.trim(),
    p_display_name: form.displayName.trim(),
    // An invalid number is sent as typed so the database rejects it (LBR12).
    p_phone: phone ?? (form.phone.trim() || null),
    p_preferred_language: form.language,
    p_contact_email: form.contactEmail,
    p_contact_sms: form.contactSms,
    p_contact_whatsapp: form.contactWhatsapp,
  });
  if (error) throw error;
  return data === true;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Upload a new photo, point the profile at it, then delete the old one. */
export async function replaceMyAvatar(
  userId: string,
  file: File,
  oldPath: string | null,
): Promise<string> {
  if (isDemo()) return demo.replaceMyAvatar(file);
  const path = `${userId}/${Date.now()}.${EXTENSIONS[file.type] ?? "img"}`;
  const store = await import("@/integrations/firebase/avatars");
  await store.uploadAvatar(path, file);
  const { error } = await rpc("set_my_avatar", { p_path: path });
  if (error) {
    await store.deleteAvatar(path);
    throw error;
  }
  if (oldPath) await store.deleteAvatar(oldPath);
  return path;
}

export async function removeMyAvatar(oldPath: string): Promise<void> {
  if (isDemo()) return demo.removeMyAvatar();
  const { error } = await rpc("set_my_avatar", { p_path: null });
  if (error) throw error;
  await (await import("@/integrations/firebase/avatars")).deleteAvatar(oldPath);
}

/** A link to your photo that stops working after an hour (the bucket is private). */
export async function avatarLink(path: string): Promise<string> {
  if (isDemo()) return demo.avatarLink(path);
  return (await import("@/integrations/firebase/avatars")).avatarObjectUrl(path);
}
