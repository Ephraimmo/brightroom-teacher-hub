/**
 * The digital library and past-paper catalogue (tracker P5-11): approved
 * material, each item with its licence and copyright holder. The database
 * enforces the same rules (db/pending/P5-11-library-catalogue.sql).
 */

export type ContentLicence =
  | "own_work"
  | "school_licensed"
  | "dbe_published"
  | "cc_by"
  | "cc_by_sa"
  | "cc_by_nc"
  | "public_domain"
  | "permission";

export const LICENCES: readonly { value: ContentLicence; label: string; hint: string }[] = [
  { value: "own_work", label: "Our own work", hint: "Made by this school's staff." },
  {
    value: "school_licensed",
    label: "Licensed to the school",
    hint: "Bought or licensed for use here.",
  },
  {
    value: "dbe_published",
    label: "DBE published",
    hint: "A Department of Basic Education paper or material.",
  },
  { value: "cc_by", label: "Creative Commons BY", hint: "Free to share and adapt, with credit." },
  { value: "cc_by_sa", label: "Creative Commons BY-SA", hint: "Share alike, with credit." },
  { value: "cc_by_nc", label: "Creative Commons BY-NC", hint: "Non-commercial use, with credit." },
  { value: "public_domain", label: "Public domain", hint: "No copyright restrictions." },
  {
    value: "permission",
    label: "With permission",
    hint: "The holder gave written permission. Say what it covers.",
  },
];

export const licenceLabel = (l: ContentLicence | null) =>
  LICENCES.find((x) => x.value === l)?.label ?? "Licence not given";

export interface LicenceForm {
  licence: ContentLicence | "";
  holder: string;
  note: string;
}

export type LicenceField = "licence" | "holder" | "note";

export const LICENCE_MESSAGES: Record<LicenceField, string> = {
  licence: "Choose the licence it's used under.",
  holder: "Name the copyright holder (up to 150 characters).",
  note: "Say what the permission covers (up to 500 characters).",
};

export function licenceProblems(form: LicenceForm): Partial<Record<LicenceField, string>> {
  const errors: Partial<Record<LicenceField, string>> = {};
  if (!form.licence) errors.licence = LICENCE_MESSAGES.licence;
  const holder = form.holder.trim();
  if (!holder || holder.length > 150) errors.holder = LICENCE_MESSAGES.holder;
  const note = form.note.trim();
  if ((form.licence === "permission" && !note) || note.length > 500)
    errors.note = LICENCE_MESSAGES.note;
  return errors;
}

export const ITEM_KINDS = [
  { value: "past_paper", label: "Past papers" },
  { value: "notes", label: "Notes" },
  { value: "worksheet", label: "Worksheets" },
  { value: "study_guide", label: "Study guides" },
  { value: "memo", label: "Memos" },
  { value: "video", label: "Videos" },
  { value: "link", label: "Websites" },
  { value: "other", label: "Other" },
] as const;

export function libraryErrorMessage(error: unknown): string {
  const f = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const code = String(f["code"] ?? "");
  const hint = String(f["hint"] ?? "") as LicenceField;
  switch (code) {
    case "LBRL1":
      return LICENCE_MESSAGES[hint] ?? LICENCE_MESSAGES.licence;
    case "LBR03":
      return "That item no longer exists, or isn't yours to change.";
    case "42501":
      return "Only this school's staff can use the library.";
    case "PGRST202":
    case "PGRST205":
      return "The library isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "That didn't work. Please try again.";
  }
}
