/**
 * The learning resource library (tracker P5-01). The database enforces the
 * same rules (db/pending/P5-01-resource-library.sql); this file words them
 * for the screens and checks a form before it is sent.
 */
import type { StatusTone } from "@/components/design/status-pill";

export type ResourceKind =
  "notes" | "worksheet" | "study_guide" | "past_paper" | "memo" | "video" | "link" | "other";

export type ResourceAudience = "staff" | "learners";

export const RESOURCE_KINDS: readonly { value: ResourceKind; label: string }[] = [
  { value: "notes", label: "Notes" },
  { value: "worksheet", label: "Worksheet" },
  { value: "study_guide", label: "Study guide" },
  { value: "past_paper", label: "Past paper" },
  { value: "memo", label: "Memo" },
  { value: "video", label: "Video" },
  { value: "link", label: "Website" },
  { value: "other", label: "Other" },
];

export const kindLabel = (kind: ResourceKind) =>
  RESOURCE_KINDS.find((k) => k.value === kind)?.label ?? "Other";

export const AUDIENCE_LABELS: Record<ResourceAudience, string> = {
  staff: "Staff only",
  learners: "Learners can see",
};

export const AUDIENCE_TONES: Record<ResourceAudience, StatusTone> = {
  staff: "neutral",
  learners: "success",
};

/** A grade and subject the person may add material for (resource_targets()). */
export interface ResourceTarget {
  gradeCode: string;
  gradeLabel: string;
  subjectCode: string;
  subjectName: string;
}

export interface ResourceForm {
  title: string;
  description: string;
  kind: ResourceKind;
  /** "G09|MATH": one of the person's targets. */
  target: string;
  topic: string;
  linkUrl: string;
  audience: ResourceAudience;
  folderId: string;
}

export const EMPTY_RESOURCE: ResourceForm = {
  title: "",
  description: "",
  kind: "notes",
  target: "",
  topic: "",
  linkUrl: "",
  audience: "learners",
  folderId: "",
};

export const targetKey = (gradeCode: string, subjectCode: string) => `${gradeCode}|${subjectCode}`;

export function splitTarget(key: string): { gradeCode: string; subjectCode: string } | null {
  const [gradeCode, subjectCode] = key.split("|");
  return gradeCode && subjectCode ? { gradeCode, subjectCode } : null;
}

export type ResourceField =
  "title" | "description" | "subject" | "topic" | "link_url" | "folder" | "name";
export type ResourceErrors = Partial<Record<ResourceField, string>>;

export const RESOURCE_FIELD_MESSAGES: Record<ResourceField, string> = {
  title: "Give it a title of 3 to 150 characters.",
  description: "Keep the description under 2,000 characters.",
  subject: "Choose a grade and subject you teach.",
  topic: "Keep the topic under 100 characters.",
  link_url: "Enter a full web address starting with https:// (or http://).",
  folder: "That folder is for another grade or subject. Choose another folder, or none.",
  name: "Give the folder a name of 2 to 80 characters that isn't already used.",
};

const LINK = /^https?:\/\/\S+$/i;

/** Checks a form the way save_resource() does, so most mistakes show before sending. */
export function validateResource(form: ResourceForm): ResourceErrors {
  const errors: ResourceErrors = {};
  const title = form.title.trim();
  if (title.length < 3 || title.length > 150) errors.title = RESOURCE_FIELD_MESSAGES.title;
  if (form.description.trim().length > 2000) {
    errors.description = RESOURCE_FIELD_MESSAGES.description;
  }
  if (!splitTarget(form.target)) errors.subject = RESOURCE_FIELD_MESSAGES.subject;
  if (form.topic.trim().length > 100) errors.topic = RESOURCE_FIELD_MESSAGES.topic;
  const link = form.linkUrl.trim();
  if (link && (!LINK.test(link) || link.length > 2000)) {
    errors.link_url = RESOURCE_FIELD_MESSAGES.link_url;
  }
  return errors;
}

export type ResourceProblem = { field: ResourceField } | { message: string };

/** Turns a database refusal into a field message or a plain sentence. */
export function resourceProblem(error: unknown): ResourceProblem {
  const fields = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const code = String(fields["code"] ?? "");
  const hint = String(fields["hint"] ?? "") as ResourceField;
  switch (code) {
    case "LBRR1":
      return { field: hint in RESOURCE_FIELD_MESSAGES ? hint : "title" };
    case "LBRR2":
      return { field: "subject" };
    case "LBRR3":
      return { field: "folder" };
    case "LBRR4":
      return { field: "name" };
    case "LBR03":
      return { message: "That resource no longer exists, or isn't yours to change." };
    case "42501":
      return { message: "Only this school's staff can manage its resources." };
    case "PGRST202":
    case "PGRST205":
      return {
        message:
          "The resource library isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.",
      };
    default:
      return { message: "That didn't work. Please try again." };
  }
}

/** "Grade 9 · Mathematics · Algebra" */
export function resourceContext(parts: readonly (string | null | undefined)[]): string {
  return parts.filter((p): p is string => Boolean(p && p.trim())).join(" · ");
}
