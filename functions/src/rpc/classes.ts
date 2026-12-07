/**
 * Grades, classes and class lists: db/pending/P3-08-classes.sql (stage F2).
 *
 * Collections: classes/{id}, class_memberships/{id}. A learner is in at most
 * one class per school at a time; moving ends the old membership (history is
 * kept). The old triggers (withdraw / grade change end the class) live in
 * learners.ts. Teacher access to classes is added by P3-10 (teaching.ts).
 */
import type { Transaction } from "firebase-admin/firestore";

import {
  blankNull,
  col,
  db,
  getRow,
  iso,
  isPlatformAdmin,
  newId,
  now,
  ref,
  rows,
  str,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { activeEnrolment, currentClassMemberships, learnerRow } from "./learners.js";
import { gradeOrder, gradesOf, requireSchoolAdmin, schoolToday } from "./school-settings.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

export const classRow = (id: string, tx?: Transaction) => getRow("classes", id, tx);

export const activeMembers = (classId: string, tx?: Transaction) =>
  rows(col("class_memberships").where("class_id", "==", classId).where("ended_on", "==", null), tx);

const actorRoleFor = async (ctx: RpcContext) =>
  (await isPlatformAdmin(ctx)) ? "platform_admin" : "school_admin";

async function checkClassDetails(
  institutionId: string,
  yearId: string,
  grade: string,
  name: string,
  capacity: number | null,
  room: string | null,
) {
  if (name.length < 1 || name.length > 40) fail("LBR85", "Invalid class name", "name");
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 200)) {
    fail("LBR85", "Invalid capacity", "capacity");
  }
  if (room && room.length > 40) fail("LBR85", "Invalid room", "room");
  const year = await getRow("academic_years", yearId);
  if (!year || year["institution_id"] !== institutionId) {
    fail("LBR85", "Choose one of your school's academic years", "year");
  }
  if (!(await gradesOf(institutionId)).includes(grade)) fail("LBR85", "Grade not offered", "grade");
}

const saveClass: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const classId = str(ctx.args["p_class_id"]);
  const yearId = trimmed(ctx.args["p_year_id"]);
  const grade = str(ctx.args["p_grade_code"]) ?? "";
  const name = trimmed(ctx.args["p_name"]);
  const capacity =
    typeof ctx.args["p_capacity"] === "number" ? (ctx.args["p_capacity"] as number) : null;
  const room = blankNull(ctx.args["p_room"]);
  await checkClassDetails(institutionId, yearId, grade, name, capacity, room);

  return db().runTransaction(async (tx) => {
    const sameYear = await rows(col("classes").where("academic_year_id", "==", yearId), tx);
    if (
      sameYear.some(
        (c) => String(c["name"]).toLowerCase() === name.toLowerCase() && c.id !== classId,
      )
    ) {
      fail("LBR86", "Class name already used this year", "name");
    }
    if (!classId) {
      const id = newId();
      tx.create(ref("classes", id), {
        id,
        institution_id: institutionId,
        academic_year_id: yearId,
        grade_code: grade,
        name,
        capacity,
        room,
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
          action: "class.create",
          entity_type: "class",
          entity_id: id,
          after: { name, grade },
        },
        tx,
      );
      return id;
    }
    const old = await classRow(classId, tx);
    if (!old || old["institution_id"] !== institutionId) fail("LBR03", "Class not found");
    const count = (await activeMembers(classId, tx)).length;
    if (old["grade_code"] !== grade && count > 0) {
      fail("LBR85", "Move the learners out before changing the grade", "grade");
    }
    if (capacity !== null && capacity < count) {
      fail("LBR85", "More learners than the new capacity", "capacity");
    }
    tx.update(ref("classes", classId), {
      academic_year_id: yearId,
      grade_code: grade,
      name,
      capacity,
      room,
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "class.update",
        entity_type: "class",
        entity_id: classId,
        before: {
          name: old["name"],
          grade: old["grade_code"],
          capacity: old["capacity"] ?? null,
          room: old["room"] ?? null,
        },
        after: { name, grade, capacity, room },
      },
      tx,
    );
    return classId;
  });
};

const setClassStatus: RpcHandler = async (ctx) => {
  const classId = trimmed(ctx.args["p_class_id"]);
  const status = str(ctx.args["p_status"]) ?? "";
  if (status !== "active" && status !== "archived") fail("22P02", "Unknown status");
  const actor = await actorRoleFor(ctx);
  return db().runTransaction(async (tx) => {
    const c = await classRow(classId, tx);
    if (
      !c ||
      !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(c["institution_id"]), tx)))
    ) {
      fail("LBR03", "Class not found");
    }
    if (c["status"] === status) return false;
    if (status === "archived" && (await activeMembers(classId, tx)).length > 0) {
      fail("LBR88", "Move the learners out first");
    }
    tx.update(ref("classes", classId), { status, updated_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(c["institution_id"]),
        action: status === "archived" ? "class.archive" : "class.restore",
        entity_type: "class",
        entity_id: classId,
        before: { status: c["status"] },
        after: { status },
      },
      tx,
    );
    return true;
  });
};

/**
 * assign_learners_to_class(): moves learners into a class (or out of any
 * class when classId is null). Returns how many changed.
 */
export async function assignLearners(
  ctx: RpcContext,
  institutionId: string,
  learnerIds: string[],
  classId: string | null,
  reason: string | null,
  actor: string,
  /** Promotion sets the new grade in the same transaction. */
  newGrade: string | null = null,
): Promise<number> {
  return db().runTransaction(async (tx) => {
    let cls: Row | null = null;
    if (classId) {
      cls = await classRow(classId, tx);
      if (!cls || cls["institution_id"] !== institutionId) fail("LBR03", "Class not found");
      if (cls["status"] !== "active") fail("LBR88", "Class is archived", "archived");
    }
    const plan: { learnerId: string; current: Row | null }[] = [];
    for (const learnerId of [...new Set(learnerIds)]) {
      if (!(await activeEnrolment(learnerId, institutionId, tx))) {
        fail("LBR87", "Learner not enrolled here", "enrolment");
      }
      const l = await learnerRow(learnerId, tx);
      const grade = newGrade ?? l?.["grade_code"];
      if (cls && grade !== cls["grade_code"]) fail("LBR87", "Learner is in another grade", "grade");
      const current = (await currentClassMemberships(learnerId, institutionId, tx))[0] ?? null;
      if (current && (current["class_id"] ?? null) === classId) continue; // already there
      if (!current && !classId) continue; // nothing to take them out of
      plan.push({ learnerId, current });
    }
    const already = classId ? (await activeMembers(classId, tx)).length : 0;
    if (cls && cls["capacity"] != null) {
      const leaving = plan.filter((p) => p.current?.["class_id"] === classId).length;
      if (Number(cls["capacity"]) < already - leaving + plan.length) {
        fail("LBR88", "Class is full", "full");
      }
    }

    const today = schoolToday();
    for (const { learnerId, current } of plan) {
      if (newGrade)
        tx.update(ref("learners", learnerId), { grade_code: newGrade, updated_at: now() });
      if (current) {
        if (current["started_on"] === today)
          tx.delete(ref("class_memberships", String(current.id)));
        else {
          tx.update(ref("class_memberships", String(current.id)), {
            ended_on: today,
            ended_reason: reason ?? (classId ? "Moved class" : "Taken out of class"),
          });
        }
      }
      if (classId) {
        const id = newId();
        tx.create(ref("class_memberships", id), {
          id,
          class_id: classId,
          learner_id: learnerId,
          institution_id: institutionId,
          started_on: today,
          ended_on: null,
          ended_reason: null,
          created_by: ctx.uid,
          created_at: now(),
        });
      }
      writeAudit(
        {
          actor_user_id: ctx.uid,
          actor_role: actor,
          institution_id: institutionId,
          action: "learner.class_change",
          entity_type: "learner",
          entity_id: learnerId,
          before: { class_id: current?.["class_id"] ?? null },
          after: { class_id: classId },
          reason,
        },
        tx,
      );
    }
    return plan.length;
  });
}

const assignLearnersToClass: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const ids = Array.isArray(ctx.args["p_learner_ids"])
    ? (ctx.args["p_learner_ids"] as unknown[]).map(String)
    : [];
  return assignLearners(
    ctx,
    institutionId,
    ids,
    str(ctx.args["p_class_id"]),
    blankNull(ctx.args["p_reason"]),
    actor,
  );
};

const promoteClass: RpcHandler = async (ctx) => {
  const from = await classRow(trimmed(ctx.args["p_from_class"]));
  const to = await classRow(trimmed(ctx.args["p_to_class"]));
  if (!from || !to || from["institution_id"] !== to["institution_id"])
    fail("LBR03", "Class not found");
  const institutionId = String(from["institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  const [fromYear, toYear] = await Promise.all([
    getRow("academic_years", String(from["academic_year_id"])),
    getRow("academic_years", String(to["academic_year_id"])),
  ]);
  if (!fromYear || !toYear || toYear["starts_on"] <= fromYear["starts_on"]) {
    fail("LBR85", "Promote into a later year", "year");
  }
  const ids = (await activeMembers(String(from.id))).map((m) => String(m["learner_id"]));
  const actor = await actorRoleFor(ctx);
  // The grade change and the move happen together, so the grade-change rule
  // (which would end the old class) doesn't apply: as the 'lb.promoting' flag did.
  const moved = await assignLearners(
    ctx,
    institutionId,
    ids,
    String(to.id),
    `Promoted to ${to["name"]} (${toYear["label"]})`,
    actor,
    String(to["grade_code"]),
  );
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: actor,
    institution_id: institutionId,
    action: "class.promote",
    entity_type: "class",
    entity_id: String(from.id),
    before: { class: from["name"], grade: from["grade_code"] },
    after: { class: to["name"], grade: to["grade_code"], learners: moved },
  });
  return moved;
};

const schoolClasses: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  const classes = await rows(col("classes").where("institution_id", "==", institutionId));
  const years = new Map<string, Row>();
  const out = [];
  for (const c of classes) {
    const yearId = String(c["academic_year_id"]);
    if (!years.has(yearId)) years.set(yearId, (await getRow("academic_years", yearId)) ?? {});
    const y = years.get(yearId)!;
    out.push({
      id: c.id,
      name: c["name"],
      grade_code: c["grade_code"],
      academic_year_id: yearId,
      academic_year: y["label"] ?? null,
      year_is_current: Boolean(y["is_current"]),
      capacity: c["capacity"] ?? null,
      room: c["room"] ?? null,
      status: c["status"],
      learner_count: (await activeMembers(String(c.id))).length,
      starts: String(y["starts_on"] ?? ""),
    });
  }
  return out
    .sort(
      (a, b) =>
        b.starts.localeCompare(a.starts) ||
        String(a.status).localeCompare(String(b.status)) ||
        gradeOrder(String(a.grade_code)) - gradeOrder(String(b.grade_code)) ||
        String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase()),
    )
    .map(({ starts: _s, ...rest }) => rest);
};

/** Who may read a class list: platform/school admins (P3-10 adds the class's teachers). */
export type ClassAccess = (ctx: RpcContext, cls: Row) => Promise<boolean>;
let classListAccess: ClassAccess = async (ctx, cls) =>
  (await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(cls["institution_id"])));
export const setClassListAccess = (fn: ClassAccess) => {
  classListAccess = fn;
};

export async function classListRows(classId: string) {
  const list = await rows(col("class_memberships").where("class_id", "==", classId));
  const out = [];
  for (const m of list) {
    const l = await learnerRow(String(m["learner_id"]));
    if (!l) continue;
    out.push({
      learner_id: l.id,
      learner_number: l["learner_number"],
      first_name: l["first_name"],
      last_name: l["last_name"],
      preferred_name: l["preferred_name"] ?? null,
      grade_code: l["grade_code"],
      started_on: m["started_on"],
      ended_on: m["ended_on"] ?? null,
      ended_reason: m["ended_reason"] ?? null,
    });
  }
  return out.sort(
    (a, b) =>
      Number(a.ended_on !== null) - Number(b.ended_on !== null) ||
      String(a.last_name).localeCompare(String(b.last_name)) ||
      String(a.first_name).localeCompare(String(b.first_name)) ||
      String(b.started_on).localeCompare(String(a.started_on)),
  );
}

const classList: RpcHandler = async (ctx) => {
  const classId = trimmed(ctx.args["p_class_id"]);
  const c = await classRow(classId);
  if (!c || !(await classListAccess(ctx, c))) fail("LBR03", "Class not found");
  return classListRows(classId);
};

const learnerClassHistory: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  const list = await rows(
    col("class_memberships")
      .where("learner_id", "==", learnerId)
      .where("institution_id", "==", institutionId),
  );
  const out = [];
  for (const m of list) {
    const c = await classRow(String(m["class_id"]));
    const y = c ? await getRow("academic_years", String(c["academic_year_id"])) : null;
    out.push({
      class_id: m["class_id"],
      class_name: c?.["name"] ?? null,
      grade_code: c?.["grade_code"] ?? null,
      academic_year: y?.["label"] ?? null,
      started_on: m["started_on"],
      ended_on: m["ended_on"] ?? null,
      ended_reason: m["ended_reason"] ?? null,
      created: iso(m["created_at"]) ?? "",
    });
  }
  return out
    .sort(
      (a, b) =>
        String(b.started_on).localeCompare(String(a.started_on)) ||
        b.created.localeCompare(a.created),
    )
    .map(({ created: _c, ...rest }) => rest);
};

export const CLASS_HANDLERS: Record<string, RpcHandler> = {
  save_class: saveClass,
  set_class_status: setClassStatus,
  assign_learners_to_class: assignLearnersToClass,
  promote_class: promoteClass,
  school_classes: schoolClasses,
  class_list: classList,
  learner_class_history: learnerClassHistory,
};
