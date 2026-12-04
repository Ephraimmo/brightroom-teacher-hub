/**
 * Accounts, profiles, roles, account status, audit log and MFA administration.
 * Ports db/pending/P2-03-role-assignment.sql, P2-04-profile-management.sql,
 * P2-05-account-lifecycle.sql and P2-06-mfa.sql (stage F1). Same names,
 * arguments and error codes.
 *
 * Collections: profiles/{uid}, user_roles/{uid_role}, account_states/{uid},
 * audit_log/{id}. Column names as in Postgres.
 */
import { getAuth } from "firebase-admin/auth";
import { getStorage } from "firebase-admin/storage";

import { requireUser } from "./auth.js";
import {
  accountStatus,
  ACCOUNT_STATUSES,
  blankNull,
  bool,
  col,
  docId,
  getRow,
  globalRoles,
  isAccountActive,
  iso,
  isPlatformAdmin,
  isPlatformRole,
  now,
  ref,
  requirePlatformAdmin,
  requireReason,
  rows,
  str,
  trimmed,
  writeAudit,
  db,
  type AccountStatus,
} from "./core.js";
import { fail } from "./fail.js";
import { parentRoleOf } from "./guardians.js";
import { schoolRolesOf } from "./tenancy.js";
import type { RpcHandler } from "./types.js";

const LANGUAGES = ["en", "af", "zu", "xh", "st", "tn", "nso", "ts", "ss", "ve", "nr"];
const SA_MOBILE = /^\+27[678][0-9]{8}$/;
const PROFILE_FIELDS = [
  "full_name",
  "display_name",
  "phone",
  "preferred_language",
  "contact_email",
  "contact_sms",
  "contact_whatsapp",
] as const;

async function authUserOrNull(uid: string) {
  try {
    return await getAuth().getUser(uid);
  } catch {
    return null;
  }
}

/**
 * Creates the profile on first sign-in (was the handle_new_user trigger on
 * auth.users). Safe to call every sign-in; keeps profiles.email current.
 */
const ensureMyProfile: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const email = ctx.token?.email?.toLowerCase() ?? null;
  const name = (str(ctx.args["p_full_name"]) ?? ctx.token?.name ?? "")
    .toString()
    .trim()
    .slice(0, 100);
  return db().runTransaction(async (tx) => {
    const p = await tx.get(ref("profiles", uid));
    if (p.exists) {
      if (email && p.get("email") !== email) tx.update(p.ref, { email });
      return false;
    }
    tx.create(p.ref, {
      id: uid,
      full_name: name,
      display_name: null,
      phone: null,
      preferred_language: "en",
      contact_email: true,
      contact_sms: false,
      contact_whatsapp: false,
      avatar_url: null,
      email,
      created_at: now(),
      updated_at: now(),
    });
    return true;
  });
};

const myProfile: RpcHandler = async (ctx) => {
  const p = await getRow("profiles", requireUser(ctx));
  if (!p) return null;
  return {
    full_name: p["full_name"],
    display_name: p["display_name"] ?? null,
    phone: p["phone"] ?? null,
    preferred_language: p["preferred_language"] ?? "en",
    contact_email: p["contact_email"] ?? true,
    contact_sms: p["contact_sms"] ?? false,
    contact_whatsapp: p["contact_whatsapp"] ?? false,
    avatar_url: p["avatar_url"] ?? null,
  };
};

/**
 * my_roles(): global roles, school roles from active memberships of active
 * schools (P3-01), and 'parent' for a claimed active guardian record (P3-04).
 */
const myRoles: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  if (!(await isAccountActive(uid))) return [];
  const [global, school, parent] = await Promise.all([
    globalRoles(uid),
    schoolRolesOf(uid),
    parentRoleOf(uid),
  ]);
  return [...new Set<string>([...global, ...school, ...(parent ? ["parent"] : [])])].sort();
};

const myAccountStatus: RpcHandler = async (ctx) => accountStatus(requireUser(ctx));

const updateMyProfile: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const a = ctx.args;
  const next = {
    full_name: trimmed(a["p_full_name"]),
    display_name: blankNull(a["p_display_name"]),
    phone: blankNull(a["p_phone"]),
    preferred_language: str(a["p_preferred_language"]) ?? "",
    contact_email: bool(a["p_contact_email"], true),
    contact_sms: bool(a["p_contact_sms"], false),
    contact_whatsapp: bool(a["p_contact_whatsapp"], false),
  };
  if (next.full_name.length < 1 || next.full_name.length > 100) {
    fail("LBR10", "Full name must be 1 to 100 characters");
  }
  if (next.display_name && next.display_name.length > 60) {
    fail("LBR11", "Display name must be at most 60 characters");
  }
  if (next.phone && !SA_MOBILE.test(next.phone)) fail("LBR12", "Not a South African mobile number");
  if (!LANGUAGES.includes(next.preferred_language)) fail("LBR13", "Language not supported");
  if (!next.phone && (next.contact_sms || next.contact_whatsapp)) {
    fail("LBR14", "SMS and WhatsApp need a mobile number");
  }

  return db().runTransaction(async (tx) => {
    const old = await getRow("profiles", uid, tx);
    if (!old) fail("P0002", "Profile not found");
    const changed = PROFILE_FIELDS.filter((k) => (old[k] ?? null) !== next[k]);
    if (changed.length === 0) return false;
    tx.update(ref("profiles", uid), { ...next, updated_at: now() });
    // Which fields changed, never the values (no phone numbers in the audit log).
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        action: "profile.update",
        entity_type: "user",
        entity_id: uid,
        after: { fields: changed },
      },
      tx,
    );
    return true;
  });
};

const setMyAvatar: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const path = str(ctx.args["p_path"]);
  if (path !== null) {
    const ok =
      path.split("/")[0] === uid &&
      (await getStorage().bucket().file(`avatars/${path}`).exists())[0];
    if (!ok) fail("LBR15", "That photo is not one of your uploads");
  }
  return db().runTransaction(async (tx) => {
    const old = await getRow("profiles", uid, tx);
    if (!old) fail("P0002", "Profile not found");
    if ((old["avatar_url"] ?? null) === path) return false;
    tx.update(ref("profiles", uid), { avatar_url: path, updated_at: now() });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        action: path === null ? "profile.photo_remove" : "profile.photo_set",
        entity_type: "user",
        entity_id: uid,
      },
      tx,
    );
    return true;
  });
};

// --- Platform administration (P2-03, P2-05, P2-06) --------------------------

/** Exact email only: admins can't list or browse every account. */
const adminFindUser: RpcHandler = async (ctx) => {
  await requirePlatformAdmin(ctx);
  const email = trimmed(ctx.args["p_email"]).toLowerCase();
  if (!email) return [];
  let user;
  try {
    user = await getAuth().getUserByEmail(email);
  } catch {
    return [];
  }
  const [profile, roles] = await Promise.all([getRow("profiles", user.uid), globalRoles(user.uid)]);
  return [
    {
      user_id: user.uid,
      email: user.email ?? email,
      full_name: (profile?.["full_name"] as string | undefined) ?? "",
      roles: roles.sort(),
    },
  ];
};

function changeRole(grant: boolean): RpcHandler {
  return async (ctx) => {
    const me = await requirePlatformAdmin(ctx);
    const reason = requireReason(ctx.args["p_reason"]);
    const target = trimmed(ctx.args["p_user_id"]);
    const role = ctx.args["p_role"];
    if (!isPlatformRole(role)) fail("22P02", "Unknown role");
    if (!grant && target === me && role === "platform_admin") {
      fail("LBR01", "You can't remove your own platform administrator role");
    }
    if (grant && !(await authUserOrNull(target))) fail("LBR03", "User not found");

    return db().runTransaction(async (tx) => {
      const doc = ref("user_roles", docId(target, role));
      const has = (await tx.get(doc)).exists;
      if (grant === has) return false;
      if (grant) tx.create(doc, { user_id: target, role });
      else tx.delete(doc);
      writeAudit(
        {
          actor_user_id: me,
          actor_role: "platform_admin",
          action: grant ? "role.grant" : "role.revoke",
          entity_type: "user",
          entity_id: target,
          ...(grant ? { after: { role } } : { before: { role } }),
          reason,
        },
        tx,
      );
      return true;
    });
  };
}

/** Replaces the admin's direct read of account_states. */
const adminGetAccountStatus: RpcHandler = async (ctx) => {
  await requirePlatformAdmin(ctx);
  return accountStatus(trimmed(ctx.args["p_user_id"]) || "-");
};

const adminSetAccountStatus: RpcHandler = async (ctx) => {
  const me = await requirePlatformAdmin(ctx);
  const reason = requireReason(ctx.args["p_reason"]);
  const target = trimmed(ctx.args["p_user_id"]);
  const status = ctx.args["p_status"] as AccountStatus;
  if (!ACCOUNT_STATUSES.includes(status)) fail("22P02", "Unknown status");
  if (target === me) fail("LBR20", "You can't change your own account's status");
  if (!(await authUserOrNull(target))) fail("LBR03", "User not found");

  return db().runTransaction(async (tx) => {
    const old = await accountStatus(target, tx);
    if (old === status) return false;
    tx.set(ref("account_states", target), {
      user_id: target,
      status,
      reason,
      changed_by: me,
      changed_at: now(),
    });
    writeAudit(
      {
        actor_user_id: me,
        actor_role: "platform_admin",
        action:
          status === "active"
            ? "account.reactivate"
            : status === "suspended"
              ? "account.suspend"
              : "account.deactivate",
        entity_type: "user",
        entity_id: target,
        before: { status: old },
        after: { status },
        reason,
      },
      tx,
    );
    return true;
  });
};

export async function emailsOf(uids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(uids.filter(Boolean))];
  const found = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 100) {
    const res = await getAuth().getUsers(unique.slice(i, i + 100).map((uid) => ({ uid })));
    for (const u of res.users) if (u.email) found.set(u.uid, u.email);
  }
  return found;
}

/** Newest first, filtered by action group and/or person, paged by id. */
export async function readAudit(options: {
  institutionId?: string | null;
  prefix: string | null;
  person: string | null;
  beforeId: number | null;
  limit: number;
}) {
  let q: FirebaseFirestore.Query = col("audit_log");
  if (options.institutionId) q = q.where("institution_id", "==", options.institutionId);
  q = q.orderBy("id", "desc");
  if (options.beforeId !== null) q = q.where("id", "<", options.beforeId);
  // Filtered in memory over a bounded window: Firestore can't OR actor/entity with a prefix.
  const found: FirebaseFirestore.DocumentData[] = [];
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  for (let scanned = 0; found.length < options.limit && scanned < 5000;) {
    const page: FirebaseFirestore.QuerySnapshot = await (cursor ? q.startAfter(cursor) : q)
      .limit(500)
      .get();
    for (const d of page.docs) {
      const r = d.data();
      if (options.prefix && !String(r["action"]).startsWith(options.prefix)) continue;
      if (
        options.person &&
        r["actor_user_id"] !== options.person &&
        r["entity_id"] !== options.person
      ) {
        continue;
      }
      found.push(r);
      if (found.length >= options.limit) break;
    }
    scanned += page.size;
    cursor = page.docs[page.docs.length - 1] ?? null;
    if (page.size < 500) break;
  }
  const emails = await emailsOf(
    found.flatMap((r) => [
      String(r["actor_user_id"] ?? ""),
      r["entity_type"] === "user" ? String(r["entity_id"]) : "",
    ]),
  );
  return found.map((r) => ({
    id: r["id"],
    occurred_at: iso(r["occurred_at"]) ?? new Date().toISOString(),
    action: r["action"],
    actor_email: emails.get(String(r["actor_user_id"] ?? "")) ?? null,
    actor_role: r["actor_role"] ?? null,
    entity_type: r["entity_type"],
    entity_id: r["entity_id"],
    target_email: r["entity_type"] === "user" ? (emails.get(String(r["entity_id"])) ?? null) : null,
    before: r["before"] ?? null,
    after: r["after"] ?? null,
    reason: r["reason"] ?? null,
  }));
}

const adminAuditLog: RpcHandler = async (ctx) => {
  await requirePlatformAdmin(ctx);
  return readAudit({
    prefix: str(ctx.args["p_action_prefix"]),
    person: str(ctx.args["p_user_id"]),
    beforeId: typeof ctx.args["p_before_id"] === "number" ? ctx.args["p_before_id"] : null,
    limit: Math.max(1, Math.min(Number(ctx.args["p_limit"] ?? 50) || 50, 100)),
  });
};

const adminMfaFactorCount: RpcHandler = async (ctx) => {
  await requirePlatformAdmin(ctx);
  const user = await authUserOrNull(trimmed(ctx.args["p_user_id"]));
  return user?.multiFactor?.enrolledFactors.length ?? 0;
};

/**
 * MFA recovery: another platform admin removes every authenticator of someone
 * who lost their phone (was the resetUserMfa server function). Audited as mfa.reset.
 */
const adminResetMfa: RpcHandler = async (ctx) => {
  const me = await requirePlatformAdmin(ctx);
  const target = trimmed(ctx.args["p_user_id"]);
  const reason = trimmed(ctx.args["p_reason"]);
  if (reason.length < 3 || reason.length > 500) fail("LBR02", "A reason is required");
  if (target === me) fail("LBR21", "You can't reset your own two-step sign-in");
  const user = await authUserOrNull(target);
  if (!user) fail("LBR03", "User not found");
  const removed = user.multiFactor?.enrolledFactors.length ?? 0;
  if (removed > 0) await getAuth().updateUser(target, { multiFactor: { enrolledFactors: null } });
  await writeAudit({
    actor_user_id: me,
    actor_role: "platform_admin",
    action: "mfa.reset",
    entity_type: "user",
    entity_id: target,
    before: { factors: removed },
    after: { factors: 0 },
    reason,
  });
  return { removed };
};

/** Keeps `rows` referenced for handlers that list user roles in later stages. */
export const userRolesOf = (uid: string) => rows(col("user_roles").where("user_id", "==", uid));

export const ACCOUNT_HANDLERS: Record<string, RpcHandler> = {
  ensure_my_profile: ensureMyProfile,
  my_profile: myProfile,
  my_roles: myRoles,
  my_account_status: myAccountStatus,
  update_my_profile: updateMyProfile,
  set_my_avatar: setMyAvatar,
  is_platform_admin: async (ctx) => isPlatformAdmin(ctx),
  admin_find_user: adminFindUser,
  admin_grant_role: changeRole(true),
  admin_revoke_role: changeRole(false),
  admin_get_account_status: adminGetAccountStatus,
  admin_set_account_status: adminSetAccountStatus,
  admin_audit_log: adminAuditLog,
  admin_mfa_factor_count: adminMfaFactorCount,
  admin_reset_mfa: adminResetMfa,
};
