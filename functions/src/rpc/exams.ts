/**
 * Question bank, assessments and scheduling: db/pending/P8-01-question-bank.sql,
 * P8-02-assessments.sql and P8-03-assessment-scheduling.sql (stage F7).
 *
 * Collections:
 *   questions/{id}                              a school's reusable questions
 *   assessments/{id}                            a test or exam being built
 *   assessment_questions/{id}                   copies of bank questions, by position
 *   assessment_versions/{assessment_version}    frozen content of each publish
 *   assessment_sittings/{id}                    one class sits one version
 *   sitting_adjustments/{sitting_learner}       extra time or exclusion
 *
 * Attempts, marking and results are in exam-attempts.ts and exam-marking.ts.
 */
import { createHash } from "node:crypto";

import { Timestamp, type Transaction } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  col,
  db,
  docId,
  getRow,
  isAccountActive,
  iso,
  millis,
  newId,
  now,
  ref,
  rows,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { teachesClassSubject } from "./assignments.js";
import { fail } from "./fail.js";
import { canAddResource, gradeLabel, namesOf, staffRole, subjectNames } from "./resources.js";
import { isInstitutionMember, isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

// --- Shared helpers ------------------------------------------------------------------------------

export const QUESTION_TYPES = [
  "multiple_choice",
  "multiple_select",
  "true_false",
  "short_answer",
  "numeric",
  "long_answer",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
const DIFFICULTIES = ["easy", "medium", "hard"];
const KINDS = ["quiz", "test", "exam"];

export const isQuestionType = (v: unknown): v is QuestionType =>
  typeof v === "string" && (QUESTION_TYPES as readonly string[]).includes(v);

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Text argument or null. */
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** ISO text argument to milliseconds, or null. */
export const timeArg = (v: unknown): number | null => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** School date (Africa/Johannesburg, +02:00, no daylight saving) of an instant. */
export const schoolDate = (ms: number) => new Date(ms + 2 * 3_600_000).toISOString().slice(0, 10);

export const learnerName = (l: Row | null) =>
  l ? `${(l["preferred_name"] as string | null)?.trim() || l["first_name"]} ${l["last_name"]}` : "";

/** md5 hex, for the per-attempt shuffle order (the SQL used md5()). */
export const md5 = (s: string) => createHash("md5").update(s).digest("hex");

/** question_body_ok(): is the answer part right for the type? */
export function questionBodyOk(type: unknown, body: unknown): boolean {
  if (!isObject(body)) return false;
  if (type === "multiple_choice" || type === "multiple_select") {
    const options = body["options"];
    if (!Array.isArray(options) || options.length < 2 || options.length > 8) return false;
    let correct = 0;
    for (const o of options) {
      if (!isObject(o)) return false;
      const t = typeof o["text"] === "string" ? o["text"].trim() : "";
      if (t.length < 1 || t.length > 500 || typeof o["correct"] !== "boolean") return false;
      if (o["correct"]) correct++;
    }
    return type === "multiple_choice" ? correct === 1 : correct >= 1;
  }
  if (type === "true_false") return typeof body["answer"] === "boolean";
  if (type === "short_answer") {
    const acc = body["accepted"];
    return (
      Array.isArray(acc) &&
      acc.length >= 1 &&
      acc.length <= 10 &&
      acc.every((x) => typeof x === "string" && x.trim().length >= 1 && x.trim().length <= 200)
    );
  }
  if (type === "numeric") {
    return (
      typeof body["value"] === "number" &&
      typeof body["tolerance"] === "number" &&
      body["tolerance"] >= 0
    );
  }
  const guide = body["guide"];
  return (typeof guide === "string" ? guide : "").length <= 5000;
}

/** assessment_rules_ok(): optional booleans, plus "release" ('manual' | 'on_submit'). */
function rulesOk(rules: unknown): boolean {
  if (!isObject(rules)) return false;
  return Object.entries(rules).every(
    ([k, v]) =>
      (["shuffle_questions", "shuffle_options", "allow_back"].includes(k) &&
        typeof v === "boolean") ||
      (k === "release" && (v === "manual" || v === "on_submit")),
  );
}

/** my_learner_id(): the caller's learner record, if they are a learner. */
export async function myLearnerId(ctx: RpcContext): Promise<string | null> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  const mine = await rows(col("learners").where("user_id", "==", ctx.uid).limit(1));
  return mine[0]?.id ?? null;
}

/** Actor role for the audit log. */
const actorRole = async (ctx: RpcContext, institutionId: string) =>
  staffRole(await isSchoolAdmin(ctx, institutionId));

/** assessment_audit() */
async function assessmentAudit(
  ctx: RpcContext,
  institutionId: string,
  action: string,
  id: string,
  after: Record<string, unknown> | null = null,
  tx?: Transaction,
) {
  const role = await actorRole(ctx, institutionId);
  return writeAudit(
    {
      actor_user_id: ctx.uid,
      actor_role: role,
      institution_id: institutionId,
      action,
      entity_type: "assessment",
      entity_id: id,
      after,
    },
    tx,
  );
}

// --- P8-01 Question bank -------------------------------------------------------------------------

/** can_edit_question(): the author (still on staff) or a school admin. */
async function canEditQuestion(ctx: RpcContext, q: Row | null): Promise<boolean> {
  if (!q) return false;
  const inst = String(q["institution_id"]);
  if (await isSchoolAdmin(ctx, inst)) return true;
  return q["owner_user_id"] === ctx.uid && (await isInstitutionMember(ctx, inst));
}

const saveQuestion: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const a = ctx.args;
  const questionId = text(a["p_question_id"]);
  const inst = String(a["p_institution_id"] ?? "");
  const grade = String(a["p_grade_code"] ?? "");
  const subject = String(a["p_subject_code"] ?? "");
  const type = a["p_type"];
  const prompt = trimmed(a["p_prompt"]);
  const marks = a["p_marks"];
  const topic = trimmed(a["p_topic"]);
  const difficulty = a["p_difficulty"] == null ? null : String(a["p_difficulty"]);
  const body = a["p_body"];

  let old: Row | null = null;
  if (questionId) {
    old = await getRow("questions", questionId);
    if (!old || old["institution_id"] !== inst || !(await canEditQuestion(ctx, old))) {
      fail("LBR03", "Question not found");
    }
  }
  if (!(await canAddResource(ctx, inst, grade, subject))) {
    fail("LBRQ2", "Not your grade and subject");
  }
  if (prompt.length < 3 || prompt.length > 4000) fail("LBRQ1", "Invalid question", "prompt");
  if (typeof marks !== "number" || !Number.isInteger(marks) || marks < 1 || marks > 100) {
    fail("LBRQ1", "Invalid marks", "marks");
  }
  if (topic.length > 100) fail("LBRQ1", "Topic too long", "topic");
  if (difficulty !== null && !DIFFICULTIES.includes(difficulty)) {
    fail("LBRQ1", "Invalid difficulty", "difficulty");
  }
  if (!isQuestionType(type) || !questionBodyOk(type, body)) {
    fail("LBRQ1", "Invalid answer", "body");
  }

  const id = questionId ?? newId();
  const fields = {
    grade_code: grade,
    subject_code: subject,
    topic,
    type,
    prompt,
    marks,
    body,
    updated_at: now(),
  };
  if (old) {
    await ref("questions", id).update({
      ...fields,
      difficulty: difficulty ?? old["difficulty"],
    });
  } else {
    await ref("questions", id).create({
      id,
      institution_id: inst,
      ...fields,
      difficulty: difficulty ?? "medium",
      owner_user_id: uid,
      archived_at: null,
      created_at: now(),
    });
  }
  await writeAudit({
    actor_user_id: uid,
    actor_role: await actorRole(ctx, inst),
    institution_id: inst,
    action: old ? "question.update" : "question.create",
    entity_type: "question",
    entity_id: id,
    after: { grade, subject, type },
  });
  return id;
};

const setQuestionArchived: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const id = String(ctx.args["p_question_id"] ?? "");
  const archive = ctx.args["p_archived"] === true;
  const q = await getRow("questions", id);
  if (!q || !(await canEditQuestion(ctx, q))) fail("LBR03", "Question not found");
  if ((q!["archived_at"] != null) === archive) return false;
  await ref("questions", id).update({ archived_at: archive ? now() : null, updated_at: now() });
  const inst = String(q!["institution_id"]);
  await writeAudit({
    actor_user_id: uid,
    actor_role: await actorRole(ctx, inst),
    institution_id: inst,
    action: archive ? "question.archive" : "question.restore",
    entity_type: "question",
    entity_id: id,
  });
  return true;
};

/** Caches can_add_resource() per grade and subject for one call. */
function addChecker(ctx: RpcContext, institutionId: string) {
  const seen = new Map<string, Promise<boolean>>();
  return (grade: unknown, subject: unknown) => {
    const key = `${String(grade)}|${String(subject)}`;
    if (!seen.has(key)) {
      seen.set(key, canAddResource(ctx, institutionId, String(grade), String(subject)));
    }
    return seen.get(key)!;
  };
}

const schoolQuestions: RpcHandler = async (ctx) => {
  const inst = String(ctx.args["p_institution_id"] ?? "");
  if (!(await isInstitutionMember(ctx, inst))) fail("42501", "Only this school's staff");
  const query = trimmed(ctx.args["p_query"]).toLowerCase();
  const grade = text(ctx.args["p_grade"]);
  const subject = text(ctx.args["p_subject"]);
  const difficulty = text(ctx.args["p_difficulty"]);
  const type = text(ctx.args["p_type"]);
  const archived = ctx.args["p_archived"] === true;
  const mayUse = addChecker(ctx, inst);

  const list = (await rows(col("questions").where("institution_id", "==", inst)))
    .filter((q) => (q["archived_at"] != null) === archived)
    .filter((q) => !grade || q["grade_code"] === grade)
    .filter((q) => !subject || q["subject_code"] === subject)
    .filter((q) => !difficulty || q["difficulty"] === difficulty)
    .filter((q) => !type || q["type"] === type)
    .filter(
      (q) =>
        !query ||
        `${String(q["prompt"])} ${String(q["topic"] ?? "")}`.toLowerCase().includes(query),
    )
    .sort((x, y) => (millis(y["updated_at"]) ?? 0) - (millis(x["updated_at"]) ?? 0));

  const usable: Row[] = [];
  for (const q of list) {
    if (await mayUse(q["grade_code"], q["subject_code"])) usable.push(q);
    if (usable.length >= 200) break;
  }
  const subjects = await subjectNames(usable.map((q) => q["subject_code"]));
  const authors = await namesOf(
    usable.map((q) => q["owner_user_id"]),
    "",
  );
  const admin = await isSchoolAdmin(ctx, inst);
  return usable.map((q) => ({
    id: q.id,
    grade_code: q["grade_code"],
    grade_label: gradeLabel(String(q["grade_code"])),
    subject_code: q["subject_code"],
    subject_name: subjects.get(String(q["subject_code"])) ?? q["subject_code"],
    topic: q["topic"] ?? "",
    difficulty: q["difficulty"],
    type: q["type"],
    prompt: q["prompt"],
    marks: q["marks"],
    body: q["body"],
    archived: q["archived_at"] != null,
    can_edit: admin || q["owner_user_id"] === ctx.uid,
    mine: q["owner_user_id"] === ctx.uid,
    author: authors.get(String(q["owner_user_id"])) ?? "",
    updated_at: iso(q["updated_at"]),
  }));
};

// --- P8-02 Assessments ---------------------------------------------------------------------------

/** can_manage_assessment(): a school admin, or the author while they teach that grade and subject. */
export async function canManageAssessment(ctx: RpcContext, a: Row | null): Promise<boolean> {
  if (!a) return false;
  const inst = String(a["institution_id"]);
  if (await isSchoolAdmin(ctx, inst)) return true;
  return (
    a["owner_user_id"] === ctx.uid &&
    (await canAddResource(ctx, inst, String(a["grade_code"]), String(a["subject_code"])))
  );
}

const questionsOf = (assessmentId: string, tx?: Transaction) =>
  rows(col("assessment_questions").where("assessment_id", "==", assessmentId), tx).then((list) =>
    list.sort((x, y) => Number(x["position"]) - Number(y["position"])),
  );

const saveAssessment: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const a = ctx.args;
  const assessmentId = text(a["p_assessment_id"]);
  const inst = String(a["p_institution_id"] ?? "");
  const grade = String(a["p_grade_code"] ?? "");
  const subject = String(a["p_subject_code"] ?? "");
  const kind = a["p_kind"] == null ? null : String(a["p_kind"]);
  const title = trimmed(a["p_title"]);
  const instructions = typeof a["p_instructions"] === "string" ? a["p_instructions"] : "";
  const duration = a["p_duration_minutes"];
  const rules = a["p_rules"] ?? {};

  let old: Row | null = null;
  if (assessmentId) {
    old = await getRow("assessments", assessmentId);
    if (!old || old["institution_id"] !== inst || !(await canManageAssessment(ctx, old))) {
      fail("LBR03", "Assessment not found");
    }
    if (old!["status"] !== "draft") fail("LBRT4", "Reopen it first");
    if (
      (old!["grade_code"] !== grade || old!["subject_code"] !== subject) &&
      (await questionsOf(assessmentId)).length > 0
    ) {
      fail("LBRT1", "Remove the questions before changing grade or subject", "target");
    }
  }
  if (!(await canAddResource(ctx, inst, grade, subject)))
    fail("LBRT2", "Not your grade and subject");
  if (title.length < 3 || title.length > 150) fail("LBRT1", "Invalid title", "title");
  if (instructions.length > 5000) fail("LBRT1", "Instructions too long", "instructions");
  if (
    typeof duration !== "number" ||
    !Number.isInteger(duration) ||
    duration < 5 ||
    duration > 600
  ) {
    fail("LBRT1", "Invalid duration", "duration");
  }
  if (!rulesOk(rules)) fail("LBRT1", "Invalid rules", "rules");
  if (kind !== null && !KINDS.includes(kind)) fail("LBRT1", "Invalid kind", "kind");

  const id = assessmentId ?? newId();
  const fields = {
    grade_code: grade,
    subject_code: subject,
    title,
    instructions,
    duration_minutes: duration,
    rules,
    updated_at: now(),
  };
  if (old) {
    await ref("assessments", id).update({ ...fields, kind: kind ?? old["kind"] });
  } else {
    await ref("assessments", id).create({
      id,
      institution_id: inst,
      ...fields,
      kind: kind ?? "test",
      status: "draft",
      version: 0,
      published_at: null,
      owner_user_id: uid,
      created_at: now(),
    });
  }
  await assessmentAudit(ctx, inst, old ? "assessment.update" : "assessment.create", id, {
    title,
    grade,
    subject,
  });
  return id;
};

/** Replace the question list, in order. Kept questions keep their copy; new ones are copied. */
const setAssessmentQuestions: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const id = String(ctx.args["p_assessment_id"] ?? "");
  const raw = ctx.args["p_question_ids"] ?? [];
  if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string")) {
    fail("LBRT1", "Invalid questions", "questions");
  }
  const ids = raw as string[];
  const first = await getRow("assessments", id);
  if (!first || !(await canManageAssessment(ctx, first))) fail("LBR03", "Assessment not found");
  if (ids.length > 200) fail("LBRT1", "Too many questions", "questions");
  if (new Set(ids).size !== ids.length) fail("LBRT1", "A question is listed twice", "questions");

  return db().runTransaction(async (tx) => {
    const a = await getRow("assessments", id, tx);
    if (!a) fail("LBR03", "Assessment not found");
    if (a!["status"] !== "draft") fail("LBRT4", "Reopen it first");
    const existing = await questionsOf(id, tx);
    const kept = new Map<string, Row>();
    for (const q of existing) {
      if (q["source_question_id"]) kept.set(String(q["source_question_id"]), q);
    }
    const copies: Row[] = [];
    for (const qid of ids) {
      const k = kept.get(qid);
      if (k) {
        copies.push({ type: k["type"], prompt: k["prompt"], marks: k["marks"], body: k["body"] });
        continue;
      }
      const q = await getRow("questions", qid, tx);
      if (
        !q ||
        q["institution_id"] !== a!["institution_id"] ||
        q["archived_at"] != null ||
        q["grade_code"] !== a!["grade_code"] ||
        q["subject_code"] !== a!["subject_code"]
      ) {
        fail("LBRT5", "Question can't be used");
      }
      copies.push({ type: q!["type"], prompt: q!["prompt"], marks: q!["marks"], body: q!["body"] });
    }
    for (const q of existing) tx.delete(ref("assessment_questions", String(q.id)));
    copies.forEach((c, i) => {
      const qid = newId();
      tx.create(ref("assessment_questions", qid), {
        id: qid,
        assessment_id: id,
        position: i + 1,
        source_question_id: ids[i],
        ...c,
      });
    });
    tx.update(ref("assessments", id), { updated_at: now() });
    return ids.length;
  });
};

/** assessment_content(): everything a frozen version holds. */
function assessmentContent(a: Row, questions: Row[]) {
  return {
    title: a["title"],
    kind: a["kind"],
    instructions: a["instructions"] ?? "",
    duration_minutes: a["duration_minutes"],
    rules: a["rules"] ?? {},
    grade_code: a["grade_code"],
    subject_code: a["subject_code"],
    total_marks: questions.reduce((s, q) => s + Number(q["marks"] ?? 0), 0),
    questions: questions.map((q) => ({
      id: q.id,
      position: q["position"],
      type: q["type"],
      prompt: q["prompt"],
      marks: q["marks"],
      body: q["body"],
    })),
  };
}

const publishAssessment: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const id = String(ctx.args["p_assessment_id"] ?? "");
  const first = await getRow("assessments", id);
  if (!first || !(await canManageAssessment(ctx, first))) fail("LBR03", "Assessment not found");
  const role = await actorRole(ctx, String(first!["institution_id"]));
  return db().runTransaction(async (tx) => {
    const a = await getRow("assessments", id, tx);
    if (!a) fail("LBR03", "Assessment not found");
    if (a!["status"] !== "draft") fail("LBRT4", "Already published");
    const questions = await questionsOf(id, tx);
    if (questions.length === 0) fail("LBRT3", "No questions", "no_questions");
    if (questions.some((q) => !questionBodyOk(q["type"], q["body"]))) {
      fail("LBRT3", "A question is incomplete", "bad_question");
    }
    if (trimmed(a!["instructions"]).length === 0) {
      fail("LBRT3", "No instructions", "no_instructions");
    }
    const version = Number(a!["version"] ?? 0) + 1;
    tx.update(ref("assessments", id), {
      status: "published",
      version,
      published_at: now(),
      updated_at: now(),
    });
    tx.create(ref("assessment_versions", docId(id, version)), {
      assessment_id: id,
      version,
      content: assessmentContent(a!, questions),
      published_at: now(),
      published_by: uid,
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: role,
        institution_id: String(a!["institution_id"]),
        action: "assessment.publish",
        entity_type: "assessment",
        entity_id: id,
        after: { version },
      },
      tx,
    );
    return version;
  });
};

/** Back to draft, or archive / restore. */
const setAssessmentStatus: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const id = String(ctx.args["p_assessment_id"] ?? "");
  const status = String(ctx.args["p_status"] ?? "");
  const a = await getRow("assessments", id);
  if (!a || !(await canManageAssessment(ctx, a))) fail("LBR03", "Assessment not found");
  if (status === "published") fail("LBRT1", "Use publish", "status");
  if (status !== "draft" && status !== "archived") fail("LBRT1", "Invalid status", "status");
  if (a!["status"] === status) return false;
  await ref("assessments", id).update({ status, updated_at: now() });
  await assessmentAudit(
    ctx,
    String(a!["institution_id"]),
    status === "archived" ? "assessment.archive" : "assessment.reopen",
    id,
  );
  return true;
};

const schoolAssessments: RpcHandler = async (ctx) => {
  const inst = String(ctx.args["p_institution_id"] ?? "");
  if (!(await isInstitutionMember(ctx, inst))) fail("42501", "Only this school's staff");
  const mayUse = addChecker(ctx, inst);
  const usable: Row[] = [];
  for (const a of await rows(col("assessments").where("institution_id", "==", inst))) {
    if (await mayUse(a["grade_code"], a["subject_code"])) usable.push(a);
  }
  usable.sort((x, y) => (millis(y["updated_at"]) ?? 0) - (millis(x["updated_at"]) ?? 0));
  const subjects = await subjectNames(usable.map((a) => a["subject_code"]));
  const authors = await namesOf(
    usable.map((a) => a["owner_user_id"]),
    "",
  );
  const admin = await isSchoolAdmin(ctx, inst);
  const out = [];
  for (const a of usable) {
    const questions = await questionsOf(String(a.id));
    out.push({
      id: a.id,
      grade_code: a["grade_code"],
      grade_label: gradeLabel(String(a["grade_code"])),
      subject_code: a["subject_code"],
      subject_name: subjects.get(String(a["subject_code"])) ?? a["subject_code"],
      kind: a["kind"],
      title: a["title"],
      instructions: a["instructions"] ?? "",
      duration_minutes: a["duration_minutes"],
      rules: a["rules"] ?? {},
      status: a["status"],
      version: a["version"] ?? 0,
      published_at: iso(a["published_at"]),
      // Every listed assessment passed can_add_resource(), so only ownership is left to check.
      can_manage: admin || a["owner_user_id"] === ctx.uid,
      author: authors.get(String(a["owner_user_id"])) ?? "",
      question_count: questions.length,
      total_marks: questions.reduce((s, q) => s + Number(q["marks"] ?? 0), 0),
      questions: questions.map((q) => ({
        id: q.id,
        source_question_id: q["source_question_id"] ?? null,
        type: q["type"],
        prompt: q["prompt"],
        marks: q["marks"],
        body: q["body"],
      })),
      updated_at: iso(a["updated_at"]),
    });
  }
  return out;
};

// --- P8-03 Scheduling ----------------------------------------------------------------------------

/** can_schedule_sitting(): same school and grade; an admin, or the managing teacher of that subject. */
export async function canScheduleSitting(
  ctx: RpcContext,
  a: Row | null,
  classId: string,
): Promise<boolean> {
  if (!a) return false;
  const c = await getRow("classes", classId);
  if (!c || c["institution_id"] !== a["institution_id"] || c["grade_code"] !== a["grade_code"]) {
    return false;
  }
  if (await isSchoolAdmin(ctx, String(a["institution_id"]))) return true;
  return (
    (await canManageAssessment(ctx, a)) &&
    (await teachesClassSubject(ctx, classId, String(a["subject_code"])))
  );
}

/** The frozen content a sitting uses (sitting_content()). */
export async function sittingContent(st: Row, tx?: Transaction): Promise<Row> {
  const v = await getRow(
    "assessment_versions",
    docId(String(st["assessment_id"]), Number(st["assessment_version"])),
    tx,
  );
  return (v?.["content"] as Row | undefined) ?? { questions: [], rules: {}, total_marks: 0 };
}

export const adjustmentOf = (sittingId: string, learnerId: string, tx?: Transaction) =>
  getRow("sitting_adjustments", docId(sittingId, learnerId), tx);

/** sitting_eligible(): in the class while it ran, and not excluded. */
export async function sittingEligible(
  st: Row,
  learnerId: string,
  tx?: Transaction,
): Promise<boolean> {
  const opens = schoolDate(millis(st["opens_at"]) ?? 0);
  const closes = schoolDate(millis(st["closes_at"]) ?? 0);
  const memberships = await rows(col("class_memberships").where("learner_id", "==", learnerId), tx);
  const inClass = memberships.some(
    (m) =>
      m["class_id"] === st["class_id"] &&
      String(m["started_on"]) <= closes &&
      (m["ended_on"] == null || String(m["ended_on"]) >= opens),
  );
  if (!inClass) return false;
  return (await adjustmentOf(String(st.id), learnerId, tx))?.["excluded"] !== true;
}

export type SittingAccess =
  "not_eligible" | "upcoming" | "open" | "late_closed" | "closed" | "cancelled";

/** sitting_access(): the single access rule for one learner at one moment. */
export async function sittingAccess(
  st: Row | null,
  learnerId: string,
  at = Date.now(),
  tx?: Transaction,
): Promise<SittingAccess> {
  if (!st || !(await sittingEligible(st, learnerId, tx))) return "not_eligible";
  if (st["cancelled_at"] != null) return "cancelled";
  const opens = millis(st["opens_at"]) ?? 0;
  if (at < opens) return "upcoming";
  if (at >= (millis(st["closes_at"]) ?? 0)) return "closed";
  const late = st["late_entry_minutes"];
  if (typeof late === "number" && at > opens + late * 60_000) return "late_closed";
  return "open";
}

/** sitting_minutes(): the assessment's duration plus any extra time. */
export async function sittingMinutes(
  st: Row,
  learnerId: string,
  content?: Row,
  tx?: Transaction,
): Promise<number> {
  const c = content ?? (await sittingContent(st, tx));
  const extra = Number((await adjustmentOf(String(st.id), learnerId, tx))?.["extra_minutes"] ?? 0);
  return Number(c["duration_minutes"] ?? 0) + extra;
}

/** Create (no p_sitting_id) or change a sitting. */
const scheduleSitting: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const args = ctx.args;
  const sittingId = text(args["p_sitting_id"]);
  const assessmentId = String(args["p_assessment_id"] ?? "");
  const classId = String(args["p_class_id"] ?? "");
  const opens = timeArg(args["p_opens_at"]);
  const closes = timeArg(args["p_closes_at"]);
  const late = args["p_late_entry_minutes"] ?? null;

  const a = await getRow("assessments", assessmentId);
  if (!a || !(await isInstitutionMember(ctx, String(a["institution_id"])))) {
    fail("LBR03", "Assessment not found");
  }
  let old: Row | null = null;
  if (sittingId) {
    old = await getRow("assessment_sittings", sittingId);
    if (
      !old ||
      old["assessment_id"] !== assessmentId ||
      !(await canScheduleSitting(ctx, a, String(old["class_id"])))
    ) {
      fail("LBR03", "Sitting not found");
    }
    if (old!["cancelled_at"] != null) fail("LBRS4", "Sitting cancelled");
    if (
      (millis(old!["opens_at"]) ?? 0) <= Date.now() &&
      (classId !== old!["class_id"] ||
        opens !== millis(old!["opens_at"]) ||
        late !== (old!["late_entry_minutes"] ?? null) ||
        closes === null ||
        closes < (millis(old!["closes_at"]) ?? 0))
    ) {
      fail("LBRS4", "Sitting has started");
    }
  } else if (a!["status"] !== "published" || Number(a!["version"] ?? 0) === 0) {
    fail("LBRS2", "Publish it first");
  }
  if (!(await canScheduleSitting(ctx, a, classId))) fail("LBRS3", "Not your class");
  if (opens === null || closes === null || closes <= opens) {
    fail("LBRS1", "Close after it opens", "closes_at");
  }
  if (closes! - opens! > 30 * 86_400_000) fail("LBRS1", "Window too long", "closes_at");
  if (!sittingId && closes! <= Date.now()) fail("LBRS1", "Closes in the past", "closes_at");
  if (
    late !== null &&
    (typeof late !== "number" || !Number.isInteger(late) || late < 0 || late > 1440)
  ) {
    fail("LBRS1", "Invalid late entry", "late_entry");
  }

  const id = sittingId ?? newId();
  const times = {
    class_id: classId,
    opens_at: Timestamp.fromMillis(opens!),
    closes_at: Timestamp.fromMillis(closes!),
    late_entry_minutes: late,
    updated_at: now(),
  };
  if (old) {
    await ref("assessment_sittings", id).update(times);
  } else {
    await ref("assessment_sittings", id).create({
      id,
      assessment_id: assessmentId,
      assessment_version: Number(a!["version"]),
      institution_id: a!["institution_id"],
      ...times,
      cancelled_at: null,
      results_released_at: null,
      results_released_by: null,
      created_by: uid,
      created_at: now(),
    });
  }
  await assessmentAudit(
    ctx,
    String(a!["institution_id"]),
    old ? "assessment.reschedule" : "assessment.schedule",
    assessmentId,
    {
      sitting: id,
      class: classId,
      opens_at: new Date(opens!).toISOString(),
      closes_at: new Date(closes!).toISOString(),
      late_entry_minutes: late,
    },
  );
  return id;
};

/** A sitting and its assessment, when the caller may schedule it; else LBR03. */
async function scheduledSitting(ctx: RpcContext, sittingId: string) {
  const st = await getRow("assessment_sittings", sittingId);
  const a = st ? await getRow("assessments", String(st["assessment_id"])) : null;
  if (!st || !(await canScheduleSitting(ctx, a, String(st["class_id"])))) {
    fail("LBR03", "Sitting not found");
  }
  return { st: st!, a: a! };
}

const cancelSitting: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const { st } = await scheduledSitting(ctx, String(ctx.args["p_sitting_id"] ?? ""));
  if (st["cancelled_at"] != null) return false;
  await ref("assessment_sittings", String(st.id)).update({
    cancelled_at: now(),
    updated_at: now(),
  });
  await assessmentAudit(
    ctx,
    String(st["institution_id"]),
    "assessment.cancel_sitting",
    String(st["assessment_id"]),
    { sitting: st.id },
  );
  return true;
};

/** Extra time or exclusion for one learner in the class. */
const setSittingAdjustment: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const learnerId = String(ctx.args["p_learner_id"] ?? "");
  const extra = ctx.args["p_extra_minutes"];
  const excluded = ctx.args["p_excluded"] === true;
  const note = trimmed(ctx.args["p_note"]) || null;
  const { st } = await scheduledSitting(ctx, String(ctx.args["p_sitting_id"] ?? ""));
  const inClass = await rows(
    col("class_memberships")
      .where("class_id", "==", st["class_id"])
      .where("learner_id", "==", learnerId)
      .limit(1),
  );
  if (inClass.length === 0) fail("LBRS1", "Not in this class", "learner");
  if (typeof extra !== "number" || !Number.isInteger(extra) || extra < 0 || extra > 600) {
    fail("LBRS1", "Invalid extra time", "extra_minutes");
  }
  if (note && note.length > 200) fail("LBRS1", "Note too long", "note");
  await ref("sitting_adjustments", docId(String(st.id), learnerId)).set({
    sitting_id: st.id,
    learner_id: learnerId,
    extra_minutes: extra,
    excluded,
    note,
    updated_by: uid,
    updated_at: now(),
  });
  await assessmentAudit(
    ctx,
    String(st["institution_id"]),
    "assessment.adjust_sitting",
    String(st["assessment_id"]),
    { sitting: st.id, learner: learnerId, extra_minutes: extra, excluded },
  );
  return true;
};

/** Staff view: an assessment's sittings with the learners and their adjustments. */
const assessmentSittingsFor: RpcHandler = async (ctx) => {
  const a = await getRow("assessments", String(ctx.args["p_assessment_id"] ?? ""));
  if (
    !a ||
    !(await isInstitutionMember(ctx, String(a["institution_id"]))) ||
    !(await canAddResource(
      ctx,
      String(a["institution_id"]),
      String(a["grade_code"]),
      String(a["subject_code"]),
    ))
  ) {
    fail("LBR03", "Assessment not found");
  }
  const sittings = (
    await rows(col("assessment_sittings").where("assessment_id", "==", a!.id))
  ).sort((x, y) => (millis(x["opens_at"]) ?? 0) - (millis(y["opens_at"]) ?? 0));
  const out = [];
  for (const st of sittings) {
    const c = await getRow("classes", String(st["class_id"]));
    const members = await rows(
      col("class_memberships")
        .where("class_id", "==", st["class_id"])
        .where("ended_on", "==", null),
    );
    const learners = [];
    for (const m of members) {
      const l = await getRow("learners", String(m["learner_id"]));
      if (!l) continue;
      const ad = await adjustmentOf(String(st.id), String(l.id));
      learners.push({
        learner_id: l.id,
        name: learnerName(l),
        last: String(l["last_name"] ?? ""),
        first: String(l["first_name"] ?? ""),
        extra_minutes: Number(ad?.["extra_minutes"] ?? 0),
        excluded: ad?.["excluded"] === true,
        note: ad?.["note"] ?? null,
      });
    }
    learners.sort((x, y) => x.last.localeCompare(y.last) || x.first.localeCompare(y.first));
    out.push({
      id: st.id,
      class_id: st["class_id"],
      class_name: c?.["name"] ?? "",
      version: st["assessment_version"],
      opens_at: iso(st["opens_at"]),
      closes_at: iso(st["closes_at"]),
      late_entry_minutes: st["late_entry_minutes"] ?? null,
      cancelled: st["cancelled_at"] != null,
      can_manage: await canScheduleSitting(ctx, a, String(st["class_id"])),
      learners: learners.map(({ last: _l, first: _f, ...rest }) => rest),
    });
  }
  return out;
};

/** Classes the caller may schedule this assessment for (active, same grade). */
const sittingClasses: RpcHandler = async (ctx) => {
  const a = await getRow("assessments", String(ctx.args["p_assessment_id"] ?? ""));
  if (!a) return [];
  const classes = (await rows(col("classes").where("institution_id", "==", a["institution_id"])))
    .filter((c) => c["grade_code"] === a["grade_code"] && c["status"] === "active")
    .sort((x, y) => String(x["name"]).localeCompare(String(y["name"])));
  const out = [];
  for (const c of classes) {
    if (await canScheduleSitting(ctx, a, String(c.id))) out.push({ id: c.id, name: c["name"] });
  }
  return out;
};

/** The learner's sittings that closed in the last 30 days or later, with eligibility applied. */
export async function learnerSittings(learnerId: string): Promise<Row[]> {
  const classIds = new Set(
    (await rows(col("class_memberships").where("learner_id", "==", learnerId))).map((m) =>
      String(m["class_id"]),
    ),
  );
  const since = Date.now() - 30 * 86_400_000;
  const out: Row[] = [];
  for (const classId of classIds) {
    for (const st of await rows(col("assessment_sittings").where("class_id", "==", classId))) {
      if ((millis(st["closes_at"]) ?? 0) <= since) continue;
      if (await sittingEligible(st, learnerId)) out.push(st);
    }
  }
  return out.sort((x, y) => (millis(x["opens_at"]) ?? 0) - (millis(y["opens_at"]) ?? 0));
}

export const EXAM_HANDLERS: Record<string, RpcHandler> = {
  // P8-01
  save_question: saveQuestion,
  set_question_archived: setQuestionArchived,
  school_questions: schoolQuestions,
  // P8-02
  save_assessment: saveAssessment,
  set_assessment_questions: setAssessmentQuestions,
  publish_assessment: publishAssessment,
  set_assessment_status: setAssessmentStatus,
  school_assessments: schoolAssessments,
  // P8-03 (my_sittings is in exam-attempts.ts, with the attempt state of P8-04/05)
  schedule_sitting: scheduleSitting,
  cancel_sitting: cancelSitting,
  set_sitting_adjustment: setSittingAdjustment,
  assessment_sittings_for: assessmentSittingsFor,
  sitting_classes: sittingClasses,
};
