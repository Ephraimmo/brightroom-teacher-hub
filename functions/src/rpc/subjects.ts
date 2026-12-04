/**
 * Subject catalogue and subject enrolments: db/pending/P3-09-subjects.sql (stage F2).
 *
 * Collections: subjects/{code} (a school's own subjects only; CAPS subjects
 * are the SUBJECTS constant in learners.ts), institution_subjects/
 * {institution_id_subject_code_grade_code}, class_subjects/{class_id_subject_code}.
 */
import { randomUUID } from "node:crypto";

import { requireUser } from "./auth.js";
import {
  col,
  db,
  docId,
  getRow,
  isAccountActive,
  isPlatformAdmin,
  now,
  ref,
  rows,
  str,
  trimmed,
  writeAudit,
} from "./core.js";
import { fail } from "./fail.js";
import { activeMembers, classRow } from "./classes.js";
import { subjectFitsGrade, subjectOffered, subjectRow, SUBJECTS } from "./learners.js";
import {
  gradeOrder,
  gradesOf,
  requireMemberOrPlatformAdmin,
  requireSchoolAdmin,
} from "./school-settings.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const actorRoleFor = async (ctx: RpcContext) =>
  (await isPlatformAdmin(ctx)) ? "platform_admin" : "school_admin";
const sorted = (xs: string[]) => [...new Set(xs)].sort();

async function setOffering(
  ctx: RpcContext,
  institutionId: string,
  code: string,
  grades: string[],
  actor: string,
) {
  const subject = await subjectRow(code);
  if (!subject || (subject.institution_id !== null && subject.institution_id !== institutionId)) {
    fail("LBR03", "Subject not found");
  }
  const wanted = sorted(grades);
  const offered = await gradesOf(institutionId);
  if (wanted.some((g) => !offered.includes(g)))
    fail("LBR90", "Grade not offered by the school", "grades");
  if (subject.institution_id === null && wanted.some((g) => !subjectFitsGrade(code, g))) {
    fail("LBR90", "Not a CAPS subject for that grade", "grades");
  }
  await db().runTransaction(async (tx) => {
    const current = await rows(
      col("institution_subjects")
        .where("institution_id", "==", institutionId)
        .where("subject_code", "==", code),
      tx,
    );
    const before = sorted(current.map((o) => String(o["grade_code"])));
    if (before.join() === wanted.join()) return;
    for (const o of current) {
      if (!wanted.includes(String(o["grade_code"])))
        tx.delete(ref("institution_subjects", String(o.id)));
    }
    for (const g of wanted) {
      if (!before.includes(g)) {
        tx.set(ref("institution_subjects", docId(institutionId, code, g)), {
          institution_id: institutionId,
          subject_code: code,
          grade_code: g,
        });
      }
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "subject.offering",
        entity_type: "subject",
        entity_id: code,
        before: { grades: before },
        after: { grades: wanted },
      },
      tx,
    );
  });
}

const arr = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

const setSubjectOffering: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  await setOffering(
    ctx,
    institutionId,
    trimmed(ctx.args["p_subject_code"]),
    arr(ctx.args["p_grades"]),
    actor,
  );
  return null;
};

const addSchoolSubject: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const name = trimmed(ctx.args["p_name"]);
  if (name.length < 2 || name.length > 60) fail("LBR90", "Invalid subject name", "name");
  const lower = name.toLowerCase();
  const own = await rows(col("subjects").where("institution_id", "==", institutionId));
  if (
    own.some((s) => String(s["name"]).toLowerCase() === lower) ||
    SUBJECTS.some((s) => s.name.toLowerCase() === lower)
  ) {
    fail("LBR91", "Subject already exists", "name");
  }
  const code = `S${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
  await db().runTransaction(async (tx) => {
    tx.create(ref("subjects", code), {
      code,
      name,
      phases: ["foundation", "intermediate", "senior", "fet"],
      sort_order: 100,
      institution_id: institutionId,
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "subject.create",
        entity_type: "subject",
        entity_id: code,
        after: { name },
      },
      tx,
    );
  });
  await setOffering(ctx, institutionId, code, arr(ctx.args["p_grades"]), actor);
  return code;
};

const schoolSubjects: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  if (!(await isPlatformAdmin(ctx)) && !(await isSchoolMemberOrAdmin(ctx, institutionId))) {
    fail("42501", "Only this school's members can see its subjects");
  }
  const [own, offering, enrolled] = await Promise.all([
    rows(col("subjects").where("institution_id", "==", institutionId)),
    rows(col("institution_subjects").where("institution_id", "==", institutionId)),
    rows(
      col("enrolments")
        .where("institution_id", "==", institutionId)
        .where("status", "==", "active"),
    ),
  ]);
  const learnerIds = new Set(enrolled.map((e) => String(e["learner_id"])));
  const counts = new Map<string, number>();
  for (const id of learnerIds) {
    for (const ls of await rows(col("learner_subjects").where("learner_id", "==", id))) {
      const c = String(ls["subject_code"]);
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  const all = [
    ...SUBJECTS.map((s) => ({ ...s, is_own: false })),
    ...own.map((s) => ({
      code: String(s.id),
      name: String(s["name"]),
      phases: (s["phases"] as string[] | undefined) ?? [],
      sort_order: Number(s["sort_order"] ?? 100),
      is_own: true,
    })),
  ];
  return all
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    .map((s) => ({
      code: s.code,
      name: s.name,
      phases: s.phases,
      is_own: s.is_own,
      grades: offering
        .filter((o) => o["subject_code"] === s.code)
        .map((o) => String(o["grade_code"]))
        .sort((a, b) => gradeOrder(a) - gradeOrder(b)),
      learner_count: counts.get(s.code) ?? 0,
    }));
};

/** is_platform_admin() OR is_institution_member(), without the error. */
async function isSchoolMemberOrAdmin(ctx: RpcContext, institutionId: string) {
  try {
    await requireMemberOrPlatformAdmin(ctx, institutionId);
    return true;
  } catch {
    return false;
  }
}

async function managedClass(ctx: RpcContext, classId: string) {
  const c = await classRow(classId);
  if (
    !c ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(c["institution_id"]))))
  ) {
    fail("LBR03", "Class not found");
  }
  return c;
}

const setClassSubjects: RpcHandler = async (ctx) => {
  const c = await managedClass(ctx, trimmed(ctx.args["p_class_id"]));
  const classId = String(c.id);
  const institutionId = String(c["institution_id"]);
  const codes = sorted(arr(ctx.args["p_subject_codes"]));
  for (const code of codes) {
    if (!(await subjectOffered(institutionId, code, String(c["grade_code"])))) {
      fail("LBR92", "Subject not offered for the class grade", code);
    }
  }
  const actor = await actorRoleFor(ctx);
  await db().runTransaction(async (tx) => {
    const current = await rows(col("class_subjects").where("class_id", "==", classId), tx);
    const before = sorted(current.map((x) => String(x["subject_code"])));
    if (before.join() === codes.join()) return;
    for (const x of current) {
      if (!codes.includes(String(x["subject_code"])))
        tx.delete(ref("class_subjects", String(x.id)));
    }
    for (const code of codes) {
      if (!before.includes(code)) {
        tx.set(ref("class_subjects", docId(classId, code)), {
          class_id: classId,
          subject_code: code,
        });
      }
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "class.subjects",
        entity_type: "class",
        entity_id: classId,
        before: { subjects: before },
        after: { subjects: codes },
      },
      tx,
    );
  });
  return null;
};

export async function classSubjectCodes(classId: string): Promise<string[]> {
  return sorted(
    (await rows(col("class_subjects").where("class_id", "==", classId))).map((x) =>
      String(x["subject_code"]),
    ),
  );
}

const classSubjectCodesHandler: RpcHandler = async (ctx) => {
  const c = await managedClass(ctx, trimmed(ctx.args["p_class_id"]));
  return classSubjectCodes(String(c.id));
};

/** Gives every learner in the class the class's subjects. Returns learners changed. */
const applyClassSubjects: RpcHandler = async (ctx) => {
  const c = await managedClass(ctx, trimmed(ctx.args["p_class_id"]));
  const classId = String(c.id);
  const actor = await actorRoleFor(ctx);
  return db().runTransaction(async (tx) => {
    const [members, subjects] = await Promise.all([
      activeMembers(classId, tx),
      rows(col("class_subjects").where("class_id", "==", classId), tx),
    ]);
    const changedLearners = new Set<string>();
    const toAdd: { learnerId: string; code: string }[] = [];
    for (const m of members) {
      const learnerId = String(m["learner_id"]);
      for (const s of subjects) {
        const code = String(s["subject_code"]);
        if (!(await tx.get(ref("learner_subjects", docId(learnerId, code)))).exists) {
          toAdd.push({ learnerId, code });
          changedLearners.add(learnerId);
        }
      }
    }
    for (const { learnerId, code } of toAdd) {
      tx.create(ref("learner_subjects", docId(learnerId, code)), {
        learner_id: learnerId,
        subject_code: code,
        added_at: now(),
      });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(c["institution_id"]),
        action: "class.subjects_applied",
        entity_type: "class",
        entity_id: classId,
        after: { learners: changedLearners.size },
      },
      tx,
    );
    return changedLearners.size;
  });
};

/** The signed-in learner's own subjects at schools where they're enrolled. */
export async function mySubjectRows(ctx: RpcContext) {
  const uid = requireUser(ctx);
  if (!(await isAccountActive(uid))) return [];
  const learners = await rows(col("learners").where("user_id", "==", uid));
  const out = new Map<
    string,
    { code: string; name: string; institution_id: string; institution_name: string }
  >();
  for (const l of learners) {
    const enrolments = await rows(
      col("enrolments").where("learner_id", "==", l.id).where("status", "==", "active"),
    );
    const subjects = await rows(col("learner_subjects").where("learner_id", "==", l.id));
    for (const e of enrolments) {
      const inst = await getRow("institutions", String(e["institution_id"]));
      if (inst?.["status"] !== "active") continue;
      for (const ls of subjects) {
        const s = await subjectRow(String(ls["subject_code"]));
        if (!s || (s.institution_id !== null && s.institution_id !== inst.id)) continue;
        out.set(`${s.code}|${inst.id}`, {
          code: s.code,
          name: s.name,
          institution_id: String(inst.id),
          institution_name: String(inst["name"]),
        });
      }
    }
  }
  return [...out.values()].sort(
    (a, b) => a.institution_name.localeCompare(b.institution_name) || a.name.localeCompare(b.name),
  );
}

export async function canAccessSubject(ctx: RpcContext, institutionId: string, code: string) {
  return (await mySubjectRows(ctx)).some(
    (m) => m.institution_id === institutionId && m.code === code,
  );
}

export const SUBJECT_HANDLERS: Record<string, RpcHandler> = {
  set_subject_offering: setSubjectOffering,
  add_school_subject: addSchoolSubject,
  school_subjects: schoolSubjects,
  set_class_subjects: setClassSubjects,
  class_subject_codes: classSubjectCodesHandler,
  apply_class_subjects: applyClassSubjects,
  my_subjects: async (ctx) => mySubjectRows(ctx),
  can_access_subject: async (ctx) =>
    canAccessSubject(
      ctx,
      trimmed(ctx.args["p_institution_id"]),
      str(ctx.args["p_subject_code"]) ?? "",
    ),
};
