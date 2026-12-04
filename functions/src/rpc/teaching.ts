/**
 * Teaching assignments: db/pending/P3-10-teaching-assignments.sql (stage F2).
 *
 * Collection: teaching_assignments/{id}. A school admin assigns a teacher to
 * one subject of one class (lead or co-teacher) from a date; ending one keeps
 * the record. While an assignment is current the teacher can read that class's
 * list (my_class_list, class_list) and see its learners (teachesLearner).
 *
 * The old trigger "staff suspended/removed ends their teaching" is
 * endTeachingFor(), called by set_staff_status in staff.ts.
 */
import type { Transaction } from "firebase-admin/firestore";

import { emailsOf } from "./accounts.js";
import { classRow, setClassListAccess } from "./classes.js";
import {
  bool,
  col,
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
import { canViewLearnerBase, subjectOffered, subjectRow } from "./learners.js";
import { dateArg, requireSchoolAdmin, schoolToday } from "./school-settings.js";
import { displayName } from "./staff.js";
import { adminActorRole, isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const ROLES = ["lead", "co_teacher"];

export const dayBefore = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** ranges_overlap() for "YYYY-MM-DD" text; null end = open. */
const overlaps = (aStart: string, aEnd: string | null, bStart: string, bEnd: string | null) =>
  aStart <= (bEnd ?? "9999-12-31") && bStart <= (aEnd ?? "9999-12-31");

const isCurrent = (a: Row, today = schoolToday()) =>
  String(a["starts_on"]) <= today && (a["ends_on"] == null || String(a["ends_on"]) >= today);

/** The caller's active memberships at active schools, by id. */
async function myActiveMembershipIds(uid: string): Promise<Set<string>> {
  const list = await rows(
    col("institution_memberships").where("user_id", "==", uid).where("status", "==", "active"),
  );
  const ids = new Set<string>();
  for (const m of list) {
    const inst = await getRow("institutions", String(m["institution_id"]));
    if (inst?.["status"] === "active") ids.add(String(m.id));
  }
  return ids;
}

/** The caller's current assignments (optionally for one class). */
async function myCurrentAssignments(ctx: RpcContext, classId?: string): Promise<Row[]> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const mine = await myActiveMembershipIds(ctx.uid);
  if (mine.size === 0) return [];
  const out: Row[] = [];
  for (const id of mine) {
    let q = col("teaching_assignments").where("membership_id", "==", id);
    if (classId) q = q.where("class_id", "==", classId);
    out.push(...(await rows(q)).filter((a) => isCurrent(a)));
  }
  return out;
}

export async function teachesClass(ctx: RpcContext, classId: string) {
  return (await myCurrentAssignments(ctx, classId)).length > 0;
}

/** teaches_learner(): the learner is in a class I teach now. */
export async function teachesLearner(ctx: RpcContext, learnerId: string): Promise<boolean> {
  const classes = await taughtClassesOf(ctx, learnerId);
  return classes.length > 0;
}

/** My current assignments covering classes this learner is in now. */
export async function taughtClassesOf(ctx: RpcContext, learnerId: string): Promise<Row[]> {
  const memberships = await rows(
    col("class_memberships").where("learner_id", "==", learnerId).where("ended_on", "==", null),
  );
  if (memberships.length === 0) return [];
  const classIds = new Set(memberships.map((m) => String(m["class_id"])));
  return (await myCurrentAssignments(ctx)).filter((a) => classIds.has(String(a["class_id"])));
}

/** can_view_learner() as of P3-10. */
export async function canViewLearner(ctx: RpcContext, learnerId: string): Promise<boolean> {
  return (await canViewLearnerBase(ctx, learnerId)) || teachesLearner(ctx, learnerId);
}

/**
 * Teachers of a class may read its list. Called once from registry.ts (not at
 * import time, so the classes/staff/teaching import cycle can't bite).
 */
export function installTeachingAccess() {
  setClassListAccess(
    async (ctx, cls) =>
      (await isPlatformAdmin(ctx)) ||
      (await isSchoolAdmin(ctx, String(cls["institution_id"]))) ||
      teachesClass(ctx, String(cls.id)),
  );
}

const assignTeacher: RpcHandler = async (ctx) => {
  const classId = trimmed(ctx.args["p_class_id"]);
  const subject = trimmed(ctx.args["p_subject_code"]);
  const membershipId = trimmed(ctx.args["p_membership_id"]);
  const role = str(ctx.args["p_role"]) ?? "lead";
  if (!ROLES.includes(role)) fail("LBR95", "Invalid role", "role");
  const start = dateArg(ctx.args["p_starts_on"]) ?? schoolToday();
  const canMark = bool(ctx.args["p_can_mark"], true);

  const c0 = await classRow(classId);
  if (!c0) fail("LBR03", "Class not found");
  const institutionId = String(c0["institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);

  return db().runTransaction(async (tx) => {
    const c = (await classRow(classId, tx))!;
    if (c["status"] !== "active") fail("LBR95", "Class is archived", "class");
    const m = await getRow("institution_memberships", membershipId, tx);
    if (!m || m["institution_id"] !== institutionId || m["status"] !== "active") {
      fail("LBR95", "Not an active member of staff here", "teacher");
    }
    const grades = await rows(
      col("membership_grades").where("membership_id", "==", membershipId),
      tx,
    );
    if (grades.length > 0 && !grades.some((g) => g["grade_code"] === c["grade_code"])) {
      fail("LBR96", "Teacher does not teach this grade", "teacher");
    }
    const classSubjects = await rows(col("class_subjects").where("class_id", "==", classId), tx);
    if (classSubjects.length > 0) {
      if (!classSubjects.some((s) => s["subject_code"] === subject)) {
        fail("LBR95", "Class does not take this subject", "subject");
      }
    } else if (!(await subjectOffered(institutionId, subject, String(c["grade_code"]), tx))) {
      fail("LBR95", "Subject not offered for the class grade", "subject");
    }
    const year = await getRow("academic_years", String(c["academic_year_id"]), tx);
    if (year && start > String(year["ends_on"])) {
      fail("LBR95", "Starts after the academic year ends", "starts_on");
    }
    const existing = (
      await rows(
        col("teaching_assignments")
          .where("class_id", "==", classId)
          .where("subject_code", "==", subject),
        tx,
      )
    ).filter((a) =>
      overlaps(String(a["starts_on"]), (a["ends_on"] as string | null) ?? null, start, null),
    );
    if (existing.some((a) => a["membership_id"] === membershipId)) {
      fail("LBR98", "Already assigned", "teacher");
    }
    if (role === "lead" && existing.some((a) => a["role"] === "lead")) {
      fail("LBR97", "Class already has a lead teacher for this subject", "role");
    }
    const id = newId();
    tx.create(ref("teaching_assignments", id), {
      id,
      institution_id: institutionId,
      class_id: classId,
      subject_code: subject,
      membership_id: membershipId,
      user_id: m["user_id"],
      role,
      can_mark: canMark,
      starts_on: start,
      ends_on: null,
      ended_reason: null,
      created_by: ctx.uid,
      created_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "teaching.assign",
        entity_type: "class",
        entity_id: classId,
        after: { subject, membership_id: membershipId, role, starts_on: start },
      },
      tx,
    );
    return id;
  });
};

const endTeachingAssignment: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_assignment_id"]);
  const reason = requireReason(ctx.args["p_reason"]);
  const end0 = dateArg(ctx.args["p_ends_on"]) ?? schoolToday();
  const a0 = await getRow("teaching_assignments", id);
  if (
    !a0 ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(a0["institution_id"]))))
  ) {
    fail("LBR03", "Assignment not found");
  }
  const actor = await adminActorRole(ctx, String(a0["institution_id"]));
  return db().runTransaction(async (tx) => {
    const a = (await getRow("teaching_assignments", id, tx))!;
    if (a["ends_on"] != null && String(a["ends_on"]) <= end0) return false;
    const start = String(a["starts_on"]);
    const end = end0 < start ? dayBefore(start) : end0;
    tx.update(ref("teaching_assignments", id), { ends_on: end, ended_reason: reason });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(a["institution_id"]),
        action: "teaching.end",
        entity_type: "class",
        entity_id: String(a["class_id"]),
        before: { ends_on: a["ends_on"] ?? null },
        after: { ends_on: end, subject: a["subject_code"], membership_id: a["membership_id"] },
        reason,
      },
      tx,
    );
    return true;
  });
};

/**
 * The old memberships_end_teaching trigger. Reads (call before any writes in
 * the transaction) and returns the writes to apply.
 */
export async function endTeachingFor(membershipId: string, status: string, tx: Transaction) {
  const today = schoolToday();
  const open = (
    await rows(col("teaching_assignments").where("membership_id", "==", membershipId), tx)
  ).filter((a) => a["ends_on"] == null || String(a["ends_on"]) >= today);
  return () => {
    for (const a of open) {
      const start = String(a["starts_on"]);
      const a1 = dayBefore(start);
      const t1 = dayBefore(today);
      tx.update(ref("teaching_assignments", String(a.id)), {
        ends_on: a1 > t1 ? a1 : t1,
        ended_reason: status === "removed" ? "Left the school" : "Suspended",
      });
    }
  };
}

const classTeaching: RpcHandler = async (ctx) => {
  const classId = trimmed(ctx.args["p_class_id"]);
  const c = await classRow(classId);
  if (
    !c ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(c["institution_id"]))))
  ) {
    fail("LBR03", "Class not found");
  }
  const list = await rows(col("teaching_assignments").where("class_id", "==", classId));
  const memberships = new Map<string, Row | null>();
  for (const a of list) {
    const mid = String(a["membership_id"]);
    if (!memberships.has(mid)) memberships.set(mid, await getRow("institution_memberships", mid));
  }
  const uids = [...memberships.values()].map((m) => String(m?.["user_id"] ?? ""));
  const emails = await emailsOf(uids);
  const today = schoolToday();
  const out = [];
  for (const a of list) {
    const m = memberships.get(String(a["membership_id"])) ?? null;
    const uid = String(m?.["user_id"] ?? "");
    const s = await subjectRow(String(a["subject_code"]));
    const email = emails.get(uid) ?? null;
    out.push({
      id: a.id,
      subject_code: a["subject_code"],
      subject_name: s?.name ?? a["subject_code"],
      membership_id: a["membership_id"],
      teacher_name: displayName(uid ? await getRow("profiles", uid) : null, email ?? ""),
      teacher_email: email,
      role: a["role"],
      can_mark: a["can_mark"],
      starts_on: a["starts_on"],
      ends_on: a["ends_on"] ?? null,
      ended_reason: a["ended_reason"] ?? null,
      _past: a["ends_on"] != null && String(a["ends_on"]) < today,
      _sort: s?.sort_order ?? 99,
    });
  }
  return out
    .sort(
      (x, y) =>
        Number(x._past) - Number(y._past) ||
        x._sort - y._sort ||
        String(x.subject_name).localeCompare(String(y.subject_name)) ||
        String(x.role).localeCompare(String(y.role)) ||
        String(y.starts_on).localeCompare(String(x.starts_on)),
    )
    .map(({ _past, _sort, ...rest }) => rest);
};

const myTeaching: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const mine = await myActiveMembershipIds(ctx.uid);
  const today = schoolToday();
  const out = [];
  for (const mid of mine) {
    const list = (await rows(col("teaching_assignments").where("membership_id", "==", mid))).filter(
      (a) => a["ends_on"] == null || String(a["ends_on"]) >= today,
    );
    for (const a of list) {
      const inst = await getRow("institutions", String(a["institution_id"]));
      const c = await classRow(String(a["class_id"]));
      const s = await subjectRow(String(a["subject_code"]));
      if (!inst || !c) continue;
      const learners = await rows(
        col("class_memberships").where("class_id", "==", c.id).where("ended_on", "==", null),
      );
      out.push({
        id: a.id,
        institution_id: inst.id,
        institution_name: inst["name"],
        class_id: c.id,
        class_name: c["name"],
        grade_code: c["grade_code"],
        subject_code: a["subject_code"],
        subject_name: s?.name ?? a["subject_code"],
        role: a["role"],
        can_mark: a["can_mark"],
        starts_on: a["starts_on"],
        ends_on: a["ends_on"] ?? null,
        learner_count: learners.length,
      });
    }
  }
  return out.sort(
    (x, y) =>
      String(x.institution_name).localeCompare(String(y.institution_name)) ||
      String(x.class_name).localeCompare(String(y.class_name)) ||
      String(x.subject_name).localeCompare(String(y.subject_name)),
  );
};

const myClassList: RpcHandler = async (ctx) => {
  const classId = trimmed(ctx.args["p_class_id"]);
  if (!(await teachesClass(ctx, classId))) fail("42501", "You don't teach this class");
  const list = await rows(
    col("class_memberships").where("class_id", "==", classId).where("ended_on", "==", null),
  );
  const out = [];
  for (const m of list) {
    const l = await getRow("learners", String(m["learner_id"]));
    if (!l) continue;
    out.push({
      learner_id: l.id,
      learner_number: l["learner_number"],
      first_name: l["first_name"],
      last_name: l["last_name"],
      preferred_name: l["preferred_name"] ?? null,
    });
  }
  return out.sort(
    (a, b) =>
      String(a.last_name).localeCompare(String(b.last_name)) ||
      String(a.first_name).localeCompare(String(b.first_name)),
  );
};

const teachesLearnerHandler: RpcHandler = async (ctx) =>
  teachesLearner(ctx, trimmed(ctx.args["p_learner_id"]));

const canViewLearnerHandler: RpcHandler = async (ctx) =>
  canViewLearner(ctx, trimmed(ctx.args["p_learner_id"]));

export const TEACHING_HANDLERS: Record<string, RpcHandler> = {
  assign_teacher: assignTeacher,
  end_teaching_assignment: endTeachingAssignment,
  class_teaching: classTeaching,
  my_teaching: myTeaching,
  my_class_list: myClassList,
  teaches_learner: teachesLearnerHandler,
  can_view_learner: canViewLearnerHandler,
};
