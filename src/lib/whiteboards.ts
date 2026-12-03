/**
 * Whiteboards (P5-08, db/pending/P5-08-whiteboards.sql). Staff own their
 * boards; shared boards are read-only for colleagues.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { parseItems, type DrawItem } from "@/domain/drawing";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P5-08): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface Whiteboard {
  id: string;
  title: string;
  shared: boolean;
  archived: boolean;
  ownerName: string;
  isMine: boolean;
  pageCount: number;
  updatedAt: string;
}

export interface WhiteboardPage {
  id: string;
  position: number;
  items: DrawItem[];
  version: number;
}

type Row = Record<string, unknown>;

export async function listWhiteboards(
  institutionId: string,
  archived: boolean,
): Promise<Whiteboard[]> {
  if (isDemo()) return demo.listWhiteboards(institutionId, archived);
  const { data, error } = await db.rpc("school_whiteboards", {
    p_institution_id: institutionId,
    p_archived: archived,
  });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    title: String(r["title"]),
    shared: r["shared"] === true,
    archived: r["archived"] === true,
    ownerName: String(r["owner_name"]),
    isMine: r["is_mine"] === true,
    pageCount: Number(r["page_count"] ?? 0),
    updatedAt: String(r["updated_at"]),
  }));
}

export async function createWhiteboard(institutionId: string, title: string): Promise<string> {
  if (isDemo()) return demo.createWhiteboard(institutionId, title);
  const { data, error } = await db.rpc("create_whiteboard", {
    p_institution_id: institutionId,
    p_title: title.trim(),
  });
  if (error) throw error;
  return String(data);
}

export async function updateWhiteboard(
  boardId: string,
  title: string,
  shared: boolean,
  archived: boolean,
): Promise<void> {
  if (isDemo()) return demo.updateWhiteboard(boardId, title, shared, archived);
  const { error } = await db.rpc("update_whiteboard", {
    p_board_id: boardId,
    p_title: title.trim(),
    p_shared: shared,
    p_archived: archived,
  });
  if (error) throw error;
}

export async function listWhiteboardPages(boardId: string): Promise<WhiteboardPage[]> {
  if (isDemo()) return demo.listWhiteboardPages(boardId);
  const { data, error } = await db.rpc("whiteboard_page_list", { p_board_id: boardId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    position: Number(r["page_position"]),
    items: parseItems(r["items"]),
    version: Number(r["version"] ?? 1),
  }));
}

export async function addWhiteboardPage(boardId: string, after: number): Promise<string> {
  if (isDemo()) return demo.addWhiteboardPage(boardId, after);
  const { data, error } = await db.rpc("add_whiteboard_page", {
    p_board_id: boardId,
    p_after: after,
  });
  if (error) throw error;
  return String(data);
}

export async function deleteWhiteboardPage(pageId: string): Promise<void> {
  if (isDemo()) return demo.deleteWhiteboardPage(pageId);
  const { error } = await db.rpc("delete_whiteboard_page", { p_page_id: pageId });
  if (error) throw error;
}

export async function saveWhiteboardPage(
  pageId: string,
  items: DrawItem[],
  version: number,
): Promise<number> {
  if (isDemo()) return demo.saveWhiteboardPage(pageId, items, version);
  const { data, error } = await db.rpc("save_whiteboard_page", {
    p_page_id: pageId,
    p_items: items,
    p_version: version,
  });
  if (error) throw error;
  return Number(data);
}

export function whiteboardErrorMessage(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  switch (code) {
    case "LBRW1":
      return "Check the title (1 to 100 characters). A board holds up to 50 pages, and each page has a drawing limit.";
    case "LBRW2":
      return "This page was changed on another device. Reload it to continue.";
    case "LBR03":
      return "That whiteboard no longer exists, or isn't yours to change.";
    case "42501":
      return "Only this school's staff can use whiteboards.";
    case "PGRST202":
    case "PGRST205":
      return "Whiteboards aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "That didn't work. Check your connection and try again.";
  }
}
