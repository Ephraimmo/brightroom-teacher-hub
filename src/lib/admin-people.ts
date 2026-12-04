/**
 * Calls to the platform-admin functions in db/pending/P2-03-role-assignment.sql
 * and P2-05-account-lifecycle.sql. Every check (are you a platform
 * admin? is there a reason?) happens in the database; this only sends requests.
 */
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { isAccountStatus, type AccountStatus } from "@/domain/account-status";
import type { PlatformRole } from "@/domain/permissions";
import { normalizeEmail } from "@/domain/role-assignment";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { usesFirebase } from "@/config/backend";
import { supabase } from "@/integrations/supabase/client";
import { rpc as backendRpc, rpcOrThrow } from "@/lib/rpc";

export interface FoundUser {
  userId: string;
  email: string;
  fullName: string;
  roles: PlatformRole[];
}

// The generated Supabase types don't list these functions until Lovable
// applies the SQL and regenerates src/integrations/supabase/types.ts. Until
// then they're called through this narrow, hand-typed signature.
// TODO(P2-03): switch to plain `supabase.rpc(...)` once the types include them.
type Rpc = <T>(
  fn: "admin_find_user" | "admin_grant_role" | "admin_revoke_role",
  args: Record<string, unknown>,
) => PromiseLike<{ data: T | null; error: PostgrestError | null }>;
const rpc = ((fn, args) =>
  usesFirebase()
    ? backendRpc(fn, args)
    : (supabase.rpc.bind(supabase) as unknown as Rpc)(fn, args)) as Rpc;

interface FoundUserRow {
  user_id: string;
  email: string;
  full_name: string;
  roles: PlatformRole[] | null;
}

/** The one account with exactly this email, or null. */
export async function findUserByEmail(email: string): Promise<FoundUser | null> {
  if (isDemo()) return demo.findUserByEmail(email);
  const { data, error } = await rpc<FoundUserRow[]>("admin_find_user", {
    p_email: normalizeEmail(email),
  });
  if (error) throw error;
  const row = data?.[0];
  if (!row) return null;
  return {
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    roles: row.roles ?? [],
  };
}

export interface RoleChange {
  userId: string;
  role: PlatformRole;
  reason: string;
}

/** True if the role was added, false if they already had it. */
export async function grantRole({ userId, role, reason }: RoleChange): Promise<boolean> {
  if (isDemo()) return demo.grantRole({ userId, role, reason });
  const { data, error } = await rpc<boolean>("admin_grant_role", {
    p_user_id: userId,
    p_role: role,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data === true;
}

/** True if the role was removed, false if they didn't have it. */
export async function revokeRole({ userId, role, reason }: RoleChange): Promise<boolean> {
  if (isDemo()) return demo.revokeRole({ userId, role, reason });
  const { data, error } = await rpc<boolean>("admin_revoke_role", {
    p_user_id: userId,
    p_role: role,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data === true;
}

// ---------------------------------------------------------------------------
// Account status (P2-05, db/pending/P2-05-account-lifecycle.sql)

// Not in the generated types until Lovable applies the SQL.
// TODO(P2-05): use `supabase` directly once the types include them.
const untyped = supabase as unknown as SupabaseClient;

/** A person's account status, as a platform admin sees it. No row means active. */
export async function getAccountStatus(userId: string): Promise<AccountStatus> {
  if (isDemo()) return demo.getAccountStatus(userId);
  if (usesFirebase()) {
    const status = await rpcOrThrow("admin_get_account_status", { p_user_id: userId });
    return isAccountStatus(status) ? status : "active";
  }
  const { data, error } = await untyped
    .from("account_states")
    .select("status")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const status = (data as { status?: unknown } | null)?.status;
  return isAccountStatus(status) ? status : "active";
}

/** True if the status changed, false if it already had that status. */
export async function setAccountStatus(
  userId: string,
  status: AccountStatus,
  reason: string,
): Promise<boolean> {
  if (isDemo()) return demo.setAccountStatus(userId, status, reason);
  const { data, error } = await backendRpc("admin_set_account_status", {
    p_user_id: userId,
    p_status: status,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data === true;
}

// ---------------------------------------------------------------------------
// Two-step sign-in (P2-06, db/pending/P2-06-mfa.sql)

/** How many authenticator apps this person has set up. */
export async function getMfaFactorCount(userId: string): Promise<number> {
  if (isDemo()) return demo.getMfaFactorCount(userId);
  const { data, error } = await backendRpc("admin_mfa_factor_count", { p_user_id: userId });
  if (error) throw error;
  return typeof data === "number" ? data : 0;
}

/** Remove all their authenticator apps (they lost their phone). Returns how many. */
export async function resetMfa(userId: string, reason: string): Promise<number> {
  if (isDemo()) return demo.resetMfa(userId, reason);
  if (usesFirebase()) {
    // Firebase: the Cloud Function does the admin work (no Workers server function).
    const result = await rpcOrThrow<{ removed: number }>("admin_reset_mfa", {
      p_user_id: userId,
      p_reason: reason.trim(),
    });
    return result?.removed ?? 0;
  }
  const { resetUserMfa } = await import("@/lib/mfa-admin.functions");
  const result = await resetUserMfa({ data: { userId, reason } });
  return result.removed;
}
