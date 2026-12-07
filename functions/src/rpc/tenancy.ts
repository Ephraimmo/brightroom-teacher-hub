/**
 * Schools and tenancy: db/pending/P3-01-schools-and-tenancy.sql (stage F2).
 *
 * Collections (same names and columns as the tables):
 *   institutions/{id}
 *   institution_memberships/{institution_id_user_id_role}   unique (institution, user, role)
 *   invitations/{id}
 *
 * Tenancy rule: every school-owned document carries institution_id and every
 * handler checks hasInstitutionRole() / isInstitutionMember() for THAT school.
 */
import { Timestamp, type Transaction } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  blankNull,
  col,
  confirmedEmail,
  db,
  docId,
  getRow,
  isAccountActive,
  iso,
  isMfaVerified,
  isPlatformAdmin,
  newId,
  now,
  ref,
  requirePlatformAdmin,
  requireReason,
  requireValidEmail,
  rows,
  str,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import type { RpcContext, RpcHandler } from "./types.js";

export type MembershipRole = "school_admin" | "teacher";
const INSTITUTION_TYPES = ["school", "tutoring_centre", "independent_teacher", "online_academy"];
const INSTITUTION_STATUSES = ["pending", "active", "suspended", "closed"];
export const PROVINCES = ["EC", "FS", "GP", "KZN", "LP", "MP", "NC", "NW", "WC"];
const DAY = 86_400_000;

export const membershipId = (institutionId: string, uid: string, role: string) =>
  docId(institutionId, uid, role);

async function activeInstitution(id: string, tx?: Transaction): Promise<Row | null> {
  const inst = await getRow("institutions", id, tx);
  return inst && inst["status"] === "active" ? inst : null;
}

/**
 * has_institution_role(): active member of an active school with one of these
 * roles. School admin powers also need an MFA-verified session.
 */
export async function hasInstitutionRole(
  ctx: RpcContext,
  institutionId: string | null | undefined,
  roles: MembershipRole[],
  tx?: Transaction,
): Promise<boolean> {
  if (!ctx.uid || !institutionId || !(await isAccountActive(ctx.uid, tx))) return false;
  if (!(await activeInstitution(institutionId, tx))) return false;
  for (const role of roles) {
    if (role === "school_admin" && !isMfaVerified(ctx)) continue;
    const m = await getRow(
      "institution_memberships",
      membershipId(institutionId, ctx.uid, role),
      tx,
    );
    if (m && m["status"] === "active") return true;
  }
  return false;
}

export const isSchoolAdmin = (
  ctx: RpcContext,
  institutionId: string | null | undefined,
  tx?: Transaction,
) => hasInstitutionRole(ctx, institutionId, ["school_admin"], tx);

/** Any active member (MFA not needed just to see the school's name). */
export async function isInstitutionMember(
  ctx: RpcContext,
  institutionId: string | null | undefined,
  tx?: Transaction,
): Promise<boolean> {
  if (!ctx.uid || !institutionId || !(await isAccountActive(ctx.uid, tx))) return false;
  if (!(await activeInstitution(institutionId, tx))) return false;
  const list = await rows(
    col("institution_memberships")
      .where("institution_id", "==", institutionId)
      .where("user_id", "==", ctx.uid)
      .where("status", "==", "active")
      .limit(1),
    tx,
  );
  return list.length > 0;
}

/** Platform admin, or this school's admin: the actor role written to the audit log. */
export async function adminActorRole(
  ctx: RpcContext,
  institutionId: string,
  message = "Only this school's administrators can do this",
): Promise<"platform_admin" | "school_admin"> {
  if (await isPlatformAdmin(ctx)) return "platform_admin";
  if (await isSchoolAdmin(ctx, institutionId)) return "school_admin";
  return fail("42501", message);
}

/** Active memberships of active schools (for my_roles and my_institutions). */
export async function activeMemberships(uid: string): Promise<(Row & { institution: Row })[]> {
  const list = await rows(
    col("institution_memberships").where("user_id", "==", uid).where("status", "==", "active"),
  );
  const out: (Row & { institution: Row })[] = [];
  for (const m of list) {
    const inst = await activeInstitution(String(m["institution_id"]));
    if (inst) out.push({ ...m, institution: inst });
  }
  return out;
}

export async function schoolRolesOf(uid: string): Promise<MembershipRole[]> {
  return (await activeMemberships(uid)).map((m) => m["role"] as MembershipRole);
}

// --- Handlers -------------------------------------------------------------------

const myInstitutions: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  if (!(await isAccountActive(uid))) return [];
  return (await activeMemberships(uid))
    .map((m) => ({
      institution_id: m["institution_id"],
      name: m.institution["name"],
      role: m["role"],
      title: m["title"] ?? null,
    }))
    .sort(
      (a, b) =>
        String(a.name).localeCompare(String(b.name)) ||
        String(a.role).localeCompare(String(b.role)),
    );
};

function validEmis(v: string | null) {
  if (v !== null && !/^[0-9]{6,12}$/.test(v)) fail("LBR30", "Invalid EMIS number", "emis_number");
  return v;
}

const adminRegisterInstitution: RpcHandler = async (ctx) => {
  const me = await requirePlatformAdmin(ctx);
  const a = ctx.args;
  const reason = requireReason(a["p_reason"]);
  const name = trimmed(a["p_name"]);
  const emis = validEmis(blankNull(a["p_emis_number"]));
  let email = blankNull(a["p_contact_email"]);
  const phone = blankNull(a["p_contact_phone"]);
  const province = str(a["p_province"]);
  const type = str(a["p_type"]) ?? "school";
  if (name.length < 2 || name.length > 150) fail("LBR30", "Invalid name", "name");
  if (!province || !PROVINCES.includes(province)) fail("LBR30", "Invalid province", "province");
  if (!INSTITUTION_TYPES.includes(type)) fail("22P02", "Unknown type");
  if (email !== null) email = requireValidEmail(email, "contact_email");
  if (phone !== null && !/^\+27[0-9]{9}$/.test(phone)) {
    fail("LBR30", "Invalid phone", "contact_phone");
  }
  const firstAdmin = requireValidEmail(a["p_first_admin_email"], "first_admin_email");

  const id = newId();
  await db().runTransaction(async (tx) => {
    if (emis) {
      const taken = await rows(col("institutions").where("emis_number", "==", emis).limit(1), tx);
      if (taken.length) fail("23505", "EMIS number already registered", "emis_number");
    }
    tx.create(ref("institutions", id), {
      id,
      name,
      type,
      status: "active",
      emis_number: emis,
      province,
      district: null,
      address: null,
      contact_email: email,
      contact_phone: phone,
      timezone: "Africa/Johannesburg",
      settings: {},
      created_by: me,
      created_at: now(),
      updated_at: now(),
    });
    const invId = newId();
    tx.create(
      ref("invitations", invId),
      newInvitation(invId, id, firstAdmin, "school_admin", null, me),
    );
    writeAudit(
      {
        actor_user_id: me,
        actor_role: "platform_admin",
        institution_id: id,
        action: "institution.register",
        entity_type: "institution",
        entity_id: id,
        after: { name, first_admin_invited: true },
        reason,
      },
      tx,
    );
  });
  return id;
};

const adminSetInstitutionStatus: RpcHandler = async (ctx) => {
  const me = await requirePlatformAdmin(ctx);
  const reason = requireReason(ctx.args["p_reason"]);
  const id = trimmed(ctx.args["p_institution_id"]);
  const status = str(ctx.args["p_status"]) ?? "";
  if (!INSTITUTION_STATUSES.includes(status)) fail("22P02", "Unknown status");
  return db().runTransaction(async (tx) => {
    const inst = await getRow("institutions", id, tx);
    if (!inst) fail("LBR03", "School not found");
    if (inst["status"] === status) return false;
    tx.update(ref("institutions", id), { status, updated_at: now() });
    writeAudit(
      {
        actor_user_id: me,
        actor_role: "platform_admin",
        institution_id: id,
        action: "institution.status",
        entity_type: "institution",
        entity_id: id,
        before: { status: inst["status"] },
        after: { status },
        reason,
      },
      tx,
    );
    return true;
  });
};

function newInvitation(
  id: string,
  institutionId: string,
  email: string,
  role: MembershipRole,
  title: string | null,
  by: string,
) {
  return {
    id,
    institution_id: institutionId,
    email,
    role,
    title,
    invited_by: by,
    created_at: now(),
    expires_at: Timestamp.fromMillis(Date.now() + 14 * DAY),
    accepted_at: null,
    accepted_by: null,
    revoked_at: null,
  };
}

/** Open = not accepted and not revoked (expired ones still count, as in the unique index). */
export const openInvitations = (institutionId: string, email: string, role: string) =>
  col("invitations")
    .where("institution_id", "==", institutionId)
    .where("email", "==", email)
    .where("role", "==", role)
    .where("accepted_at", "==", null)
    .where("revoked_at", "==", null);

/** Is someone with this email already an active member with this role? */
export async function activeMemberWithEmail(
  institutionId: string,
  email: string,
  role: string,
): Promise<boolean> {
  const members = await rows(
    col("institution_memberships")
      .where("institution_id", "==", institutionId)
      .where("role", "==", role)
      .where("status", "==", "active"),
  );
  for (const m of members) {
    const p = await getRow("profiles", String(m["user_id"]));
    if (p && String(p["email"] ?? "").toLowerCase() === email) return true;
  }
  return false;
}

/** Re-inviting the same email for the same role renews the open invitation. */
const createInvitation: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actorRole = await adminActorRole(
    ctx,
    institutionId,
    "Only this school's administrators can invite people",
  );
  const email = requireValidEmail(ctx.args["p_email"], "email");
  const role = str(ctx.args["p_role"]) as MembershipRole;
  if (role !== "school_admin" && role !== "teacher") fail("22P02", "Unknown role");
  const title = str(ctx.args["p_title"]);
  if (title !== null && title.length > 80) fail("LBR30", "Title too long", "title");
  if (await activeMemberWithEmail(institutionId, email, role)) fail("LBR36", "Already a member");

  const me = ctx.uid!;
  return db().runTransaction(async (tx) => {
    const open = await rows(openInvitations(institutionId, email, role).limit(1), tx);
    let id: string;
    if (open[0]) {
      id = String(open[0].id);
      tx.update(ref("invitations", id), {
        expires_at: Timestamp.fromMillis(Date.now() + 14 * DAY),
        title: title ?? open[0]["title"] ?? null,
        invited_by: me,
      });
    } else {
      id = newId();
      tx.create(ref("invitations", id), newInvitation(id, institutionId, email, role, title, me));
    }
    writeAudit(
      {
        actor_user_id: me,
        actor_role: actorRole,
        institution_id: institutionId,
        action: "invitation.create",
        entity_type: "invitation",
        entity_id: id,
        after: { role },
      },
      tx,
    );
    return id;
  });
};

const usable = (inv: Row) =>
  inv["accepted_at"] == null &&
  inv["revoked_at"] == null &&
  (inv["expires_at"] as Timestamp).toMillis() > Date.now();

/** Open invitations for the signed-in person's confirmed email. */
const myInvitations: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const email = confirmedEmail(ctx);
  if (!email || !(await isAccountActive(uid))) return [];
  const list = (await rows(col("invitations").where("email", "==", email))).filter(usable);
  const out = [];
  for (const inv of list) {
    const inst = await activeInstitution(String(inv["institution_id"]));
    if (!inst) continue;
    out.push({
      id: inv.id,
      institution_name: inst["name"],
      role: inv["role"],
      title: inv["title"] ?? null,
      expires_at: iso(inv["expires_at"]),
      created_at: iso(inv["created_at"]) ?? "",
    });
  }
  return out
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(({ created_at: _c, ...rest }) => rest);
};

const acceptInvitation: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const email = confirmedEmail(ctx);
  const id = trimmed(ctx.args["p_invitation_id"]);
  return db().runTransaction(async (tx) => {
    const inv = await getRow("invitations", id, tx);
    const ok =
      inv &&
      email &&
      inv["email"] === email &&
      usable(inv) &&
      (await activeInstitution(String(inv["institution_id"]), tx)) &&
      (await isAccountActive(uid, tx));
    if (!ok || !inv) fail("LBR35", "This invitation can't be used");
    const institutionId = String(inv["institution_id"]);
    const role = String(inv["role"]);
    const mRef = ref("institution_memberships", membershipId(institutionId, uid, role));
    const existing = await tx.get(mRef);
    if (existing.exists) {
      tx.update(mRef, {
        status: "active",
        title: inv["title"] ?? existing.get("title") ?? null,
        updated_at: now(),
      });
    } else {
      tx.create(mRef, {
        id: mRef.id,
        institution_id: institutionId,
        user_id: uid,
        role,
        status: "active",
        title: inv["title"] ?? null,
        invited_by: inv["invited_by"] ?? null,
        created_at: now(),
        updated_at: now(),
      });
    }
    tx.update(ref("invitations", id), { accepted_at: now(), accepted_by: uid });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        institution_id: institutionId,
        action: "invitation.accept",
        entity_type: "user",
        entity_id: uid,
        after: { role },
      },
      tx,
    );
    return mRef.id;
  });
};

/**
 * Replaces the app's direct read of institutions: platform admins see every
 * school, others the active schools they're members of (as the RLS policy did).
 */
const listInstitutions: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const all = (await isPlatformAdmin(ctx))
    ? await rows(col("institutions"))
    : (await activeMemberships(uid)).map((m) => m.institution);
  const seen = new Set<string>();
  return all
    .filter((i) => !seen.has(String(i.id)) && seen.add(String(i.id)))
    .map((i) => ({
      id: i.id,
      name: i["name"],
      type: i["type"],
      status: i["status"],
      emis_number: i["emis_number"] ?? null,
      province: i["province"] ?? null,
      contact_email: i["contact_email"] ?? null,
      contact_phone: i["contact_phone"] ?? null,
      created_at: iso(i["created_at"]),
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
};

export const TENANCY_HANDLERS: Record<string, RpcHandler> = {
  list_institutions: listInstitutions,
  my_institutions: myInstitutions,
  admin_register_institution: adminRegisterInstitution,
  admin_set_institution_status: adminSetInstitutionStatus,
  create_invitation: createInvitation,
  my_invitations: myInvitations,
  accept_invitation: acceptInvitation,
};
