/**
 * The learning resource library (P5-01, db/pending/P5-01-resource-library.sql).
 * Every check happens in the database; demo mode answers from the demo store.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  splitTarget,
  type ResourceAudience,
  type ResourceForm,
  type ResourceKind,
  type ResourceTarget,
} from "@/domain/resources";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P5-01): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface SchoolResource {
  id: string;
  title: string;
  description: string | null;
  kind: ResourceKind;
  gradeCode: string;
  gradeLabel: string;
  subjectCode: string;
  subjectName: string;
  topic: string | null;
  linkUrl: string | null;
  audience: ResourceAudience;
  folderId: string | null;
  folderName: string | null;
  ownerName: string;
  isMine: boolean;
  canEdit: boolean;
  archived: boolean;
  updatedAt: string;
  /** The attached file (P5-02), if any. `blocked` means a scan found a problem. */
  file: ResourceFile | null;
}

export interface ResourceFile {
  path: string;
  name: string;
  type: string;
  size: number;
  blocked: boolean;
}

export interface ResourceFolder {
  id: string;
  name: string;
  gradeCode: string | null;
  subjectCode: string | null;
  resourceCount: number;
  canEdit: boolean;
}

export interface MyResource {
  id: string;
  title: string;
  description: string | null;
  kind: ResourceKind;
  subjectCode: string;
  subjectName: string;
  topic: string | null;
  linkUrl: string | null;
  institutionName: string;
  ownerName: string;
  updatedAt: string;
  file: ResourceFile | null;
  /** P5-04: whether the teacher wrote notes. */
  hasNotes: boolean;
}

export interface ResourceFilter {
  query: string;
  gradeCode: string | null;
  subjectCode: string | null;
  folderId: string | null;
  archived: boolean;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** The file columns added by P5-02 (absent before that update is applied). */
function fileOf(r: Row): ResourceFile | null {
  const path = str(r["file_path"]);
  if (!path) return null;
  return {
    path,
    name: String(r["file_name"] ?? "file"),
    type: String(r["file_type"] ?? ""),
    size: Number(r["file_size"] ?? 0),
    blocked: r["file_blocked"] === true,
  };
}

export async function listSchoolResources(
  institutionId: string,
  filter: ResourceFilter,
): Promise<SchoolResource[]> {
  if (isDemo()) return demo.listSchoolResources(institutionId, filter);
  const { data, error } = await db.rpc("school_resources", {
    p_institution_id: institutionId,
    p_query: filter.query.trim() || null,
    p_grade: filter.gradeCode,
    p_subject: filter.subjectCode,
    p_folder_id: filter.folderId,
    p_archived: filter.archived,
  });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    title: String(r["title"]),
    description: str(r["description"]),
    kind: r["kind"] as ResourceKind,
    gradeCode: String(r["grade_code"]),
    gradeLabel: String(r["grade_label"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    topic: str(r["topic"]),
    linkUrl: str(r["link_url"]),
    audience: r["audience"] as ResourceAudience,
    folderId: str(r["folder_id"]),
    folderName: str(r["folder_name"]),
    ownerName: String(r["owner_name"]),
    isMine: r["is_mine"] === true,
    canEdit: r["can_edit"] === true,
    archived: r["archived"] === true,
    updatedAt: String(r["updated_at"]),
    file: fileOf(r),
  }));
}

export async function listResourceFolders(institutionId: string): Promise<ResourceFolder[]> {
  if (isDemo()) return demo.listResourceFolders(institutionId);
  const { data, error } = await db.rpc("school_resource_folders", {
    p_institution_id: institutionId,
  });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    name: String(r["name"]),
    gradeCode: str(r["grade_code"]),
    subjectCode: str(r["subject_code"]),
    resourceCount: Number(r["resource_count"] ?? 0),
    canEdit: r["can_edit"] === true,
  }));
}

export async function listResourceTargets(institutionId: string): Promise<ResourceTarget[]> {
  if (isDemo()) return demo.listResourceTargets(institutionId);
  const { data, error } = await db.rpc("resource_targets", { p_institution_id: institutionId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    gradeCode: String(r["grade_code"]),
    gradeLabel: String(r["grade_label"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
  }));
}

export async function saveResource(
  institutionId: string,
  id: string | null,
  form: ResourceForm,
): Promise<string> {
  if (isDemo()) return demo.saveResource(institutionId, id, form);
  const target = splitTarget(form.target);
  const { data, error } = await db.rpc("save_resource", {
    p_institution_id: institutionId,
    p_id: id,
    p_title: form.title.trim(),
    p_description: form.description.trim() || null,
    p_kind: form.kind,
    p_grade: target?.gradeCode ?? null,
    p_subject: target?.subjectCode ?? null,
    p_topic: form.topic.trim() || null,
    p_link_url: form.linkUrl.trim() || null,
    p_audience: form.audience,
    p_folder_id: form.folderId || null,
  });
  if (error) throw error;
  return String(data);
}

export async function setResourceArchived(id: string, archived: boolean): Promise<boolean> {
  if (isDemo()) return demo.setResourceArchived(id, archived);
  const { data, error } = await db.rpc("set_resource_archived", {
    p_id: id,
    p_archived: archived,
  });
  if (error) throw error;
  return data === true;
}

export async function saveResourceFolder(
  institutionId: string,
  name: string,
  target: string,
): Promise<string> {
  if (isDemo()) return demo.saveResourceFolder(institutionId, name, target);
  const t = splitTarget(target);
  const { data, error } = await db.rpc("save_resource_folder", {
    p_institution_id: institutionId,
    p_id: null,
    p_name: name.trim(),
    p_grade: t?.gradeCode ?? null,
    p_subject: t?.subjectCode ?? null,
  });
  if (error) throw error;
  return String(data);
}

export async function listMyResources(query: string): Promise<MyResource[]> {
  if (isDemo()) return demo.listMyResources(query);
  const { data, error } = await db.rpc("my_resources", { p_query: query.trim() || null });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    title: String(r["title"]),
    description: str(r["description"]),
    kind: r["kind"] as ResourceKind,
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    topic: str(r["topic"]),
    linkUrl: str(r["link_url"]),
    institutionName: String(r["institution_name"]),
    ownerName: String(r["owner_name"]),
    updatedAt: String(r["updated_at"]),
    file: fileOf(r),
    hasNotes: r["has_notes"] === true,
  }));
}
