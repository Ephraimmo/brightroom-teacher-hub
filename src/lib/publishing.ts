/**
 * Publishing and teacher notes (P5-04, db/pending/P5-04-resource-publishing.sql).
 * Every check happens in the database; demo mode answers from the demo store.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { southAfricanTime, type PublishForm } from "@/domain/publishing";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P5-04): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface ClassPublication {
  classId: string;
  className: string;
  publishAt: string | null;
  unpublishAt: string | null;
  canChange: boolean;
}

export interface PublicationSummary {
  resourceId: string;
  liveClasses: string[];
  scheduledClasses: string[];
  hasNotes: boolean;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function listPublishing(resourceId: string): Promise<ClassPublication[]> {
  if (isDemo()) return demo.listPublishing(resourceId);
  const { data, error } = await db.rpc("resource_publishing", { p_resource_id: resourceId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    classId: String(r["class_id"]),
    className: String(r["class_name"]),
    publishAt: str(r["publish_at"]),
    unpublishAt: str(r["unpublish_at"]),
    canChange: r["can_change"] === true,
  }));
}

export async function listPublicationSummary(institutionId: string): Promise<PublicationSummary[]> {
  if (isDemo()) return demo.listPublicationSummary(institutionId);
  const { data, error } = await db.rpc("school_publication_summary", {
    p_institution_id: institutionId,
  });
  // Before the database update is applied, the library still works without badges.
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    resourceId: String(r["resource_id"]),
    liveClasses: ((r["live_classes"] as unknown[] | null) ?? []).map(String),
    scheduledClasses: ((r["scheduled_classes"] as unknown[] | null) ?? []).map(String),
    hasNotes: r["has_notes"] === true,
  }));
}

export async function publishResource(resourceId: string, form: PublishForm): Promise<number> {
  const from = form.from ? southAfricanTime(form.from) : null;
  const until = form.until ? southAfricanTime(form.until) : null;
  if (isDemo()) return demo.publishResource(resourceId, form.classIds, from, until);
  const { data, error } = await db.rpc("publish_resource", {
    p_resource_id: resourceId,
    p_class_ids: form.classIds,
    p_publish_at: from,
    p_unpublish_at: until,
  });
  if (error) throw error;
  return Number(data);
}

export async function unpublishResource(resourceId: string, classId: string): Promise<boolean> {
  if (isDemo()) return demo.unpublishResource(resourceId, classId);
  const { data, error } = await db.rpc("unpublish_resource", {
    p_resource_id: resourceId,
    p_class_id: classId,
  });
  if (error) throw error;
  return data === true;
}

export async function getResourceNotes(resourceId: string): Promise<string> {
  if (isDemo()) return demo.getResourceNotes(resourceId);
  const { data, error } = await db.rpc("resource_notes", { p_resource_id: resourceId });
  if (error) {
    if (error.code === "PGRST202") return "";
    throw error;
  }
  return typeof data === "string" ? data : "";
}

export async function setResourceNotes(resourceId: string, notes: string): Promise<void> {
  if (isDemo()) return demo.setResourceNotes(resourceId, notes);
  const { error } = await db.rpc("set_resource_notes", {
    p_resource_id: resourceId,
    p_notes: notes.trim() || null,
  });
  if (error) throw error;
}
