/**
 * Linking children to a parent account with one-time codes:
 * db/pending/P3-06-link-children.sql (stage F2).
 *
 * Collections: learner_link_codes/{id} (only SHA-256 hashes of codes),
 * link_code_attempts/{id}. A code works once, expires after 14 days, only the
 * newest per learner works, and five wrong codes in an hour lock the parent
 * out for the rest of that hour. link_child_with_code returns
 * linked | already_linked | invalid | locked (not raised, so failed tries count).
 */
import { createHash, randomBytes } from "node:crypto";

import { Timestamp } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  col,
  confirmedEmail,
  db,
  docId,
  getRow,
  isAccountActive,
  iso,
  isPlatformAdmin,
  newId,
  now,
  ref,
  rows,
  str,
  trimmed,
  writeAudit,
} from "./core.js";
import { fail } from "./fail.js";
import { activeEnrolment, learnerRow, managedLearner } from "./learners.js";
import { requireSchoolAdmin } from "./school-settings.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const DAY = 86_400_000;
const RELATIONS = ["mother", "father", "guardian", "grandparent", "foster_parent", "other"];
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const normalizeLinkCode = (code: unknown) =>
  String(code ?? "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
export const hashLinkCode = (code: unknown) =>
  createHash("sha256").update(normalizeLinkCode(code), "utf8").digest("hex");

function newLinkCode(): string {
  const bytes = randomBytes(8);
  let code = "";
  for (const b of bytes) code += ALPHABET[b % 32];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

const actorRoleFor = async (ctx: RpcContext) =>
  (await isPlatformAdmin(ctx)) ? "platform_admin" : "school_admin";

const issueLinkCode: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await actorRoleFor(ctx);
  return db().runTransaction(async (tx) => {
    await managedLearner(ctx, learnerId, institutionId, tx);
    if (!(await activeEnrolment(learnerId, institutionId, tx))) {
      fail("LBR80", "Learner is not enrolled here");
    }
    const open = await rows(
      col("learner_link_codes")
        .where("learner_id", "==", learnerId)
        .where("institution_id", "==", institutionId)
        .where("used_at", "==", null)
        .where("revoked_at", "==", null),
      tx,
    );
    // Hashes are unique: retry the (vanishingly rare) collision.
    let code = newLinkCode();
    for (let i = 0; i < 5; i++) {
      const clash = await rows(
        col("learner_link_codes").where("code_hash", "==", hashLinkCode(code)).limit(1),
        tx,
      );
      if (clash.length === 0) break;
      code = newLinkCode();
    }
    for (const c of open) tx.update(ref("learner_link_codes", String(c.id)), { revoked_at: now() });
    const expires = Timestamp.fromMillis(Date.now() + 14 * DAY);
    const id = newId();
    tx.create(ref("learner_link_codes", id), {
      id,
      learner_id: learnerId,
      institution_id: institutionId,
      code_hash: hashLinkCode(code),
      expires_at: expires,
      used_at: null,
      used_by: null,
      revoked_at: null,
      created_by: ctx.uid,
      created_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "learner.link_code_issue",
        entity_type: "learner",
        entity_id: learnerId,
        after: { expires_at: iso(expires) },
      },
      tx,
    );
    return [{ code, expires_at: iso(expires) }];
  });
};

const learnerOpenLinkCode: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  const open = (
    await rows(
      col("learner_link_codes")
        .where("learner_id", "==", learnerId)
        .where("institution_id", "==", institutionId)
        .where("used_at", "==", null)
        .where("revoked_at", "==", null),
    )
  )
    .filter((c) => (c["expires_at"] as Timestamp).toMillis() > Date.now())
    .sort((a, b) => String(iso(b["created_at"])).localeCompare(String(iso(a["created_at"]))));
  return open.slice(0, 1).map((c) => ({
    id: c.id,
    created_at: iso(c["created_at"]),
    expires_at: iso(c["expires_at"]),
  }));
};

const revokeLinkCode: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_code_id"]);
  const actor = await actorRoleFor(ctx);
  return db().runTransaction(async (tx) => {
    const c = await getRow("learner_link_codes", id, tx);
    if (
      !c ||
      !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(c["institution_id"]), tx)))
    ) {
      fail("LBR03", "Code not found");
    }
    if (c["used_at"] != null || c["revoked_at"] != null) return false;
    tx.update(ref("learner_link_codes", id), { revoked_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(c["institution_id"]),
        action: "learner.link_code_revoke",
        entity_type: "learner",
        entity_id: String(c["learner_id"]),
      },
      tx,
    );
    return true;
  });
};

const attempt = (uid: string, succeeded: boolean) => {
  const id = newId();
  return {
    ref: ref("link_code_attempts", id),
    row: { id, user_id: uid, succeeded, attempted_at: now() },
  };
};

const linkChildWithCode: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  if (!(await isAccountActive(uid))) fail("42501", "Sign in first");
  const relationship = str(ctx.args["p_relationship"]);
  if (!relationship || !RELATIONS.includes(relationship)) {
    fail("LBR60", "Choose a relationship", "relationship");
  }
  const email = confirmedEmail(ctx);
  if (!email) fail("LBR82", "Confirm your email first");

  const failures = (
    await rows(
      col("link_code_attempts").where("user_id", "==", uid).where("succeeded", "==", false),
    )
  ).filter((a) => (Date.parse(iso(a["attempted_at"]) ?? "") || 0) > Date.now() - 3_600_000).length;
  if (failures >= 5)
    return [{ status: "locked", learner_first_name: null, institution_name: null }];

  const hash = hashLinkCode(ctx.args["p_code"]);
  return db().runTransaction(async (tx) => {
    const found = (
      await rows(col("learner_link_codes").where("code_hash", "==", hash).limit(1), tx)
    )[0];
    const inst = found ? await getRow("institutions", String(found["institution_id"]), tx) : null;
    const usable =
      found &&
      found["used_at"] == null &&
      found["revoked_at"] == null &&
      (found["expires_at"] as Timestamp).toMillis() > Date.now() &&
      inst?.["status"] === "active" &&
      (await activeEnrolment(String(found["learner_id"]), String(found["institution_id"]), tx));
    if (!usable || !found || !inst) {
      const a = attempt(uid, false);
      tx.create(a.ref, a.row);
      return [{ status: "invalid", learner_first_name: null, institution_name: null }];
    }
    const learnerId = String(found["learner_id"]);
    const institutionId = String(found["institution_id"]);
    const l = await learnerRow(learnerId, tx);
    const firstName = (l?.["preferred_name"] as string | null) || (l?.["first_name"] as string);
    const links = await rows(col("learner_guardians").where("learner_id", "==", learnerId), tx);

    // Already linked through one of my active records?
    for (const link of links) {
      const g = await getRow("guardians", String(link["guardian_id"]), tx);
      if (g && g["user_id"] === uid && g["status"] === "active") {
        return [
          {
            status: "already_linked",
            learner_first_name: firstName,
            institution_name: inst["name"],
          },
        ];
      }
    }

    // My record at this school, else an unclaimed one with my email, else a new one.
    const mine = await rows(
      col("guardians")
        .where("institution_id", "==", institutionId)
        .where("user_id", "==", uid)
        .where("status", "==", "active")
        .limit(1),
      tx,
    );
    let guardianId = (mine[0]?.id as string | undefined) ?? null;
    let claimId: string | null = null;
    if (!guardianId) {
      const byEmail = await rows(
        col("guardians")
          .where("institution_id", "==", institutionId)
          .where("email", "==", email)
          .where("status", "==", "active"),
        tx,
      );
      const unclaimed = byEmail.find((g) => !g["user_id"]);
      if (unclaimed) {
        guardianId = String(unclaimed.id);
        claimId = guardianId;
      }
    }
    let created: Record<string, unknown> | null = null;
    if (!guardianId) {
      const profile = await getRow("profiles", uid, tx);
      const name = trimmed(profile?.["full_name"]) || email.split("@")[0]!;
      const parts = name.split(/\s+/);
      const first = (parts.length > 1 ? parts.slice(0, -1).join(" ") : name).slice(0, 80);
      const last = (parts.length > 1 ? parts[parts.length - 1]! : name).slice(0, 80);
      guardianId = newId();
      created = {
        id: guardianId,
        institution_id: institutionId,
        user_id: uid,
        first_name: first,
        last_name: last,
        relationship,
        email,
        phone: null,
        preferred_language: (profile?.["preferred_language"] as string | undefined) ?? "en",
        contact_email: true,
        contact_sms: false,
        contact_whatsapp: false,
        status: "active",
        created_by: uid,
        created_at: now(),
        updated_at: now(),
      };
    }

    // All reads done: now write.
    if (claimId) tx.update(ref("guardians", claimId), { user_id: uid, updated_at: now() });
    if (created) tx.create(ref("guardians", guardianId), created);
    const linkRef = ref("learner_guardians", docId(learnerId, guardianId));
    if (!links.some((x) => x["guardian_id"] === guardianId)) {
      tx.create(linkRef, {
        learner_id: learnerId,
        guardian_id: guardianId,
        institution_id: institutionId,
        is_primary: !links.some((x) => x["is_primary"]),
        relationship,
        linked_via: "code",
        created_by: uid,
        created_at: now(),
      });
    }
    tx.update(ref("learner_link_codes", String(found.id)), { used_at: now(), used_by: uid });
    const a = attempt(uid, true);
    tx.create(a.ref, a.row);
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        institution_id: institutionId,
        action: "learner.parent_link",
        entity_type: "learner",
        entity_id: learnerId,
        after: { relationship, via: "code" },
      },
      tx,
    );
    return [{ status: "linked", learner_first_name: firstName, institution_name: inst["name"] }];
  });
};

export const LINK_CHILDREN_HANDLERS: Record<string, RpcHandler> = {
  issue_link_code: issueLinkCode,
  learner_open_link_code: learnerOpenLinkCode,
  revoke_link_code: revokeLinkCode,
  link_child_with_code: linkChildWithCode,
};
