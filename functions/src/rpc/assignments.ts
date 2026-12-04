/**
 * Assignments, submissions and marking: db/pending/P7-01-assignments.sql,
 * P7-02-submissions.sql and P7-03-marking.sql (stage F6).
 *
 * Collections:
 *   assignments/{id}                         also keeps target_class_ids for queries
 *   assignment_targets/{assignment_class}    learner_ids null = the whole class
 *   assignment_files/{assignment_file}
 *   submissions/{assignment_learner}         one per learner per assignment
 *   submission_versions/{submission_version} what was handed in; never changed
 *   submission_marks/{submission_version}    a mark per handed-in version
 * Learners' uploads are file_uploads with assignment_id set (P5-02 + P7-02).
 *
 * Who may open files: resources.ts canReadFile() asks the rules added here
 * with addFileReadRule() (assignment attachments; submitted work).
 */
import { Timestamp, type Transaction } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  col,
  db,
  docId,
  getRow,
  isAccountActive,
  isPlatformAdmin,
  iso,
  millis,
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
import { isLinkedParent, subjectRow } from "./learners.js";
import { addFileReadRule } from "./resources.js";
import { schoolToday } from "./school-settings.js";
import {
  checkUploadRequest,
  deleteStoredObject,
  signedUploadUrl,
  storedObjectMatches,
} from "./storage.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const ids = (v: unknown): string[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((x): x is string => typeof x === "string" && x !== ""))]
    : [];
const timeArg = (v: unknown): number | null => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};
const learnerName = (l: Row) =>
  `${(l["preferred_name"] as string | null) || l["first_name"]} ${l["last_name"]}`;

// --- 1. Who it reaches ----------------------------------------------------------------------------

/** teaches_class_subject(): I teach this subject to this class today (optionally with "can mark"). */
export async function teachesClassSubject(
  ctx: RpcContext,
  classId: string,
  subject: string,
  needCanMark = false,
): Promise<boolean> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  const today = schoolToday();
  const list = await rows(
    col("teaching_assignments")
      .where("class_id", "==", classId)
      .where("subject_code", "==", subject),
  );
  for (const ta of list) {
    if (String(ta["starts_on"]) > today || (ta["ends_on"] != null && String(ta["ends_on"]) < today))
      continue;
    if (needCanMark && ta["can_mark"] === false) continue;
    const m = await getRow("institution_memberships", String(ta["membership_id"]));
    if (!m || m["user_id"] !== ctx.uid || m["status"] !== "active") continue;
    const inst = await getRow("institutions", String(ta["institution_id"]));
    if (inst?.["status"] === "active") return true;
  }
  return false;
}

const targetsOf = (assignmentId: string, tx?: Transaction) =>
  rows(col("assignment_targets").where("assignment_id", "==", assignmentId), tx);

/** assignment_targets_learner(): targeted now (ignores status and release time). */
export async function targetsLearner(a: Row, learnerId: string, targets?: Row[]): Promise<boolean> {
  const list = targets ?? (await targetsOf(String(a.id)));
  const enrolled = await rows(
    col("enrolments")
      .where("learner_id", "==", learnerId)
      .where("institution_id", "==", a["institution_id"])
      .where("status", "==", "active")
      .limit(1),
  );
  if (enrolled.length === 0) return false;
  const current = new Set(
    (
      await rows(
        col("class_memberships").where("learner_id", "==", learnerId).where("ended_on", "==", null),
      )
    ).map((m) => String(m["class_id"])),
  );
  let takes: boolean | null = null;
  for (const t of list) {
    if (!current.has(String(t["class_id"]))) continue;
    const chosen = t["learner_ids"] as string[] | null;
    if (chosen) {
      if (chosen.includes(learnerId)) return true;
      continue;
    }
    if (takes === null) {
      takes =
        (await getRow("learner_subjects", docId(learnerId, String(a["subject_code"])))) !== null;
    }
    if (takes) return true;
  }
  return false;
}

const released = (a: Row) =>
  a["status"] === "published" && (millis(a["release_at"]) ?? Infinity) <= Date.now();

/** assignment_visible_to_learner(): published, released, active school, targeted. */
export async function visibleToLearner(a: Row | null, learnerId: string): Promise<boolean> {
  if (!a || !released(a)) return false;
  const inst = await getRow("institutions", String(a["institution_id"]));
  return inst?.["status"] === "active" && targetsLearner(a, learnerId);
}

/** can_manage_assignment(): I teach the subject to every targeted class. */
export async function canManageAssignment(
  ctx: RpcContext,
  a: Row,
  targets?: Row[],
): Promise<boolean> {
  const list = targets ?? (await targetsOf(String(a.id)));
  if (list.length === 0) return false;
  for (const t of list) {
    if (!(await teachesClassSubject(ctx, String(t["class_id"]), String(a["subject_code"]))))
      return false;
  }
  return true;
}

/** The signed-in learner this assignment has reached (submitting_learner()), or null. */
async function submittingLearner(ctx: RpcContext, assignmentId: string): Promise<Row | null> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  const a = await getRow("assignments", assignmentId);
  for (const l of await rows(col("learners").where("user_id", "==", ctx.uid))) {
    if (await visibleToLearner(a, String(l.id))) return l;
  }
  return null;
}

async function filesJson(fileIds: string[]) {
  const out = [];
  for (const id of fileIds) {
    const f = await getRow("file_uploads", id);
    if (!f) continue;
    out.push({
      id,
      path: f["storage_path"],
      name: f["file_name"],
      type: f["mime_type"],
      size: f["size_bytes"],
      blocked: f["scan_status"] === "infected",
    });
  }
  return out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

const assignmentFileIds = async (assignmentId: string) =>
  (await rows(col("assignment_files").where("assignment_id", "==", assignmentId))).map((f) =>
    String(f["file_id"]),
  );

// --- 2. Create and edit (P7-01) --------------------------------------------------------------------

const saveAssignment: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const existingId = str(ctx.args["p_assignment_id"]);
  const school = trimmed(ctx.args["p_institution_id"]);
  const subject = trimmed(ctx.args["p_subject_code"]);
  const title = trimmed(ctx.args["p_title"]);
  const instructions = str(ctx.args["p_instructions"]) ?? "";
  const maxMarks = ctx.args["p_max_marks"] == null ? null : Number(ctx.args["p_max_marks"]);
  const publish = ctx.args["p_publish"] === true;
  const fileIds = ids(ctx.args["p_file_ids"]);
  let release = timeArg(ctx.args["p_release_at"]) ?? Date.now();
  const due = timeArg(ctx.args["p_due_at"]);

  let old: Row | null = null;
  let wasReleased = false;
  if (existingId) {
    old = await getRow("assignments", existingId);
    if (!old || !(await canManageAssignment(ctx, old))) fail("LBR03", "Assignment not found");
    if (old["status"] === "cancelled") fail("LBRA3", "Cancelled assignments cannot change");
    if (old["institution_id"] !== school || old["subject_code"] !== subject) {
      fail("LBRA3", "The school and subject cannot change");
    }
    wasReleased = released(old);
    if (wasReleased) release = millis(old["release_at"])!; // already out: the release time stays
  }
  if (title.length < 2 || title.length > 150) fail("LBRA1", "Invalid title", "title");
  if (instructions.length > 10_000) fail("LBRA1", "Instructions too long", "instructions");
  if (maxMarks !== null && (!Number.isInteger(maxMarks) || maxMarks < 1 || maxMarks > 1000)) {
    fail("LBRA1", "Invalid marks", "max_marks");
  }
  if (due === null || due <= release)
    fail("LBRA1", "Due time must be after the release time", "due_at");
  if (publish && !wasReleased && due <= Date.now()) fail("LBRA1", "Due time has passed", "due_at");

  const rawTargets = ctx.args["p_targets"];
  if (!Array.isArray(rawTargets) || rawTargets.length < 1 || rawTargets.length > 30) {
    fail("LBRA1", "Choose who gets it", "targets");
  }
  if (fileIds.length > 10) fail("LBRA1", "A file cannot be attached", "files");
  for (const id of fileIds) {
    const f = await getRow("file_uploads", id);
    if (
      !f ||
      f["institution_id"] !== school ||
      f["status"] !== "ready" ||
      f["scan_status"] === "infected" ||
      f["assignment_id"]
    ) {
      fail("LBRA1", "A file cannot be attached", "files");
    }
  }
  const targets: { class_id: string; learner_ids: string[] | null }[] = [];
  for (const raw of rawTargets as Record<string, unknown>[]) {
    const classId = trimmed(raw?.["class_id"]);
    const c = classId ? await getRow("classes", classId) : null;
    if (
      !c ||
      c["institution_id"] !== school ||
      c["status"] !== "active" ||
      !(await teachesClassSubject(ctx, classId, subject))
    ) {
      fail("LBRA2", "You do not teach this subject to that class");
    }
    let chosen: string[] | null = null;
    if (Array.isArray(raw["learner_ids"])) {
      chosen = ids(raw["learner_ids"]);
      if (chosen.length === 0) fail("LBRA1", "Choose learners who are in the class", "targets");
      const inClass = new Set(
        (
          await rows(
            col("class_memberships").where("class_id", "==", classId).where("ended_on", "==", null),
          )
        ).map((m) => String(m["learner_id"])),
      );
      if (chosen.some((l) => !inClass.has(l)))
        fail("LBRA1", "Choose learners who are in the class", "targets");
    }
    if (!targets.some((t) => t.class_id === classId))
      targets.push({ class_id: classId, learner_ids: chosen });
  }

  const id = existingId ?? newId();
  const oldTargets = existingId ? await targetsOf(id) : [];
  const oldFiles = existingId
    ? await rows(col("assignment_files").where("assignment_id", "==", id))
    : [];
  const batch = db().batch();
  const fields = {
    title,
    instructions,
    max_marks: maxMarks,
    release_at: Timestamp.fromMillis(release),
    due_at: Timestamp.fromMillis(due!),
    target_class_ids: targets.map((t) => t.class_id),
    updated_at: now(),
  };
  if (old) {
    // A published assignment stays published.
    batch.update(ref("assignments", id), {
      ...fields,
      status: publish || old["status"] === "published" ? "published" : "draft",
    });
    for (const t of oldTargets) batch.delete(ref("assignment_targets", String(t.id)));
    for (const f of oldFiles) batch.delete(ref("assignment_files", String(f.id)));
  } else {
    batch.create(ref("assignments", id), {
      id,
      institution_id: school,
      subject_code: subject,
      ...fields,
      status: publish ? "published" : "draft",
      cancelled_reason: null,
      rubric: [],
      created_by: ctx.uid,
      created_at: now(),
    });
  }
  for (const t of targets) {
    batch.set(ref("assignment_targets", docId(id, t.class_id)), { assignment_id: id, ...t });
  }
  for (const f of fileIds)
    batch.set(ref("assignment_files", docId(id, f)), { assignment_id: id, file_id: f });
  await batch.commit();
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: "teacher",
    institution_id: school,
    action: existingId ? "assignment.update" : "assignment.create",
    entity_type: "assignment",
    entity_id: id,
    after: { subject, published: publish, due_at: new Date(due!).toISOString() },
  });
  return id;
};

const cancelAssignment: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_assignment_id"]);
  const reason = requireReason(ctx.args["p_reason"]);
  const a = await getRow("assignments", id);
  const admin = a ? await isSchoolAdmin(ctx, String(a["institution_id"])) : false;
  if (!a || !(admin || (await canManageAssignment(ctx, a)) || (await isPlatformAdmin(ctx)))) {
    return fail("LBR03", "Assignment not found");
  }
  if (a["status"] === "cancelled") return false;
  await ref("assignments", id).update({
    status: "cancelled",
    cancelled_reason: reason,
    updated_at: now(),
  });
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: admin ? "school_admin" : "teacher",
    institution_id: String(a["institution_id"]),
    action: "assignment.cancel",
    entity_type: "assignment",
    entity_id: id,
    reason,
  });
  return true;
};

/** Assignments targeting any of these classes (array-contains-any takes 30 at a time). */
async function assignmentsForClasses(classIds: string[]): Promise<Row[]> {
  const out = new Map<string, Row>();
  for (let i = 0; i < classIds.length; i += 30) {
    const chunk = classIds.slice(i, i + 30);
    for (const a of await rows(
      col("assignments").where("target_class_ids", "array-contains-any", chunk),
    )) {
      out.set(String(a.id), a);
    }
  }
  return [...out.values()];
}

/** Classes I teach today (any subject). */
async function myTaughtClasses(ctx: RpcContext): Promise<string[]> {
  if (!ctx.uid) return [];
  const today = schoolToday();
  const out = new Set<string>();
  for (const m of await rows(
    col("institution_memberships").where("user_id", "==", ctx.uid).where("status", "==", "active"),
  )) {
    for (const ta of await rows(col("teaching_assignments").where("membership_id", "==", m.id))) {
      if (
        String(ta["starts_on"]) <= today &&
        (ta["ends_on"] == null || String(ta["ends_on"]) >= today)
      ) {
        out.add(String(ta["class_id"]));
      }
    }
  }
  return [...out];
}

const teacherAssignments: RpcHandler = async (ctx) => {
  const out = [];
  for (const a of await assignmentsForClasses(await myTaughtClasses(ctx))) {
    const targets = await targetsOf(String(a.id));
    if (!(await canManageAssignment(ctx, a, targets))) continue;
    const targetJson = [];
    const reached = new Set<string>();
    for (const t of targets) {
      const c = await getRow("classes", String(t["class_id"]));
      targetJson.push({
        class_id: t["class_id"],
        class_name: c?.["name"] ?? "",
        learner_ids: t["learner_ids"] ?? null,
      });
      for (const m of await rows(
        col("class_memberships")
          .where("class_id", "==", t["class_id"])
          .where("ended_on", "==", null),
      )) {
        const lid = String(m["learner_id"]);
        if (!reached.has(lid) && (await targetsLearner(a, lid, targets))) reached.add(lid);
      }
    }
    targetJson.sort((x, y) => String(x.class_name).localeCompare(String(y.class_name)));
    const s = await subjectRow(String(a["subject_code"]));
    out.push({
      id: a.id,
      institution_id: a["institution_id"],
      subject_code: a["subject_code"],
      subject_name: s?.name ?? a["subject_code"],
      title: a["title"],
      instructions: a["instructions"],
      max_marks: a["max_marks"] ?? null,
      release_at: iso(a["release_at"]),
      due_at: iso(a["due_at"]),
      status: a["status"],
      cancelled_reason: a["cancelled_reason"] ?? null,
      targets: targetJson,
      learner_count: reached.size,
      files: await filesJson(await assignmentFileIds(String(a.id))),
    });
  }
  return out.sort((x, y) => String(y.due_at).localeCompare(String(x.due_at)));
};

/** Assignments that have reached one learner (shared with homework progress). */
export async function assignmentsReaching(learnerId: string): Promise<Row[]> {
  const classIds = (
    await rows(
      col("class_memberships").where("learner_id", "==", learnerId).where("ended_on", "==", null),
    )
  ).map((m) => String(m["class_id"]));
  const out = [];
  for (const a of await assignmentsForClasses(classIds)) {
    if (await visibleToLearner(a, learnerId)) out.push(a);
  }
  return out;
}

const myAssignments: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const out = [];
  for (const l of await rows(col("learners").where("user_id", "==", ctx.uid))) {
    for (const a of await assignmentsReaching(String(l.id))) {
      const inst = await getRow("institutions", String(a["institution_id"]));
      const s = await subjectRow(String(a["subject_code"]));
      out.push({
        id: a.id,
        institution_name: inst?.["name"] ?? "",
        subject_name: s?.name ?? a["subject_code"],
        title: a["title"],
        instructions: a["instructions"],
        max_marks: a["max_marks"] ?? null,
        release_at: iso(a["release_at"]),
        due_at: iso(a["due_at"]),
        files: await filesJson(await assignmentFileIds(String(a.id))),
      });
    }
  }
  return out.sort((x, y) => String(x.due_at).localeCompare(String(y.due_at)));
};

// --- 3. Submissions (P7-02) ------------------------------------------------------------------------

/** submission_open(): may the learner still change their answer? */
const submissionOpen = (status: unknown, due: unknown) => {
  if (status == null || status === "draft" || status === "returned") return true;
  if (status === "submitted") return Date.now() <= (millis(due) ?? 0);
  return false;
};

const beginSubmissionUpload: RpcHandler = async (ctx) => {
  const assignmentId = trimmed(ctx.args["p_assignment_id"]);
  const learner = await submittingLearner(ctx, assignmentId);
  if (!learner) return fail("LBR03", "Assignment not found");
  const { name, mime, size } = checkUploadRequest(
    ctx.args["p_file_name"],
    ctx.args["p_mime_type"],
    ctx.args["p_size_bytes"],
  );
  // Stops one account filling storage.
  const mine = await col("file_uploads")
    .where("uploaded_by", "==", ctx.uid)
    .where("assignment_id", "==", assignmentId)
    .count()
    .get();
  if (mine.data().count >= 40) fail("LBRS2", "Too many files for this assignment");
  const a = (await getRow("assignments", assignmentId))!;
  const school = String(a["institution_id"]);
  const id = newId();
  const path = `${school}/${id}/${name}`;
  await ref("file_uploads", id).create({
    institution_id: school,
    uploaded_by: ctx.uid,
    storage_path: path,
    file_name: name,
    mime_type: mime,
    size_bytes: size,
    status: "pending",
    scan_status: "not_scanned",
    scanned_at: null,
    assignment_id: assignmentId,
    created_at: now(),
    finished_at: null,
  });
  const upload = await signedUploadUrl(path, mime, size);
  return [{ id, storage_path: path, upload_url: upload.url, upload_headers: upload.headers }];
};

const finishSubmissionUpload: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_upload_id"]);
  const f = id ? await getRow("file_uploads", id) : null;
  if (
    !f ||
    f["uploaded_by"] !== ctx.uid ||
    !f["assignment_id"] ||
    !(await submittingLearner(ctx, String(f["assignment_id"])))
  ) {
    return fail("LBR03", "Upload not found");
  }
  if (f["status"] === "ready") return null;
  const path = String(f["storage_path"]);
  const check = await storedObjectMatches(path, Number(f["size_bytes"]), String(f["mime_type"]));
  if (check === "missing") fail("LBRF4", "The file did not arrive");
  if (check === "mismatch") {
    await deleteStoredObject(path);
    fail("LBRF4", "The file does not match what was declared");
  }
  await ref("file_uploads", id).update({ status: "ready", finished_at: now() });
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: "learner",
    institution_id: String(f["institution_id"]),
    action: "file.upload",
    entity_type: "file",
    entity_id: id,
    after: { type: f["mime_type"], size: f["size_bytes"] },
  });
  return null;
};

/** save_submission_draft()'s checks and write; returns the submission id. */
async function saveDraft(ctx: RpcContext, assignmentId: string, text: unknown, files: unknown) {
  const learner = await submittingLearner(ctx, assignmentId);
  if (!learner) return fail("LBR03", "Assignment not found");
  const body = str(text) ?? "";
  if (body.length > 20_000) fail("LBRS1", "Too long", "text");
  const fileIds = ids(files);
  if (fileIds.length > 10) fail("LBRS2", "A file cannot be used");
  for (const id of fileIds) {
    const f = await getRow("file_uploads", id);
    if (
      !f ||
      f["uploaded_by"] !== ctx.uid ||
      f["assignment_id"] !== assignmentId ||
      f["status"] !== "ready" ||
      f["scan_status"] === "infected"
    ) {
      fail("LBRS2", "A file cannot be used");
    }
  }
  const a = (await getRow("assignments", assignmentId))!;
  const learnerId = String(learner.id);
  const id = docId(assignmentId, learnerId);
  // The class it reached them through (for who marks it).
  let classId: string | null = null;
  const current = new Set(
    (
      await rows(
        col("class_memberships").where("learner_id", "==", learnerId).where("ended_on", "==", null),
      )
    ).map((m) => String(m["class_id"])),
  );
  for (const t of await targetsOf(assignmentId)) {
    if (current.has(String(t["class_id"]))) {
      classId = String(t["class_id"]);
      break;
    }
  }
  await db().runTransaction(async (tx) => {
    const s = await getRow("submissions", id, tx);
    if (!submissionOpen(s?.["status"], a["due_at"])) fail("LBRS3", "This can no longer be changed");
    if (!s) {
      tx.create(ref("submissions", id), {
        id,
        assignment_id: assignmentId,
        learner_id: learnerId,
        institution_id: a["institution_id"],
        class_id: classId,
        status: "draft",
        version: 0,
        draft_text: body,
        draft_file_ids: fileIds,
        submitted_at: null,
        is_late: false,
        updated_at: now(),
      });
    } else {
      tx.update(ref("submissions", id), {
        draft_text: body,
        draft_file_ids: fileIds,
        updated_at: now(),
      });
    }
  });
  return { id, a };
}

const saveSubmissionDraft: RpcHandler = async (ctx) =>
  (
    await saveDraft(
      ctx,
      trimmed(ctx.args["p_assignment_id"]),
      ctx.args["p_text"],
      ctx.args["p_file_ids"],
    )
  ).id;

const submitAssignment: RpcHandler = async (ctx) => {
  const assignmentId = trimmed(ctx.args["p_assignment_id"]);
  if (trimmed(ctx.args["p_text"]) === "" && ids(ctx.args["p_file_ids"]).length === 0) {
    fail("LBRS1", "Nothing to submit");
  }
  const { id, a } = await saveDraft(ctx, assignmentId, ctx.args["p_text"], ctx.args["p_file_ids"]); // every check
  const late = Date.now() > (millis(a["due_at"]) ?? 0);
  const version = await db().runTransaction(async (tx) => {
    const s = (await getRow("submissions", id, tx))!;
    if (!submissionOpen(s["status"], a["due_at"])) fail("LBRS3", "This can no longer be changed");
    const v = Number(s["version"] ?? 0) + 1;
    tx.create(ref("submission_versions", docId(id, v)), {
      submission_id: id,
      version: v,
      body: s["draft_text"],
      file_ids: s["draft_file_ids"] ?? [],
      submitted_at: now(),
      is_late: late,
    });
    tx.update(ref("submissions", id), {
      status: "submitted",
      version: v,
      submitted_at: now(),
      is_late: late,
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: "learner",
        institution_id: String(a["institution_id"]),
        action: "submission.submit",
        entity_type: "submission",
        entity_id: id,
        after: { version: v, late },
      },
      tx,
    );
    return v;
  });
  return version;
};

const versionsOf = async (submissionId: string) =>
  (await rows(col("submission_versions").where("submission_id", "==", submissionId))).sort(
    (a, b) => Number(b["version"]) - Number(a["version"]),
  );

const mySubmissions: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const out = [];
  for (const l of await rows(col("learners").where("user_id", "==", ctx.uid))) {
    for (const s of await rows(col("submissions").where("learner_id", "==", l.id))) {
      const a = await getRow("assignments", String(s["assignment_id"]));
      const versions = [];
      for (const v of await versionsOf(String(s.id))) {
        versions.push({
          version: v["version"],
          submitted_at: iso(v["submitted_at"]),
          late: v["is_late"] === true,
          text: v["body"],
          files: await filesJson((v["file_ids"] as string[]) ?? []),
        });
      }
      out.push({
        assignment_id: s["assignment_id"],
        status: s["status"],
        version: s["version"],
        submitted_at: iso(s["submitted_at"]),
        late: s["is_late"] === true,
        open: submissionOpen(s["status"], a?.["due_at"]),
        draft_text: s["draft_text"],
        draft_files: await filesJson((s["draft_file_ids"] as string[]) ?? []),
        versions,
      });
    }
  }
  return out;
};

// --- File read rules (P7-01, P7-02) ----------------------------------------------------------------

// An assignment attachment: the learners it reached, and their linked parents.
addFileReadRule(async (ctx, f) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  for (const af of await rows(col("assignment_files").where("file_id", "==", f.id))) {
    const a = await getRow("assignments", String(af["assignment_id"]));
    const classIds = ((a?.["target_class_ids"] as string[] | undefined) ?? []).slice(0, 30);
    if (!a || !released(a) || classIds.length === 0) continue;
    const learners = await rows(
      col("class_memberships").where("class_id", "in", classIds).where("ended_on", "==", null),
    );
    for (const lid of new Set(learners.map((m) => String(m["learner_id"])))) {
      const l = await getRow("learners", lid);
      if (!l || !(l["user_id"] === ctx.uid || (await isLinkedParent(ctx, lid)))) continue;
      if (await visibleToLearner(a, lid)) return true;
    }
  }
  return false;
});

// Submitted work: its uploader, and once handed in, the subject's teachers for that class and school admins.
addFileReadRule(async (ctx, f) => {
  if (!f["assignment_id"]) return false;
  if (f["uploaded_by"] === ctx.uid && ctx.uid && (await isAccountActive(ctx.uid))) return true;
  const handedIn = await rows(
    col("submission_versions").where("file_ids", "array-contains", f.id).limit(5),
  );
  for (const v of handedIn) {
    const s = await getRow("submissions", String(v["submission_id"]));
    const a = s ? await getRow("assignments", String(s["assignment_id"])) : null;
    if (!s || !a) continue;
    if (await isSchoolAdmin(ctx, String(a["institution_id"]))) return true;
    if (
      s["class_id"] &&
      (await teachesClassSubject(ctx, String(s["class_id"]), String(a["subject_code"])))
    ) {
      return true;
    }
  }
  return false;
});

// --- 4. Marking (P7-03) ----------------------------------------------------------------------------

/** can_mark_submission(): teaching the subject to the learner's class today, with "can mark". */
async function canMark(ctx: RpcContext, s: Row | null, a: Row | null): Promise<boolean> {
  if (!s || !a || !s["class_id"]) return false;
  const inst = await getRow("institutions", String(a["institution_id"]));
  if (inst?.["status"] !== "active") return false;
  return teachesClassSubject(ctx, String(s["class_id"]), String(a["subject_code"]), true);
}

async function markable(ctx: RpcContext, submissionId: string) {
  const s = await getRow("submissions", submissionId);
  const a = s ? await getRow("assignments", String(s["assignment_id"])) : null;
  if (!s || !a || !(await canMark(ctx, s, a))) return fail("LBR03", "Submission not found");
  return { s, a };
}

type RubricRow = { criterion: string; marks: number };

const setAssignmentRubric: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_assignment_id"]);
  const a = await getRow("assignments", id);
  if (!a || !(await canManageAssignment(ctx, a))) return fail("LBR03", "Assignment not found");
  const raw = ctx.args["p_rubric"];
  if (!Array.isArray(raw) || raw.length > 20) fail("LBRM1", "Invalid rubric", "rubric");
  const rubric: RubricRow[] = [];
  for (const item of raw as Record<string, unknown>[]) {
    const criterion = trimmed(item?.["criterion"]);
    const marks = Number(item?.["marks"]);
    if (
      criterion.length < 1 ||
      criterion.length > 150 ||
      !Number.isInteger(marks) ||
      marks < 1 ||
      marks > 1000
    ) {
      fail("LBRM1", "Invalid rubric row", "rubric");
    }
    rubric.push({ criterion: String(item["criterion"]), marks });
  }
  const total = rubric.reduce((n, r) => n + r.marks, 0);
  if (rubric.length > 0 && a["max_marks"] != null && total !== Number(a["max_marks"])) {
    fail("LBRM1", "The rubric must add up to the marks", "rubric_total");
  }
  const same = JSON.stringify(rubric) === JSON.stringify(a["rubric"] ?? []);
  if (!same) {
    // Changing a rubric after marking would make old rubric scores meaningless.
    for (const s of await rows(col("submissions").where("assignment_id", "==", id))) {
      const used = await rows(
        col("submission_marks")
          .where("submission_id", "==", s.id)
          .where("has_rubric_scores", "==", true)
          .limit(1),
      );
      if (used.length > 0) fail("LBRM1", "Marking with this rubric has started", "rubric_used");
    }
  }
  await ref("assignments", id).update({ rubric, updated_at: now() });
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: "teacher",
    institution_id: String(a["institution_id"]),
    action: "assignment.rubric",
    entity_type: "assignment",
    entity_id: id,
    before: { rubric: a["rubric"] ?? [] },
    after: { rubric },
  });
  return null;
};

const saveMark: RpcHandler = async (ctx) => {
  const { s, a } = await markable(ctx, trimmed(ctx.args["p_submission_id"]));
  if (!["submitted", "marked"].includes(String(s["status"])) || Number(s["version"]) < 1) {
    fail("LBRM2", "Nothing handed in to mark");
  }
  const comment = str(ctx.args["p_comment"]) ?? "";
  if (comment.length > 5000) fail("LBRM1", "Comment too long", "comment");
  const rubric = (a["rubric"] as RubricRow[] | undefined) ?? [];
  const rawScores = ctx.args["p_rubric_scores"];
  let rubricScores: number[] | null = null;
  let score: number | null = ctx.args["p_score"] == null ? null : Number(ctx.args["p_score"]);
  if (Array.isArray(rawScores)) {
    rubricScores = rawScores.map(Number);
    if (
      rubric.length === 0 ||
      rubricScores.length !== rubric.length ||
      rubricScores.some((x, i) => !Number.isInteger(x) || x < 0 || x > rubric[i]!.marks)
    ) {
      fail("LBRM1", "Invalid rubric scores", "rubric");
    }
    score = rubricScores.reduce((n, x) => n + x, 0);
  }
  const max = a["max_marks"] == null ? null : Number(a["max_marks"]);
  if (max !== null && (score === null || !Number.isInteger(score) || score < 0 || score > max)) {
    fail("LBRM1", "Invalid score", "score");
  }
  if (max === null && rubricScores === null) score = null; // comment-only assignment
  const version = Number(s["version"]);
  const markId = docId(String(s.id), version);
  const old = await getRow("submission_marks", markId);
  const fields = {
    score,
    rubric_scores: rubricScores,
    has_rubric_scores: rubricScores !== null,
    comment,
    returned: false,
    marked_by: ctx.uid,
    updated_at: now(),
  };
  if (old) await ref("submission_marks", markId).update(fields);
  else {
    await ref("submission_marks", markId).create({
      submission_id: s.id,
      version,
      ...fields,
      released_at: null,
      created_at: now(),
    });
  }
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: "teacher",
    institution_id: String(a["institution_id"]),
    action: "mark.save",
    entity_type: "submission",
    entity_id: String(s.id),
    before: old ? { score: old["score"] ?? null, version: old["version"] } : null,
    after: { score, version, released: old?.["released_at"] != null },
  });
  return null;
};

async function releaseOne(ctx: RpcContext, s: Row, a: Row): Promise<boolean> {
  const markId = docId(String(s.id), Number(s["version"]));
  const m = await getRow("submission_marks", markId);
  if (!m || !["submitted", "marked"].includes(String(s["status"])))
    fail("LBRM2", "No mark to release");
  if (m["released_at"] != null) return false;
  const batch = db().batch();
  batch.update(ref("submission_marks", markId), { released_at: now() });
  batch.update(ref("submissions", String(s.id)), { status: "marked", updated_at: now() });
  await batch.commit();
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: "teacher",
    institution_id: String(a["institution_id"]),
    action: "mark.release",
    entity_type: "submission",
    entity_id: String(s.id),
    after: { score: m["score"] ?? null, version: s["version"] },
  });
  return true;
}

const releaseMark: RpcHandler = async (ctx) => {
  const { s, a } = await markable(ctx, trimmed(ctx.args["p_submission_id"]));
  return releaseOne(ctx, s, a);
};

const releaseAssignmentMarks: RpcHandler = async (ctx) => {
  const a = await getRow("assignments", trimmed(ctx.args["p_assignment_id"]));
  if (!a) return 0;
  let n = 0;
  for (const s of await rows(
    col("submissions").where("assignment_id", "==", a.id).where("status", "==", "submitted"),
  )) {
    const m = await getRow("submission_marks", docId(String(s.id), Number(s["version"])));
    if (!m || m["released_at"] != null || !(await canMark(ctx, s, a))) continue;
    if (await releaseOne(ctx, s, a)) n++;
  }
  return n;
};

const returnSubmission: RpcHandler = async (ctx) => {
  const { s, a } = await markable(ctx, trimmed(ctx.args["p_submission_id"]));
  if (!["submitted", "marked"].includes(String(s["status"])) || Number(s["version"]) < 1) {
    fail("LBRM2", "Nothing handed in to return");
  }
  const comment = trimmed(ctx.args["p_comment"]);
  if (comment.length < 3 || comment.length > 5000) fail("LBRM1", "Say what to correct", "comment");
  const version = Number(s["version"]);
  const markId = docId(String(s.id), version);
  const old = await getRow("submission_marks", markId);
  const fields = {
    score: null,
    rubric_scores: null,
    has_rubric_scores: false,
    comment,
    returned: true,
    released_at: now(),
    marked_by: ctx.uid,
    updated_at: now(),
  };
  const batch = db().batch();
  if (old) batch.update(ref("submission_marks", markId), fields);
  else
    batch.create(ref("submission_marks", markId), {
      submission_id: s.id,
      version,
      ...fields,
      created_at: now(),
    });
  batch.update(ref("submissions", String(s.id)), { status: "returned", updated_at: now() });
  await batch.commit();
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: "teacher",
    institution_id: String(a["institution_id"]),
    action: "mark.return",
    entity_type: "submission",
    entity_id: String(s.id),
    after: { version },
  });
  return null;
};

const markJson = (m: Row | null) =>
  m
    ? {
        score: m["score"] ?? null,
        rubric_scores: m["rubric_scores"] ?? null,
        comment: m["comment"] ?? "",
        returned: m["returned"] === true,
        released_at: iso(m["released_at"]),
      }
    : null;

const assignmentMarking: RpcHandler = async (ctx) => {
  const a = await getRow("assignments", trimmed(ctx.args["p_assignment_id"]));
  if (!a) return fail("LBR03", "Assignment not found");
  const admin =
    (await isSchoolAdmin(ctx, String(a["institution_id"]))) || (await isPlatformAdmin(ctx));
  const targets = await targetsOf(String(a.id));
  const teaches = new Map<string, boolean>();
  for (const t of targets) {
    teaches.set(
      String(t["class_id"]),
      await teachesClassSubject(ctx, String(t["class_id"]), String(a["subject_code"])),
    );
  }
  if (!admin && ![...teaches.values()].some(Boolean)) fail("LBR03", "Assignment not found");

  // Learners it reaches now, plus anyone who already handed in.
  const who = new Map<string, string>();
  for (const t of targets) {
    for (const m of await rows(
      col("class_memberships").where("class_id", "==", t["class_id"]).where("ended_on", "==", null),
    )) {
      const lid = String(m["learner_id"]);
      if (!who.has(lid) && (await targetsLearner(a, lid, targets)))
        who.set(lid, String(t["class_id"]));
    }
  }
  const subs = await rows(col("submissions").where("assignment_id", "==", a.id));
  for (const s of subs) {
    if (Number(s["version"]) > 0 && s["class_id"])
      who.set(String(s["learner_id"]), String(s["class_id"]));
  }

  const learners = [];
  for (const [lid, classId] of who) {
    if (!admin) {
      if (!teaches.has(classId)) {
        teaches.set(classId, await teachesClassSubject(ctx, classId, String(a["subject_code"])));
      }
      if (!teaches.get(classId)) continue;
    }
    const l = await getRow("learners", lid);
    const c = await getRow("classes", classId);
    if (!l) continue;
    const s = subs.find((x) => x["learner_id"] === lid) ?? null;
    const version = Number(s?.["version"] ?? 0);
    // Only handed-in versions: drafts stay private to the learner.
    const v =
      s && version > 0 ? await getRow("submission_versions", docId(String(s.id), version)) : null;
    const m =
      s && version > 0 ? await getRow("submission_marks", docId(String(s.id), version)) : null;
    learners.push({
      learner_id: lid,
      name: learnerName(l),
      learner_number: l["learner_number"],
      class_name: c?.["name"] ?? "",
      submission_id: s?.id ?? null,
      status: s?.["status"] ?? null,
      version,
      submitted_at: iso(s?.["submitted_at"]),
      late: s?.["is_late"] === true,
      text: v?.["body"] ?? null,
      files: await filesJson((v?.["file_ids"] as string[]) ?? []),
      can_mark: s ? await canMark(ctx, s, a) : false,
      mark: markJson(m),
      _last: String(l["last_name"]),
      _first: String(l["first_name"]),
    });
  }
  learners.sort(
    (x, y) =>
      String(x.class_name).localeCompare(String(y.class_name)) ||
      x._last.localeCompare(y._last) ||
      x._first.localeCompare(y._first),
  );
  return {
    assignment_id: a.id,
    title: a["title"],
    max_marks: a["max_marks"] ?? null,
    rubric: a["rubric"] ?? [],
    due_at: iso(a["due_at"]),
    learners: learners.map(({ _last, _first, ...rest }) => rest),
  };
};

/** Released marks for one learner (also used by homework progress). */
export async function releasedResults(learnerId: string) {
  const out = [];
  for (const s of await rows(col("submissions").where("learner_id", "==", learnerId))) {
    const a = await getRow("assignments", String(s["assignment_id"]));
    if (!a || a["status"] !== "published") continue;
    for (const m of await rows(col("submission_marks").where("submission_id", "==", s.id))) {
      if (m["released_at"] == null) continue;
      const sub = await subjectRow(String(a["subject_code"]));
      out.push({
        assignment_id: a.id,
        title: a["title"],
        subject_name: sub?.name ?? a["subject_code"],
        max_marks: a["max_marks"] ?? null,
        rubric: a["rubric"] ?? [],
        version: m["version"],
        score: m["score"] ?? null,
        rubric_scores: m["rubric_scores"] ?? null,
        comment: m["comment"] ?? "",
        returned: m["returned"] === true,
        released_at: iso(m["released_at"]),
      });
    }
  }
  return out.sort((x, y) => String(y.released_at).localeCompare(String(x.released_at)));
}

const learnerResults: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const l = learnerId ? await getRow("learners", learnerId) : null;
  if (
    !l ||
    !ctx.uid ||
    !(await isAccountActive(ctx.uid)) ||
    !(l["user_id"] === ctx.uid || (await isLinkedParent(ctx, learnerId)))
  ) {
    return fail("LBR03", "Learner not found");
  }
  return releasedResults(learnerId);
};

// --- 5. Homework progress (P7-04) -------------------------------------------------------------------

/** homework_state(): one learner on one assignment, from what happened and the deadline. */
export function homeworkState(a: Row, s: Row | null): string {
  const status = s?.["status"];
  if (status === "marked") return "marked";
  if (status === "returned") return "returned";
  if (status === "submitted") return s?.["is_late"] === true ? "late" : "submitted";
  if (Date.now() > (millis(a["due_at"]) ?? 0)) return "overdue";
  if (status === "draft") return "in_progress";
  return "not_started";
}

const learnerHomework: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const l = learnerId ? await getRow("learners", learnerId) : null;
  if (
    !l ||
    !ctx.uid ||
    !(await isAccountActive(ctx.uid)) ||
    !(l["user_id"] === ctx.uid || (await isLinkedParent(ctx, learnerId)))
  ) {
    return fail("LBR03", "Learner not found");
  }
  // Set for them now, or something they already handed in.
  const list = new Map<string, Row>();
  for (const a of await assignmentsReaching(learnerId)) list.set(String(a.id), a);
  const subs = await rows(col("submissions").where("learner_id", "==", learnerId));
  for (const s of subs) {
    if (Number(s["version"]) <= 0 || list.has(String(s["assignment_id"]))) continue;
    const a = await getRow("assignments", String(s["assignment_id"]));
    if (a && released(a)) list.set(String(a.id), a);
  }
  const out = [];
  for (const a of list.values()) {
    const s = subs.find((x) => x["assignment_id"] === a.id) ?? null;
    let score: unknown = null;
    if (s && s["status"] === "marked") {
      const m = await getRow("submission_marks", docId(String(s.id), Number(s["version"])));
      if (m?.["released_at"] != null) score = m["score"] ?? null;
    }
    const sub = await subjectRow(String(a["subject_code"]));
    out.push({
      assignment_id: a.id,
      title: a["title"],
      subject_name: sub?.name ?? a["subject_code"],
      due_at: iso(a["due_at"]),
      state: homeworkState(a, s),
      submitted_at: iso(s?.["submitted_at"]),
      max_marks: a["max_marks"] ?? null,
      score,
    });
  }
  return out.sort((x, y) => String(y.due_at).localeCompare(String(x.due_at)));
};

const teacherHomeworkProgress: RpcHandler = async (ctx) => {
  const out = [];
  for (const a of await assignmentsForClasses(await myTaughtClasses(ctx))) {
    if (a["status"] !== "published") continue;
    const targets = await targetsOf(String(a.id));
    if (!(await canManageAssignment(ctx, a, targets))) continue;
    const subs = await rows(col("submissions").where("assignment_id", "==", a.id));
    let toMark = 0;
    for (const s of subs) {
      if (s["status"] !== "submitted") continue;
      if (!(await getRow("submission_marks", docId(String(s.id), Number(s["version"]))))) toMark++;
    }
    const who = new Set<string>();
    for (const t of targets) {
      for (const m of await rows(
        col("class_memberships")
          .where("class_id", "==", t["class_id"])
          .where("ended_on", "==", null),
      )) {
        const lid = String(m["learner_id"]);
        if (!who.has(lid) && (await targetsLearner(a, lid, targets))) who.add(lid);
      }
    }
    for (const s of subs) if (Number(s["version"]) > 0) who.add(String(s["learner_id"]));
    const learners = [];
    for (const lid of who) {
      const l = await getRow("learners", lid);
      if (!l) continue;
      learners.push({
        learner_id: lid,
        name: learnerName(l),
        state: homeworkState(a, subs.find((x) => x["learner_id"] === lid) ?? null),
        _last: String(l["last_name"]),
        _first: String(l["first_name"]),
      });
    }
    learners.sort((x, y) => x._last.localeCompare(y._last) || x._first.localeCompare(y._first));
    out.push({
      assignment_id: a.id,
      title: a["title"],
      due_at: iso(a["due_at"]),
      released: released(a),
      to_mark: toMark,
      learners: learners.map(({ _last, _first, ...rest }) => rest),
    });
  }
  return out.sort((x, y) => String(y.due_at).localeCompare(String(x.due_at)));
};

export const ASSIGNMENT_HANDLERS: Record<string, RpcHandler> = {
  save_assignment: saveAssignment,
  cancel_assignment: cancelAssignment,
  teacher_assignments: teacherAssignments,
  my_assignments: myAssignments,
  begin_submission_upload: beginSubmissionUpload,
  finish_submission_upload: finishSubmissionUpload,
  save_submission_draft: saveSubmissionDraft,
  submit_assignment: submitAssignment,
  my_submissions: mySubmissions,
  set_assignment_rubric: setAssignmentRubric,
  save_mark: saveMark,
  release_mark: releaseMark,
  release_assignment_marks: releaseAssignmentMarks,
  return_submission: returnSubmission,
  assignment_marking: assignmentMarking,
  learner_results: learnerResults,
  learner_homework: learnerHomework,
  teacher_homework_progress: teacherHomeworkProgress,
};
