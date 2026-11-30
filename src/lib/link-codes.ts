/**
 * Parent link codes (P3-06, db/pending/P3-06-link-children.sql).
 * The database makes, checks and rate-limits codes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Relationship } from "@/domain/guardians";
import type { LinkStatus } from "@/domain/link-codes";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P3-06): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface IssuedCode {
  code: string;
  expiresAt: string;
}

export interface OpenCode {
  id: string;
  createdAt: string;
  expiresAt: string;
}

export interface LinkResult {
  status: LinkStatus;
  learnerFirstName: string | null;
  institutionName: string | null;
}

/** A new code for this learner. Any earlier open code stops working. */
export async function issueLinkCode(learnerId: string, institutionId: string): Promise<IssuedCode> {
  if (isDemo()) return demo.issueLinkCode(learnerId, institutionId);
  const { data, error } = await db.rpc("issue_link_code", {
    p_learner_id: learnerId,
    p_institution_id: institutionId,
  });
  if (error) throw error;
  const row = (data as Record<string, unknown>[] | null)?.[0];
  if (!row) throw new Error("No code was made.");
  return { code: String(row["code"]), expiresAt: String(row["expires_at"]) };
}

/** The learner's open code, if any (never the code itself). */
export async function openLinkCode(
  learnerId: string,
  institutionId: string,
): Promise<OpenCode | null> {
  if (isDemo()) return demo.openLinkCode(learnerId, institutionId);
  const { data, error } = await db.rpc("learner_open_link_code", {
    p_learner_id: learnerId,
    p_institution_id: institutionId,
  });
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  const row = (data as Record<string, unknown>[] | null)?.[0];
  return row
    ? {
        id: String(row["id"]),
        createdAt: String(row["created_at"]),
        expiresAt: String(row["expires_at"]),
      }
    : null;
}

export async function revokeLinkCode(id: string): Promise<boolean> {
  if (isDemo()) return demo.revokeLinkCode(id);
  const { data, error } = await db.rpc("revoke_link_code", { p_code_id: id });
  if (error) throw error;
  return data === true;
}

export async function linkChildWithCode(
  code: string,
  relationship: Relationship,
): Promise<LinkResult> {
  if (isDemo()) return demo.linkChildWithCode(code, relationship);
  const { data, error } = await db.rpc("link_child_with_code", {
    p_code: code,
    p_relationship: relationship,
  });
  if (error) throw error;
  const row = (data as Record<string, unknown>[] | null)?.[0] ?? {};
  return {
    status: (row["status"] as LinkStatus | undefined) ?? "invalid",
    learnerFirstName: (row["learner_first_name"] as string | null) ?? null,
    institutionName: (row["institution_name"] as string | null) ?? null,
  };
}
