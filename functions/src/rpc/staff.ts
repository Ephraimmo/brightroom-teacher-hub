/**
 * Teacher (staff) management within a school:
 * db/pending/P3-03-staff-management.sql (stage F2).
 *
 * Collection: membership_grades/{membership_id_grade_code}.
 * Memberships are keyed institution_user_role (tenancy.ts); that key is
 * also their `id`, so the app passes it back as membership_id.
 */
import type { Transaction } from "firebase-admin/firestore";

import { emailsOf, readAudit } from "./accounts.js";
import {
  blankNull,
  col,
  db,
  docId,
  getRow,
  iso,
  isPlatformAdmin,
  now,
  ref,
  requireReason,
  rows,
  str,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { gradeOrder, gradesOf, requireSchoolAdmin } from "./school-settings.js";
import { endTeachingFor } from "./teaching.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

export async function membershipGrades(membershipId: string): Promise<string[]> {
  const list = await rows(col("membership_grades").where("membership_id", "==", membershipId));
  return list.map((g) => String(g["grade_code"])).sort((a, b) => gradeOrder(a) - gradeOrder(b));
}

export const displayName = (p: Row | null, fallback = "") =>
  (p?.["display_name"] as string | null) || (p?.["full_name"] as string | null) || fallback;

const schoolStaff: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, id);
  const members = await rows(col("institution_memberships").where("institution_id", "==", id));
  const emails = await emailsOf(members.map((m) => String(m["user_id"])));
  const out = [];
  for (const m of members) {
    const uid = String(m["user_id"]);
    const p = await getRow("profiles", uid);
    out.push({
      membership_id: m.id,
      user_id: uid,
      email: emails.get(uid) ?? (p?.["email"] as string | undefined) ?? null,
      full_name: displayName(p),
      role: m["role"],
      status: m["status"],
      title: m["title"] ?? null,
      grades: await membershipGrades(String(m.id)),
      joined_at: iso(m["created_at"]),
      sortName: (p?.["full_name"] as string | undefined) ?? emails.get(uid) ?? "",
    });
  }
  return out
    .sort(
      (a, b) =>
        Number(a.status === "removed") - Number(b.status === "removed") ||
        String(a.role).localeCompare(String(b.role)) ||
        a.sortName.localeCompare(b.sortName),
    )
    .map(({ sortName: _s, ...rest }) => rest);
};

const schoolOpenInvitations: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, id);
  const list = await rows(
    col("invitations")
      .where("institution_id", "==", id)
      .where("accepted_at", "==", null)
      .where("revoked_at", "==", null),
  );
  return list
    .filter((inv) => (Date.parse(iso(inv["expires_at"]) ?? "") || 0) > Date.now())
    .map((inv) => ({
      id: inv.id,
      email: inv["email"],
      role: inv["role"],
      title: inv["title"] ?? null,
      expires_at: iso(inv["expires_at"]),
      created_at: iso(inv["created_at"]),
    }))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
};

const revokeInvitation: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_invitation_id"]);
  const inv = await getRow("invitations", id);
  if (!inv) fail("LBR03", "Invitation not found");
  const actor = await requireSchoolAdmin(ctx, String(inv["institution_id"]));
  return db().runTransaction(async (tx) => {
    const fresh = await getRow("invitations", id, tx);
    if (!fresh || fresh["accepted_at"] != null || fresh["revoked_at"] != null) return false;
    tx.update(ref("invitations", id), { revoked_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(inv["institution_id"]),
        action: "invitation.revoke",
        entity_type: "invitation",
        entity_id: id,
        before: { role: inv["role"] },
      },
      tx,
    );
    return true;
  });
};

/** managed_membership(): a membership in a school the caller manages, else LBR03. */
async function managedMembership(
  ctx: RpcContext,
  membershipId: string,
  tx?: Transaction,
): Promise<Row> {
  const m = await getRow("institution_memberships", membershipId, tx);
  if (
    !m ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(m["institution_id"]), tx)))
  ) {
    fail("LBR03", "Staff member not found");
  }
  return m;
}

const actorRoleFor = async (ctx: RpcContext) =>
  (await isPlatformAdmin(ctx)) ? "platform_admin" : "school_admin";

const updateStaffMember: RpcHandler = async (ctx) => {
  const m = await managedMembership(ctx, trimmed(ctx.args["p_membership_id"]));
  const institutionId = String(m["institution_id"]);
  const title = blankNull(ctx.args["p_title"]);
  const grades = Array.isArray(ctx.args["p_grades"])
    ? (ctx.args["p_grades"] as unknown[]).map(String)
    : [];
  if (title && title.length > 80) fail("LBR30", "Title too long", "title");
  const offered = await gradesOf(institutionId);
  if (grades.some((g) => !offered.includes(g))) {
    fail("LBR52", "Grade not offered by this school", "grades");
  }
  const actor = await actorRoleFor(ctx);
  await db().runTransaction(async (tx) => {
    const old = await rows(col("membership_grades").where("membership_id", "==", m.id), tx);
    tx.update(ref("institution_memberships", String(m.id)), { title, updated_at: now() });
    for (const g of old) tx.delete(ref("membership_grades", String(g.id)));
    for (const code of new Set(grades)) {
      tx.set(ref("membership_grades", docId(String(m.id), code)), {
        membership_id: m.id,
        grade_code: code,
      });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "staff.update",
        entity_type: "user",
        entity_id: String(m["user_id"]),
        after: { role: m["role"], title, grades },
      },
      tx,
    );
  });
  return null;
};

const setStaffStatus: RpcHandler = async (ctx) => {
  const membershipId = trimmed(ctx.args["p_membership_id"]);
  const reason = requireReason(ctx.args["p_reason"]);
  const status = str(ctx.args["p_status"]) ?? "";
  if (!["active", "suspended", "removed"].includes(status)) {
    fail("LBR30", "Invalid status", "status");
  }
  const actor = await actorRoleFor(ctx);
  return db().runTransaction(async (tx) => {
    const m = await managedMembership(ctx, membershipId, tx);
    if (m["user_id"] === ctx.uid) fail("LBR50", "You can't change your own membership");
    if (m["status"] === status) return false;
    if (m["role"] === "school_admin" && m["status"] === "active" && status !== "active") {
      const others = await rows(
        col("institution_memberships")
          .where("institution_id", "==", m["institution_id"])
          .where("role", "==", "school_admin")
          .where("status", "==", "active"),
        tx,
      );
      if (!others.some((o) => o.id !== m.id)) {
        fail("LBR51", "The school needs at least one active administrator");
      }
    }
    // Was the memberships_end_teaching trigger (P3-10): reads first, writes after.
    const endTeaching =
      m["status"] === "active" && (status === "suspended" || status === "removed")
        ? await endTeachingFor(membershipId, status, tx)
        : null;
    tx.update(ref("institution_memberships", membershipId), { status, updated_at: now() });
    endTeaching?.();
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(m["institution_id"]),
        action:
          status === "active"
            ? "staff.reactivate"
            : status === "suspended"
              ? "staff.suspend"
              : "staff.remove",
        entity_type: "user",
        entity_id: String(m["user_id"]),
        before: { role: m["role"], status: m["status"] },
        after: { role: m["role"], status },
        reason,
      },
      tx,
    );
    return true;
  });
};

const schoolAuditLog: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, id);
  return readAudit({
    institutionId: id,
    prefix: null,
    person: null,
    beforeId: typeof ctx.args["p_before_id"] === "number" ? ctx.args["p_before_id"] : null,
    limit: Math.max(1, Math.min(Number(ctx.args["p_limit"] ?? 50) || 50, 100)),
  });
};

export const STAFF_HANDLERS: Record<string, RpcHandler> = {
  school_staff: schoolStaff,
  school_open_invitations: schoolOpenInvitations,
  revoke_invitation: revokeInvitation,
  update_staff_member: updateStaffMember,
  set_staff_status: setStaffStatus,
  school_audit_log: schoolAuditLog,
};
