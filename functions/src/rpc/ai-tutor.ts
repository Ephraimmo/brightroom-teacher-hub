/**
 * Who may restrict the learner AI tutor (tracker P10-02), on top of the
 * platform and school switches in ai.ts:
 *   - a teacher switches it off for a class and subject they teach (or a
 *     school admin for any class at the school);
 *   - a parent switches it off for their own child.
 * ai.ts asks tutorBlock() before every tutor request.
 *
 * Collections:
 *   ai_tutor_classes/{class_id_subject}  class_id, institution_id, subject_code, enabled, updated_by, updated_at
 *   ai_tutor_family/{learner_id}         learner_id, enabled, updated_by, updated_at
 *
 * Not tested (developed only).
 */
import { teachesClassSubject } from "./assignments.js";
import { requireUser } from "./auth.js";
import { col, db, docId, getRow, iso, now, ref, rows, str, trimmed, writeAudit } from "./core.js";
import { fail } from "./fail.js";
import { currentClassMemberships, isLinkedGuardian } from "./learners.js";
import { isInstitutionMember, isSchoolAdmin } from "./tenancy.js";
import type { RpcHandler } from "./types.js";

export type TutorBlock = "parent_off" | "teacher_off" | "subject_needed" | "not_my_subject";

/** Whether the tutor is switched off for this learner and subject. */
export async function tutorBlock(
  learnerId: string,
  school: string,
  subject: string | null,
): Promise<TutorBlock | null> {
  if ((await getRow("ai_tutor_family", learnerId))?.["enabled"] === false) return "parent_off";
  if (!subject) return "subject_needed";
  const mine = await rows(col("learner_subjects").where("learner_id", "==", learnerId));
  if (!mine.some((s) => s["subject_code"] === subject)) return "not_my_subject";
  for (const m of await currentClassMemberships(learnerId, school)) {
    const p = await getRow("ai_tutor_classes", docId(String(m["class_id"]), subject));
    if (p?.["enabled"] === false) return "teacher_off";
  }
  return null;
}

/** tutor_class_policies(p_class_ids): the switched-off class subjects, for staff of each class's school. */
const tutorClassPolicies: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const ids = Array.isArray(ctx.args["p_class_ids"])
    ? [...new Set((ctx.args["p_class_ids"] as unknown[]).map(String))].slice(0, 50)
    : [];
  const out: Record<string, unknown>[] = [];
  for (const id of ids) {
    const cls = await getRow("classes", id);
    if (!cls || !(await isInstitutionMember(ctx, String(cls["institution_id"])))) continue;
    for (const p of await rows(col("ai_tutor_classes").where("class_id", "==", id))) {
      out.push({
        class_id: id,
        subject_code: p["subject_code"],
        enabled: p["enabled"] !== false,
        updated_at: iso(p["updated_at"]),
      });
    }
  }
  return out;
};

/** set_tutor_class_policy(p_class_id, p_subject, p_enabled): a teacher of that class and subject, or a school admin. */
const setTutorClassPolicy: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const classId = trimmed(ctx.args["p_class_id"]);
  const subject = trimmed(ctx.args["p_subject"]);
  const enabled = ctx.args["p_enabled"];
  if (typeof enabled !== "boolean") fail("LBRA1", "Invalid switch", "enabled");
  const cls = classId ? await getRow("classes", classId) : null;
  if (!cls || !subject) fail("LBR03", "Class not found");
  const school = String(cls["institution_id"]);
  const admin = await isSchoolAdmin(ctx, school);
  if (!admin && !(await teachesClassSubject(ctx, classId, subject))) {
    fail("42501", "Only this class's teachers can do this");
  }
  await db().runTransaction(async (tx) => {
    tx.set(ref("ai_tutor_classes", docId(classId, subject)), {
      class_id: classId,
      institution_id: school,
      subject_code: subject,
      enabled,
      updated_by: uid,
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: admin ? "school_admin" : "teacher",
        institution_id: school,
        action: "ai.tutor_class",
        entity_type: "class",
        entity_id: classId,
        after: { subject, enabled },
      },
      tx,
    );
  });
  return null;
};

/** child_tutor(p_learner_id): a linked parent's view of the tutor switch for their child. */
const childTutor: RpcHandler = async (ctx) => {
  const learnerId = str(ctx.args["p_learner_id"]);
  if (!learnerId || !(await isLinkedGuardian(ctx, learnerId))) fail("LBR03", "Child not found");
  const f = await getRow("ai_tutor_family", learnerId);
  return { enabled: f?.["enabled"] !== false, updated_at: iso(f?.["updated_at"]) };
};

/** set_child_tutor(p_learner_id, p_enabled): any linked parent; the latest choice applies. */
const setChildTutor: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const learnerId = str(ctx.args["p_learner_id"]);
  const enabled = ctx.args["p_enabled"];
  if (typeof enabled !== "boolean") fail("LBRA1", "Invalid switch", "enabled");
  if (!learnerId || !(await isLinkedGuardian(ctx, learnerId))) fail("LBR03", "Child not found");
  await db().runTransaction(async (tx) => {
    tx.set(ref("ai_tutor_family", learnerId), {
      learner_id: learnerId,
      enabled,
      updated_by: uid,
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "parent",
        action: "ai.tutor_family",
        entity_type: "learner",
        entity_id: learnerId,
        after: { enabled },
      },
      tx,
    );
  });
  return null;
};

export const AI_TUTOR_HANDLERS: Record<string, RpcHandler> = {
  tutor_class_policies: tutorClassPolicies,
  set_tutor_class_policy: setTutorClassPolicy,
  child_tutor: childTutor,
  set_child_tutor: setChildTutor,
};
