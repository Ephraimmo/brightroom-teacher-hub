/**
 * The library catalogue (P5-11, db/pending/P5-11-library-catalogue.sql).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ContentLicence, LicenceForm } from "@/domain/library";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P5-11): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export type ItemKind = "resource" | "paper";

export interface LibraryItem {
  itemKind: ItemKind;
  id: string;
  title: string;
  kind: string;
  gradeCode: string;
  gradeLabel: string;
  subjectCode: string;
  subjectName: string;
  topic: string | null;
  examYear: number | null;
  paperLabel: string | null;
  licence: ContentLicence | null;
  copyrightHolder: string | null;
  licenceNote: string | null;
  ownerName: string;
  isMine: boolean;
  approvedAt: string | null;
  fileCount: number;
}

export interface LibraryFilter {
  status: "approved" | "waiting";
  query: string;
  gradeCode: string | null;
  subjectCode: string | null;
  kind: string | null;
  year: number | null;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function listLibrary(
  institutionId: string,
  filter: LibraryFilter,
): Promise<LibraryItem[]> {
  if (isDemo()) return demo.listLibrary(institutionId, filter);
  const { data, error } = await db.rpc("library_catalogue", {
    p_institution_id: institutionId,
    p_status: filter.status,
    p_query: filter.query.trim() || null,
    p_grade: filter.gradeCode,
    p_subject: filter.subjectCode,
    p_kind: filter.kind,
    p_year: filter.year,
  });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    itemKind: r["item_kind"] === "paper" ? "paper" : "resource",
    id: String(r["id"]),
    title: String(r["title"]),
    kind: String(r["kind"]),
    gradeCode: String(r["grade_code"]),
    gradeLabel: String(r["grade_label"]),
    subjectCode: String(r["subject_code"]),
    subjectName: String(r["subject_name"]),
    topic: str(r["topic"]),
    examYear:
      r["exam_year"] === null || r["exam_year"] === undefined ? null : Number(r["exam_year"]),
    paperLabel: str(r["paper_label"]),
    licence: (str(r["licence"]) as ContentLicence | null) ?? null,
    copyrightHolder: str(r["copyright_holder"]),
    licenceNote: str(r["licence_note"]),
    ownerName: String(r["owner_name"]),
    isMine: r["is_mine"] === true,
    approvedAt: str(r["approved_at"]),
    fileCount: Number(r["file_count"] ?? 0),
  }));
}

export async function setItemLicence(kind: ItemKind, id: string, form: LicenceForm): Promise<void> {
  if (isDemo()) return demo.setItemLicence(kind, id, form);
  const { error } = await db.rpc("set_item_licence", {
    p_kind: kind,
    p_id: id,
    p_licence: form.licence || null,
    p_holder: form.holder.trim(),
    p_note: form.note.trim() || null,
  });
  if (error) throw error;
}

export async function setItemApproved(
  kind: ItemKind,
  id: string,
  approved: boolean,
): Promise<void> {
  if (isDemo()) return demo.setItemApproved(kind, id, approved);
  const { error } = await db.rpc("set_item_approved", {
    p_kind: kind,
    p_id: id,
    p_approved: approved,
  });
  if (error) throw error;
}
