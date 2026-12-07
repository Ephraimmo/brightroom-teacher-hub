/**
 * Parent and guardian records: db/pending/P3-04-guardians.sql (stage F2).
 *
 * Collection: guardians/{id}. Sensitive: only the school's admins, platform
 * admins and the parent themself can read a record (no direct client reads;
 * Firestore rules deny). The audit log lists which fields changed, never
 * contact details. Records are archived, never deleted.
 */
import type { Transaction } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  bool,
  col,
  confirmedEmail,
  db,
  getRow,
  isAccountActive,
  isPlatformAdmin,
  newId,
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
import { requireSchoolAdmin } from "./school-settings.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const RELATIONS = ["mother", "father", "guardian", "grandparent", "foster_parent", "other"];
const LANGUAGES = ["en", "af", "zu", "xh", "st", "tn", "nso", "ts", "ss", "ve", "nr"];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SA_MOBILE = /^\+27[678][0-9]{8}$/;

export const guardianRow = (id: string, tx?: Transaction) => getRow("guardians", id, tx);

/** Active guardian records claimed by this user, in active schools. */
export async function myGuardianIds(uid: string): Promise<string[]> {
  if (!(await isAccountActive(uid))) return [];
  const list = await rows(
    col("guardians").where("user_id", "==", uid).where("status", "==", "active"),
  );
  const out: string[] = [];
  for (const g of list) {
    const inst = await getRow("institutions", String(g["institution_id"]));
    if (inst?.["status"] === "active") out.push(String(g.id));
  }
  return out;
}

/** my_roles(): 'parent' when the user has claimed an active record. */
export async function parentRoleOf(uid: string): Promise<boolean> {
  return (await myGuardianIds(uid)).length > 0;
}

interface Details {
  first_name: string;
  last_name: string;
  relationship: string;
  email: string | null;
  phone: string | null;
  preferred_language: string;
  contact_email: boolean;
  contact_sms: boolean;
  contact_whatsapp: boolean;
}

/** check_guardian_details() plus the relationship check. */
function details(a: Record<string, unknown>): Details {
  const d: Details = {
    first_name: trimmed(a["p_first_name"]),
    last_name: trimmed(a["p_last_name"]),
    relationship: str(a["p_relationship"]) ?? "",
    email: trimmed(a["p_email"]).toLowerCase() || null,
    phone: trimmed(a["p_phone"]) || null,
    preferred_language: str(a["p_language"]) ?? "",
    contact_email: bool(a["p_contact_email"], false),
    contact_sms: bool(a["p_contact_sms"], false),
    contact_whatsapp: bool(a["p_contact_whatsapp"], false),
  };
  if (d.first_name.length < 1 || d.first_name.length > 80) {
    fail("LBR60", "Invalid first name", "first_name");
  }
  if (d.last_name.length < 1 || d.last_name.length > 80)
    fail("LBR60", "Invalid last name", "last_name");
  if (d.email && !EMAIL.test(d.email)) fail("LBR60", "Invalid email", "email");
  if (d.phone && !SA_MOBILE.test(d.phone)) fail("LBR60", "Invalid mobile", "phone");
  if (!d.email && !d.phone) fail("LBR60", "Email or mobile needed", "email");
  if (!LANGUAGES.includes(d.preferred_language)) fail("LBR60", "Invalid language", "language");
  if (d.contact_email && !d.email) fail("LBR60", "Email contact needs an email", "contact");
  if ((d.contact_sms || d.contact_whatsapp) && !d.phone) {
    fail("LBR60", "SMS and WhatsApp need a mobile", "contact");
  }
  if (!RELATIONS.includes(d.relationship)) fail("LBR60", "Choose a relationship", "relationship");
  return d;
}

/** Another active record at this school already has this email? */
async function emailTaken(
  institutionId: string,
  email: string,
  exceptId: string | null,
  tx: Transaction,
): Promise<boolean> {
  const list = await rows(
    col("guardians")
      .where("institution_id", "==", institutionId)
      .where("email", "==", email)
      .where("status", "==", "active"),
    tx,
  );
  return list.some((g) => g.id !== exceptId);
}

const addGuardian: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const d = details(ctx.args);
  const id = newId();
  await db().runTransaction(async (tx) => {
    if (d.email && (await emailTaken(institutionId, d.email, null, tx))) {
      fail("LBR61", "Email already on a parent record", "email");
    }
    tx.create(ref("guardians", id), {
      id,
      institution_id: institutionId,
      user_id: null,
      ...d,
      status: "active",
      created_by: ctx.uid,
      created_at: now(),
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "guardian.add",
        entity_type: "guardian",
        entity_id: id,
        after: {
          relationship: d.relationship,
          has_email: d.email !== null,
          has_phone: d.phone !== null,
        },
      },
      tx,
    );
  });
  return id;
};

/** managed_guardian(): a record in a school the caller manages, else LBR03. */
async function managedGuardian(ctx: RpcContext, id: string, tx?: Transaction): Promise<Row> {
  const g = await guardianRow(id, tx);
  if (
    !g ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(g["institution_id"]), tx)))
  ) {
    fail("LBR03", "Parent record not found");
  }
  return g;
}

const actorRoleFor = async (ctx: RpcContext) =>
  (await isPlatformAdmin(ctx)) ? "platform_admin" : "school_admin";

const updateGuardian: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_guardian_id"]);
  const d = details(ctx.args);
  const actor = await actorRoleFor(ctx);
  return db().runTransaction(async (tx) => {
    const g = await managedGuardian(ctx, id, tx);
    if (g["user_id"] && d.email !== (g["email"] ?? null)) {
      fail("LBR60", "Email is fixed once the parent has an account", "email");
    }
    if (
      d.email &&
      d.email !== (g["email"] ?? null) &&
      (await emailTaken(String(g["institution_id"]), d.email, id, tx))
    ) {
      fail("LBR61", "Email already on a parent record", "email");
    }
    const changed = (Object.keys(d) as (keyof Details)[]).filter((k) => (g[k] ?? null) !== d[k]);
    if (changed.length === 0) return false;
    tx.update(ref("guardians", id), { ...d, updated_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(g["institution_id"]),
        action: "guardian.update",
        entity_type: "guardian",
        entity_id: id,
        after: { fields: changed },
      },
      tx,
    );
    return true;
  });
};

const setGuardianStatus: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_guardian_id"]);
  const reason = requireReason(ctx.args["p_reason"]);
  const status = str(ctx.args["p_status"]) ?? "";
  if (status !== "active" && status !== "archived") fail("22P02", "Unknown status");
  const actor = await actorRoleFor(ctx);
  return db().runTransaction(async (tx) => {
    const g = await managedGuardian(ctx, id, tx);
    if (g["status"] === status) return false;
    if (
      status === "active" &&
      g["email"] &&
      (await emailTaken(String(g["institution_id"]), String(g["email"]), id, tx))
    ) {
      fail("LBR61", "Email already on a parent record", "email");
    }
    tx.update(ref("guardians", id), { status, updated_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(g["institution_id"]),
        action: status === "archived" ? "guardian.archive" : "guardian.restore",
        entity_type: "guardian",
        entity_id: id,
        before: { status: g["status"] },
        after: { status },
        reason,
      },
      tx,
    );
    return true;
  });
};

const schoolGuardians: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  const list = await rows(col("guardians").where("institution_id", "==", institutionId));
  return list
    .sort(
      (a, b) =>
        Number(a["status"] === "archived") - Number(b["status"] === "archived") ||
        String(a["last_name"]).localeCompare(String(b["last_name"])) ||
        String(a["first_name"]).localeCompare(String(b["first_name"])),
    )
    .map((g) => ({
      id: g.id,
      first_name: g["first_name"],
      last_name: g["last_name"],
      relationship: g["relationship"],
      email: g["email"] ?? null,
      phone: g["phone"] ?? null,
      preferred_language: g["preferred_language"],
      contact_email: Boolean(g["contact_email"]),
      contact_sms: Boolean(g["contact_sms"]),
      contact_whatsapp: Boolean(g["contact_whatsapp"]),
      status: g["status"],
      has_account: Boolean(g["user_id"]),
    }));
};

/** Unclaimed active records for my confirmed email, in active schools. */
async function claimable(ctx: RpcContext, tx?: Transaction): Promise<Row[]> {
  const uid = requireUser(ctx);
  const email = confirmedEmail(ctx);
  if (!email || !(await isAccountActive(uid, tx))) return [];
  const list = await rows(
    col("guardians").where("email", "==", email).where("status", "==", "active"),
    tx,
  );
  const out: Row[] = [];
  for (const g of list) {
    if (g["user_id"]) continue;
    const inst = await getRow("institutions", String(g["institution_id"]), tx);
    if (inst?.["status"] === "active") out.push({ ...g, institution_name: inst["name"] });
  }
  return out;
}

const myGuardianInvitations: RpcHandler = async (ctx) =>
  (await claimable(ctx))
    .map((g) => ({
      id: g.id,
      institution_name: g["institution_name"],
      first_name: g["first_name"],
      last_name: g["last_name"],
    }))
    .sort((a, b) => String(a.institution_name).localeCompare(String(b.institution_name)));

const claimGuardianRecord: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const id = trimmed(ctx.args["p_guardian_id"]);
  await db().runTransaction(async (tx) => {
    const g = (await claimable(ctx, tx)).find((x) => x.id === id);
    if (!g) fail("LBR62", "This parent record can't be claimed");
    tx.update(ref("guardians", id), { user_id: uid, updated_at: now() });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        institution_id: String(g["institution_id"]),
        action: "guardian.claim",
        entity_type: "guardian",
        entity_id: id,
      },
      tx,
    );
  });
  return null;
};

export const GUARDIAN_HANDLERS: Record<string, RpcHandler> = {
  add_guardian: addGuardian,
  update_guardian: updateGuardian,
  set_guardian_status: setGuardianStatus,
  school_guardians: schoolGuardians,
  my_guardian_invitations: myGuardianInvitations,
  claim_guardian_record: claimGuardianRecord,
};
