/**
 * Annotation layers on question papers (P5-07,
 * db/pending/P5-07-paper-annotations.sql). Saved apart from the original file.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { parseItems, type DrawItem } from "@/domain/drawing";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P5-07): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface PageRef {
  paperId: string;
  filePosition: number;
  page: number;
}

export interface AnnotationLayer {
  ownerId: string;
  ownerName: string;
  isMine: boolean;
  items: DrawItem[];
  shared: boolean;
  version: number;
}

type Row = Record<string, unknown>;

export async function loadAnnotations(ref: PageRef): Promise<AnnotationLayer[]> {
  if (isDemo()) return demo.loadAnnotations(ref);
  const { data, error } = await db.rpc("paper_page_annotations", {
    p_paper_id: ref.paperId,
    p_file_position: ref.filePosition,
    p_page: ref.page,
  });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    ownerId: String(r["owner_user_id"]),
    ownerName: String(r["owner_name"]),
    isMine: r["is_mine"] === true,
    items: parseItems(r["items"]),
    shared: r["shared"] === true,
    version: Number(r["version"] ?? 1),
  }));
}

/** Saves my layer; `version` is the one last loaded (0 if new). Returns the new version. */
export async function saveAnnotations(
  ref: PageRef,
  items: DrawItem[],
  shared: boolean,
  version: number,
): Promise<number> {
  if (isDemo()) return demo.saveAnnotations(ref, items, shared, version);
  const { data, error } = await db.rpc("save_paper_annotations", {
    p_paper_id: ref.paperId,
    p_file_position: ref.filePosition,
    p_page: ref.page,
    p_items: items,
    p_shared: shared,
    p_version: version,
  });
  if (error) throw error;
  return Number(data);
}

export function annotationErrorMessage(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  switch (code) {
    case "LBRA1":
      return "This page has too much drawing to save. Erase some of it.";
    case "LBRA2":
      return "This page was changed on another device. Reload it to continue.";
    case "LBR03":
      return "That paper no longer exists.";
    case "PGRST202":
    case "PGRST205":
      return "Annotations aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "Your drawing didn't save. Check your connection.";
  }
}
