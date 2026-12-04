/**
 * Calls to the platform-admin operations (role assignment P2-03, account
 * status P2-05, two-step sign-in P2-06). Every check (are you a platform
 * admin? is there a reason?) happens in the `rpc` Cloud Function; this only
 * sends requests.
 */

import { isAccountStatus, type AccountStatus } from "@/domain/account-status";
import type { PlatformRole } from "@/domain/permissions";
import { normalizeEmail } from "@/domain/role-assignment";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { rpc, rpcOrThrow } from "@/lib/rpc";

export interface FoundUser {
  userId: string;
  email: string;
  fullName: string;
  roles: PlatformRole[];
}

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
// Account status (P2-05, P2-05)

/** A person's account status, as a platform admin sees it. No row means active. */
export async function getAccountStatus(userId: string): Promise<AccountStatus> {
  if (isDemo()) return demo.getAccountStatus(userId);
  const status = await rpcOrThrow("admin_get_account_status", { p_user_id: userId });
  return isAccountStatus(status) ? status : "active";
}

/** True if the status changed, false if it already had that status. */
export async function setAccountStatus(
  userId: string,
  status: AccountStatus,
  reason: string,
): Promise<boolean> {
  if (isDemo()) return demo.setAccountStatus(userId, status, reason);
  const { data, error } = await rpc("admin_set_account_status", {
    p_user_id: userId,
    p_status: status,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data === true;
}

// ---------------------------------------------------------------------------
// Two-step sign-in (P2-06, P2-06)

/** How many authenticator apps this person has set up. */
export async function getMfaFactorCount(userId: string): Promise<number> {
  if (isDemo()) return demo.getMfaFactorCount(userId);
  const { data, error } = await rpc("admin_mfa_factor_count", { p_user_id: userId });
  if (error) throw error;
  return typeof data === "number" ? data : 0;
}

/** Remove all their authenticator apps (they lost their phone). Returns how many. */
export async function resetMfa(userId: string, reason: string): Promise<number> {
  if (isDemo()) return demo.resetMfa(userId, reason);
  const result = await rpcOrThrow<{ removed: number }>("admin_reset_mfa", {
    p_user_id: userId,
    p_reason: reason.trim(),
  });
  return result?.removed ?? 0;
}
