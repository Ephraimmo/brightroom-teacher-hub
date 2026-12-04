/**
 * Learning resources (stage F4 of docs/plan/13-firebase-migration.md): ports of
 * db/pending/P5-01-resource-library.sql, P5-02-file-storage.sql and
 * P5-04-resource-publishing.sql, with the same names, arguments and error codes.
 * Where a later file replaced a function, the later version is ported
 * (school_resources from P5-02; my_resources and can_read_file from P5-04).
 *
 * Collections (same names and columns as the tables):
 *   resource_folders/{id}, resources/{id}, file_uploads/{id},
 *   resource_publications/{resource_id_class_id}   unique (resource, class)
 *
 * Not tested (developed only).
 */
import { Timestamp } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  col,
  db,
  docId,
  getRow,
  iso,
  millis,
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
import { subjectOffered, subjectRow, SUBJECTS } from "./learners.js";
import { GRADE_LEVELS, gradeOrder, gradesOf, schoolToday } from "./school-settings.js";
import {
  checkUploadRequest,
  deleteStoredObject,
  signedReadUrl,
  signedUploadUrl,
  storedObjectMatches,
} from "./storage.js";
import { mySubjectRows } from "./subjects.js";
import { isInstitutionMember, isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const KINDS = ["notes", "worksheet", "study_guide", "past_paper", "memo", "video", "link", "other"];
const AUDIENCES = ["staff", "learners"];
const URL_RE = /^https?:\/\/\S+$/;
const YEAR_MS = 365 * 24 * 3_600_000;

// --- Shared lookups ------------------------------------------------------------------------------

export const gradeLabel = (code: string) =>
  GRADE_LEVELS.find((g) => g.code === code)?.label ?? code;

/** Display names from profiles, with a fallback for people without one. */
export async function namesOf(uids: unknown[], fallback: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const uid of new Set(uids.filter((u): u is string => typeof u === "string" && u !== ""))) {
    const p = await getRow("profiles", uid);
    out.set(uid, trimmed(p?.["full_name"]) || fallback);
  }
  return out;
}

export async function subjectNames(codes: unknown[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const code of new Set(codes.map(String))) {
    out.set(code, (await subjectRow(code))?.name ?? code);
  }
  return out;
}

/** Admin or any active member of the school; 42501 otherwise. Returns whether an admin. */
export async function requireStaff(ctx: RpcContext, institutionId: string): Promise<boolean> {
  const admin = await isSchoolAdmin(ctx, institutionId);
  if (!admin && !(await isInstitutionMember(ctx, institutionId))) {
    fail("42501", "Only this school's staff can do this");
  }
  return admin;
}

export const staffRole = (admin: boolean) => (admin ? "school_admin" : "teacher");

/** The caller's teaching assignments at a school that are current or still to come. */
async function myTeaching(ctx: RpcContext, institutionId: string): Promise<Row[]> {
  if (!ctx.uid) return [];
  const memberships = (
    await rows(
      col("institution_memberships")
        .where("institution_id", "==", institutionId)
        .where("user_id", "==", ctx.uid),
    )
  ).filter((m) => m["status"] === "active");
  const today = schoolToday();
  const out: Row[] = [];
  for (const m of memberships) {
    const list = await rows(col("teaching_assignments").where("membership_id", "==", m.id));
    out.push(
      ...list.filter(
        (a) => a["ends_on"] === null || a["ends_on"] === undefined || String(a["ends_on"]) >= today,
      ),
    );
  }
  return out;
}

/** The grade+subject pairs (grade|subject) the caller teaches at a school. */
async function myTeachingPairs(ctx: RpcContext, institutionId: string): Promise<Set<string>> {
  const out = new Set<string>();
  const grades = new Map<string, string | null>();
  for (const a of await myTeaching(ctx, institutionId)) {
    const classId = String(a["class_id"]);
    if (!grades.has(classId))
      grades.set(classId, str((await getRow("classes", classId))?.["grade_code"]));
    const grade = grades.get(classId);
    if (grade) out.add(`${grade}|${String(a["subject_code"])}`);
  }
  return out;
}

/** can_add_resource(): admins for what the school offers; teachers for what they teach. */
export async function canAddResource(
  ctx: RpcContext,
  institutionId: string,
  grade: string,
  subject: string,
): Promise<boolean> {
  if (await isSchoolAdmin(ctx, institutionId)) {
    const offersGrade = (await getRow("institution_grades", docId(institutionId, grade))) !== null;
    return offersGrade && (await subjectOffered(institutionId, subject, grade));
  }
  if (!(await isInstitutionMember(ctx, institutionId))) return false;
  return (await myTeachingPairs(ctx, institutionId)).has(`${grade}|${subject}`);
}

/** can_publish_to_class(): the school's admin, or a teacher of that subject in that class. */
export async function canPublishToClass(
  ctx: RpcContext,
  classId: string,
  subject: string,
): Promise<boolean> {
  const c = await getRow("classes", classId);
  if (!c) return false;
  const school = String(c["institution_id"]);
  if (await isSchoolAdmin(ctx, school)) return true;
  if (!(await isInstitutionMember(ctx, school))) return false;
  return (await myTeaching(ctx, school)).some(
    (a) => a["class_id"] === classId && a["subject_code"] === subject,
  );
}

// --- What a learner may see (P5-04) ---------------------------------------------------------------

interface LearnerView {
  /** institution|subject the learner takes, with names. */
  subjects: Map<string, { name: string; institution_name: string }>;
  /** Classes the learner is in now. */
  classes: Map<string, { institution_id: string; grade_code: string }>;
}

export async function learnerView(ctx: RpcContext): Promise<LearnerView> {
  const view: LearnerView = { subjects: new Map(), classes: new Map() };
  if (!ctx.uid) return view;
  for (const s of await mySubjectRows(ctx)) {
    view.subjects.set(`${s.institution_id}|${s.code}`, {
      name: s.name,
      institution_name: s.institution_name,
    });
  }
  for (const l of await rows(col("learners").where("user_id", "==", ctx.uid))) {
    const memberships = await rows(
      col("class_memberships").where("learner_id", "==", l.id).where("ended_on", "==", null),
    );
    for (const m of memberships) {
      const c = await getRow("classes", String(m["class_id"]));
      if (c) {
        view.classes.set(String(c.id), {
          institution_id: String(m["institution_id"]),
          grade_code: String(c["grade_code"]),
        });
      }
    }
  }
  return view;
}

const isLive = (p: Row, at = Date.now()) => {
  const from = millis(p["publish_at"]) ?? 0;
  const until = millis(p["unpublish_at"]);
  return from <= at && (until === null || until > at);
};

const publicationsOf = (resourceId: string) =>
  rows(col("resource_publications").where("resource_id", "==", resourceId));

/** learner_can_see_resource(): published now to a class they're in, for a subject they take. */
export function learnerSees(view: LearnerView, r: Row, publications: Row[]): boolean {
  if (r["audience"] !== "learners" || (r["archived_at"] ?? null) !== null) return false;
  const school = String(r["institution_id"]);
  if (!view.subjects.has(`${school}|${String(r["subject_code"])}`)) return false;
  return publications.some((p) => {
    const c = view.classes.get(String(p["class_id"]));
    return c && c.institution_id === school && c.grade_code === r["grade_code"] && isLive(p);
  });
}

export async function learnerCanSeeResource(ctx: RpcContext, resourceId: string): Promise<boolean> {
  const r = await getRow("resources", resourceId);
  if (!r) return false;
  return learnerSees(await learnerView(ctx), r, await publicationsOf(resourceId));
}

// --- P5-01: targets and folders ---------------------------------------------------------------------

/** CAPS subjects and the school's own, in catalogue order. */
async function schoolSubjects(institutionId: string) {
  const own = await rows(col("subjects").where("institution_id", "==", institutionId));
  return [
    ...SUBJECTS.map((s) => ({ code: s.code, name: s.name, sort_order: s.sort_order })),
    ...own.map((s) => ({
      code: String(s.id),
      name: String(s["name"]),
      sort_order: Number(s["sort_order"] ?? 100),
    })),
  ];
}

const resourceTargets: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  if (!(await isInstitutionMember(ctx, school))) return [];
  const admin = await isSchoolAdmin(ctx, school);
  const pairs = admin ? null : await myTeachingPairs(ctx, school);
  const subjects = await schoolSubjects(school);
  const out: Row[] = [];
  for (const grade of await gradesOf(school)) {
    for (const s of subjects) {
      const ok = admin
        ? await subjectOffered(school, s.code, grade)
        : pairs!.has(`${grade}|${s.code}`);
      if (ok) {
        out.push({
          grade_code: grade,
          grade_label: gradeLabel(grade),
          subject_code: s.code,
          subject_name: s.name,
          _order: s.sort_order,
        });
      }
    }
  }
  return out
    .sort(
      (a, b) =>
        gradeOrder(String(a["grade_code"])) - gradeOrder(String(b["grade_code"])) ||
        Number(a["_order"]) - Number(b["_order"]) ||
        String(a["subject_name"]).localeCompare(String(b["subject_name"])),
    )
    .map(({ _order, ...rest }) => rest);
};

const saveResourceFolder: RpcHandler = async (ctx) => {
  const a = ctx.args;
  const school = trimmed(a["p_institution_id"]);
  const id = str(a["p_id"]);
  const admin = await requireStaff(ctx, school);
  const name = trimmed(a["p_name"]);
  const grade = str(a["p_grade"]);
  const subject = str(a["p_subject"]);
  if (name.length < 2 || name.length > 80) fail("LBRR1", "Invalid folder name", "name");
  if ((grade === null) !== (subject === null)) {
    fail("LBRR1", "Choose both a grade and a subject, or neither", "subject");
  }
  if (grade === null && !admin) {
    fail("LBRR2", "Teachers choose a grade and subject they teach", "subject");
  }
  if (grade !== null && !(await canAddResource(ctx, school, grade, subject!))) {
    fail("LBRR2", "Not a grade and subject you can add to", "subject");
  }
  const folderId = id ?? newId();
  await db().runTransaction(async (tx) => {
    const all = await rows(col("resource_folders").where("institution_id", "==", school), tx);
    if (all.some((f) => f.id !== id && trimmed(f["name"]).toLowerCase() === name.toLowerCase())) {
      fail("LBRR4", "A folder with this name exists", "name");
    }
    if (id) {
      const f = all.find((x) => x.id === id);
      if (!f || !(admin || f["created_by"] === ctx.uid)) fail("LBR03", "Folder not found");
      tx.update(ref("resource_folders", id), { name, grade_code: grade, subject_code: subject });
    } else {
      tx.create(ref("resource_folders", folderId), {
        institution_id: school,
        name,
        grade_code: grade,
        subject_code: subject,
        created_by: ctx.uid,
        created_at: now(),
      });
    }
  });
  return folderId;
};

// --- P5-01: add, edit, archive -------------------------------------------------------------------------

const saveResource: RpcHandler = async (ctx) => {
  const a = ctx.args;
  const school = trimmed(a["p_institution_id"]);
  const id = str(a["p_id"]);
  const admin = await requireStaff(ctx, school);
  const old = id ? await getRow("resources", id) : null;
  if (
    id &&
    (!old || old["institution_id"] !== school || !(admin || old["owner_user_id"] === ctx.uid))
  ) {
    fail("LBR03", "Resource not found");
  }
  const title = trimmed(a["p_title"]);
  const description = trimmed(a["p_description"]) || null;
  const topic = trimmed(a["p_topic"]) || null;
  const url = trimmed(a["p_link_url"]) || null;
  const kind = str(a["p_kind"]);
  const audience = str(a["p_audience"]);
  const grade = str(a["p_grade"]);
  const subject = str(a["p_subject"]);
  const folderId = str(a["p_folder_id"]);
  if (title.length < 3 || title.length > 150) fail("LBRR1", "Invalid title", "title");
  if (description && description.length > 2000)
    fail("LBRR1", "Description too long", "description");
  if (topic && topic.length > 100) fail("LBRR1", "Topic too long", "topic");
  if (url && (!URL_RE.test(url) || url.length > 2000)) fail("LBRR1", "Invalid link", "link_url");
  if (!kind || !audience || !grade || !subject) fail("LBRR1", "Missing detail", "subject");
  if (!KINDS.includes(kind)) fail("LBRR1", "Invalid kind", "kind");
  if (!AUDIENCES.includes(audience)) fail("LBRR1", "Invalid audience", "audience");
  if (!(await canAddResource(ctx, school, grade, subject))) {
    fail("LBRR2", "Not a grade and subject you can add to", "subject");
  }
  if (folderId) {
    const f = await getRow("resource_folders", folderId);
    if (!f || f["institution_id"] !== school) fail("LBRR3", "Folder not found", "folder");
    if (f["grade_code"] && (f["grade_code"] !== grade || f["subject_code"] !== subject)) {
      fail("LBRR3", "Folder is for another grade or subject", "folder");
    }
  }
  const resourceId = id ?? newId();
  const fields = {
    folder_id: folderId,
    title,
    description,
    kind,
    grade_code: grade,
    subject_code: subject,
    topic,
    link_url: url,
    audience,
    updated_at: now(),
  };
  await db().runTransaction(async (tx) => {
    if (id) {
      tx.update(ref("resources", id), fields);
    } else {
      tx.create(ref("resources", resourceId), {
        ...fields,
        institution_id: school,
        owner_user_id: ctx.uid,
        archived_at: null,
        file_id: null,
        notes: null,
        licence: null,
        copyright_holder: null,
        licence_note: null,
        approved_at: null,
        approved_by: null,
        created_at: now(),
      });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: staffRole(admin),
        institution_id: school,
        action: id ? "resource.update" : "resource.create",
        entity_type: "resource",
        entity_id: resourceId,
        before: old ? { audience: old["audience"] } : null,
        after: { audience, grade, subject },
      },
      tx,
    );
  });
  return resourceId;
};

/** The resource, if the caller is its school's admin or its owner on the staff; LBR03 otherwise. */
async function editableResource(
  ctx: RpcContext,
  id: string | null,
): Promise<{ r: Row; admin: boolean }> {
  const r = id ? await getRow("resources", id) : null;
  if (!r) fail("LBR03", "Resource not found");
  const school = String(r["institution_id"]);
  const admin = await isSchoolAdmin(ctx, school);
  if (!(admin || ((await isInstitutionMember(ctx, school)) && r["owner_user_id"] === ctx.uid))) {
    fail("LBR03", "Resource not found");
  }
  return { r, admin };
}

const setResourceArchived: RpcHandler = async (ctx) => {
  const { r, admin } = await editableResource(ctx, str(ctx.args["p_id"]));
  const archive = ctx.args["p_archived"] === true;
  if (((r["archived_at"] ?? null) !== null) === archive) return false;
  await db().runTransaction(async (tx) => {
    tx.update(ref("resources", r.id!), {
      archived_at: archive ? Timestamp.now() : null,
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: staffRole(admin),
        institution_id: String(r["institution_id"]),
        action: archive ? "resource.archive" : "resource.restore",
        entity_type: "resource",
        entity_id: r.id!,
      },
      tx,
    );
  });
  return true;
};

// --- Browsing ------------------------------------------------------------------------------------------

const matches = (q: string | null, ...parts: unknown[]) =>
  !q ||
  parts
    .map((p) => (typeof p === "string" ? p : ""))
    .join(" ")
    .toLowerCase()
    .includes(q);

async function filesById(ids: unknown[]): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (const id of new Set(ids.filter((x): x is string => typeof x === "string"))) {
    const f = await getRow("file_uploads", id);
    if (f) out.set(id, f);
  }
  return out;
}

const byUpdatedThenTitle = (a: Row, b: Row) =>
  (millis(b["updated_at"]) ?? 0) - (millis(a["updated_at"]) ?? 0) ||
  String(a["title"]).localeCompare(String(b["title"]));

const schoolResources: RpcHandler = async (ctx) => {
  const a = ctx.args;
  const school = trimmed(a["p_institution_id"]);
  const admin = await requireStaff(ctx, school);
  const q = trimmed(a["p_query"]).toLowerCase() || null;
  const grade = str(a["p_grade"]);
  const subject = str(a["p_subject"]);
  const folder = str(a["p_folder_id"]);
  const archived = a["p_archived"] === true;
  const list = (await rows(col("resources").where("institution_id", "==", school)))
    .filter((r) => {
      const isArchived = (r["archived_at"] ?? null) !== null;
      if (archived ? !(isArchived && (admin || r["owner_user_id"] === ctx.uid)) : isArchived) {
        return false;
      }
      return (
        (!grade || r["grade_code"] === grade) &&
        (!subject || r["subject_code"] === subject) &&
        (!folder || r["folder_id"] === folder) &&
        matches(q, r["title"], r["description"], r["topic"])
      );
    })
    .sort(byUpdatedThenTitle)
    .slice(0, 500);
  const folders = new Map(
    (await rows(col("resource_folders").where("institution_id", "==", school))).map((f) => [
      f.id!,
      String(f["name"]),
    ]),
  );
  const names = await namesOf(
    list.map((r) => r["owner_user_id"]),
    "A colleague",
  );
  const subjects = await subjectNames(list.map((r) => r["subject_code"]));
  const files = await filesById(list.map((r) => r["file_id"]));
  return list.map((r) => {
    const f = files.get(String(r["file_id"]));
    const mine = r["owner_user_id"] === ctx.uid;
    return {
      id: r.id,
      title: r["title"],
      description: r["description"] ?? null,
      kind: r["kind"],
      grade_code: r["grade_code"],
      grade_label: gradeLabel(String(r["grade_code"])),
      subject_code: r["subject_code"],
      subject_name: subjects.get(String(r["subject_code"])),
      topic: r["topic"] ?? null,
      link_url: r["link_url"] ?? null,
      audience: r["audience"],
      folder_id: r["folder_id"] ?? null,
      folder_name: r["folder_id"] ? (folders.get(String(r["folder_id"])) ?? null) : null,
      owner_name: names.get(String(r["owner_user_id"])) ?? "A colleague",
      is_mine: mine,
      can_edit: admin || mine,
      archived: (r["archived_at"] ?? null) !== null,
      updated_at: iso(r["updated_at"]),
      file_path: f?.["storage_path"] ?? null,
      file_name: f?.["file_name"] ?? null,
      file_type: f?.["mime_type"] ?? null,
      file_size: f?.["size_bytes"] ?? null,
      file_blocked: f ? f["scan_status"] === "infected" : null,
    };
  });
};

const schoolResourceFolders: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  const admin = await requireStaff(ctx, school);
  const folders = await rows(col("resource_folders").where("institution_id", "==", school));
  const resources = await rows(col("resources").where("institution_id", "==", school));
  return folders
    .sort((a, b) => String(a["name"]).toLowerCase().localeCompare(String(b["name"]).toLowerCase()))
    .map((f) => ({
      id: f.id,
      name: f["name"],
      grade_code: f["grade_code"] ?? null,
      subject_code: f["subject_code"] ?? null,
      resource_count: resources.filter(
        (r) => r["folder_id"] === f.id && (r["archived_at"] ?? null) === null,
      ).length,
      can_edit: admin || f["created_by"] === ctx.uid,
    }));
};

/** my_resources() as P5-04 left it: what's published now to the learner's classes. */
const myResources: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const q = trimmed(ctx.args["p_query"]).toLowerCase() || null;
  const view = await learnerView(ctx);
  const pubsByResource = new Map<string, Row[]>();
  for (const classId of view.classes.keys()) {
    for (const p of await rows(col("resource_publications").where("class_id", "==", classId))) {
      const key = String(p["resource_id"]);
      pubsByResource.set(key, [...(pubsByResource.get(key) ?? []), p]);
    }
  }
  const visible: Row[] = [];
  for (const [id, pubs] of pubsByResource) {
    const r = await getRow("resources", id);
    if (
      r &&
      learnerSees(view, r, pubs) &&
      matches(q, r["title"], r["description"], r["topic"], r["notes"])
    ) {
      visible.push(r);
    }
  }
  const names = await namesOf(
    visible.map((r) => r["owner_user_id"]),
    "Your teacher",
  );
  const files = await filesById(visible.map((r) => r["file_id"]));
  return visible
    .map((r) => {
      const s = view.subjects.get(`${String(r["institution_id"])}|${String(r["subject_code"])}`)!;
      const f = files.get(String(r["file_id"]));
      const usable = f && f["status"] === "ready" && f["scan_status"] !== "infected" ? f : null;
      return {
        id: r.id,
        title: r["title"],
        description: r["description"] ?? null,
        kind: r["kind"],
        subject_code: r["subject_code"],
        subject_name: s.name,
        topic: r["topic"] ?? null,
        link_url: r["link_url"] ?? null,
        institution_name: s.institution_name,
        owner_name: names.get(String(r["owner_user_id"])) ?? "Your teacher",
        updated_at: iso(r["updated_at"]),
        file_path: usable?.["storage_path"] ?? null,
        file_name: usable?.["file_name"] ?? null,
        file_type: usable?.["mime_type"] ?? null,
        file_size: usable?.["size_bytes"] ?? null,
        has_notes: (r["notes"] ?? null) !== null,
        _updated: millis(r["updated_at"]) ?? 0,
      };
    })
    .sort(
      (a, b) =>
        String(a.subject_name).localeCompare(String(b.subject_name)) ||
        b._updated - a._updated ||
        String(a.title).localeCompare(String(b.title)),
    )
    .slice(0, 500)
    .map(({ _updated, ...rest }) => rest);
};

// --- P5-02: files ------------------------------------------------------------------------------------------

const beginFileUpload: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const school = trimmed(ctx.args["p_institution_id"]);
  if (!(await isInstitutionMember(ctx, school))) {
    fail("42501", "Only this school's staff can upload");
  }
  const { name, mime, size } = checkUploadRequest(
    ctx.args["p_file_name"],
    ctx.args["p_mime_type"],
    ctx.args["p_size_bytes"],
  );
  const id = newId();
  const path = `${school}/${id}/${name}`;
  await ref("file_uploads", id).create({
    institution_id: school,
    uploaded_by: uid,
    storage_path: path,
    file_name: name,
    mime_type: mime,
    size_bytes: size,
    status: "pending",
    scan_status: "not_scanned",
    scanned_at: null,
    created_at: now(),
    finished_at: null,
  });
  const upload = await signedUploadUrl(path, mime, size);
  return [{ id, storage_path: path, upload_url: upload.url, upload_headers: upload.headers }];
};

const finishFileUpload: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const id = str(ctx.args["p_upload_id"]);
  const f = id ? await getRow("file_uploads", id) : null;
  if (
    !f ||
    f["uploaded_by"] !== uid ||
    !(await isInstitutionMember(ctx, String(f["institution_id"])))
  ) {
    fail("LBR03", "Upload not found");
  }
  if (f["status"] === "ready") return null;
  const path = String(f["storage_path"]);
  const check = await storedObjectMatches(path, Number(f["size_bytes"]), String(f["mime_type"]));
  if (check === "missing") fail("LBRF4", "The file did not arrive");
  if (check === "mismatch") {
    // Don't leave a half-finished upload behind.
    await deleteStoredObject(path);
    fail("LBRF4", "The file does not match what was declared");
  }
  await db().runTransaction(async (tx) => {
    tx.update(ref("file_uploads", f.id!), { status: "ready", finished_at: now() });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "staff",
        institution_id: String(f["institution_id"]),
        action: "file.upload",
        entity_type: "file",
        entity_id: f.id!,
        after: { type: f["mime_type"], size: f["size_bytes"] },
      },
      tx,
    );
  });
  return null;
};

const setResourceFile: RpcHandler = async (ctx) => {
  const { r, admin } = await editableResource(ctx, str(ctx.args["p_resource_id"]));
  const uploadId = str(ctx.args["p_upload_id"]);
  if (uploadId) {
    const f = await getRow("file_uploads", uploadId);
    if (
      !f ||
      f["status"] !== "ready" ||
      f["scan_status"] === "infected" ||
      f["institution_id"] !== r["institution_id"] ||
      !(admin || f["uploaded_by"] === ctx.uid)
    ) {
      fail("LBRF5", "That file can't be attached");
    }
  }
  await db().runTransaction(async (tx) => {
    tx.update(ref("resources", r.id!), { file_id: uploadId, updated_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: staffRole(admin),
        institution_id: String(r["institution_id"]),
        action: uploadId ? "resource.file_attach" : "resource.file_remove",
        entity_type: "resource",
        entity_id: r.id!,
        after: uploadId ? { file: uploadId } : null,
      },
      tx,
    );
  });
  return null;
};

/** can_read_file() as P5-04 left it: the school's staff, or a learner who can see a resource using it. */
/** Extra ways to be allowed a file, added by later stages (F6: assignment files, submitted work). */
export type FileReadRule = (ctx: RpcContext, file: Row) => Promise<boolean>;
const fileReadRules: FileReadRule[] = [];
export const addFileReadRule = (rule: FileReadRule) => {
  fileReadRules.push(rule);
};

export async function canReadFile(ctx: RpcContext, path: string): Promise<boolean> {
  const [f] = await rows(col("file_uploads").where("storage_path", "==", path).limit(1));
  if (!f || f["status"] !== "ready" || f["scan_status"] === "infected") return false;
  // Learners' submission uploads (assignment_id set) aren't ordinary school files (P7-02).
  if (!f["assignment_id"] && (await isInstitutionMember(ctx, String(f["institution_id"]))))
    return true;
  const using = await rows(col("resources").where("file_id", "==", f.id));
  if (using.length > 0) {
    const view = await learnerView(ctx);
    for (const r of using) {
      if (learnerSees(view, r, await publicationsOf(r.id!))) return true;
    }
  }
  for (const rule of fileReadRules) {
    if (await rule(ctx, f)) return true;
  }
  return false;
}

/**
 * New on Firebase (Supabase did this with the storage policy and
 * createSignedUrl): a 5-minute link to a learning file the caller may read.
 */
const learningFileLink: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const path = trimmed(ctx.args["p_path"]);
  if (!path || !(await canReadFile(ctx, path))) fail("LBR03", "File not found");
  return signedReadUrl(path, str(ctx.args["p_download_as"]));
};

// --- P5-04: notes and publishing ---------------------------------------------------------------------------

const setResourceNotes: RpcHandler = async (ctx) => {
  const { r } = await editableResource(ctx, str(ctx.args["p_resource_id"]));
  const notes = trimmed(ctx.args["p_notes"]) || null;
  if (notes && notes.length > 20_000) fail("LBRR1", "Notes too long", "notes");
  await ref("resources", r.id!).update({ notes, updated_at: now() });
  return null;
};

const resourceNotes: RpcHandler = async (ctx) => {
  const id = str(ctx.args["p_resource_id"]);
  const r = id ? await getRow("resources", id) : null;
  if (!r) return null;
  if (
    (await isInstitutionMember(ctx, String(r["institution_id"]))) ||
    (await learnerCanSeeResource(ctx, r.id!))
  ) {
    return r["notes"] ?? null;
  }
  return null;
};

function timeArg(v: unknown, hint: string): number | null {
  if (v === null || v === undefined || v === "") return null;
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  if (Number.isNaN(t)) fail("LBRP1", "Invalid date", hint);
  return t;
}

const publishResource: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const id = str(ctx.args["p_resource_id"]);
  const r = id ? await getRow("resources", id) : null;
  const school = String(r?.["institution_id"] ?? "");
  if (!r || !(await isInstitutionMember(ctx, school))) fail("LBR03", "Resource not found");
  if (r["audience"] !== "learners" || (r["archived_at"] ?? null) !== null) {
    fail("LBRP3", "This resource can't be published");
  }
  const at = Date.now();
  const from = timeArg(ctx.args["p_publish_at"], "publish_at") ?? at;
  const until = timeArg(ctx.args["p_unpublish_at"], "unpublish_at");
  if (from > at + YEAR_MS) fail("LBRP1", "Too far ahead", "publish_at");
  if (until !== null && until <= Math.max(from, at)) {
    fail("LBRP1", "End must be after the start", "unpublish_at");
  }
  const classIds = Array.isArray(ctx.args["p_class_ids"])
    ? [...new Set((ctx.args["p_class_ids"] as unknown[]).map(String))]
    : [];
  if (classIds.length === 0) fail("LBRP2", "Choose a class", "classes");
  for (const classId of classIds) {
    const c = await getRow("classes", classId);
    if (
      !c ||
      c["institution_id"] !== school ||
      c["grade_code"] !== r["grade_code"] ||
      c["status"] !== "active" ||
      !(await canPublishToClass(ctx, classId, String(r["subject_code"])))
    ) {
      fail("LBRP2", "You can't publish to that class", "classes");
    }
  }
  const admin = await isSchoolAdmin(ctx, school);
  await db().runTransaction(async (tx) => {
    const existing = await Promise.all(
      classIds.map((c) => tx.get(ref("resource_publications", docId(r.id!, c)))),
    );
    classIds.forEach((classId, i) => {
      const fields = {
        publish_at: Timestamp.fromMillis(from),
        unpublish_at: until === null ? null : Timestamp.fromMillis(until),
        published_by: uid,
        updated_at: now(),
      };
      const doc = ref("resource_publications", docId(r.id!, classId));
      if (existing[i]!.exists) {
        tx.update(doc, fields);
      } else {
        tx.create(doc, {
          ...fields,
          id: newId(),
          institution_id: school,
          resource_id: r.id,
          class_id: classId,
          created_at: now(),
        });
      }
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: staffRole(admin),
        institution_id: school,
        action: "resource.publish",
        entity_type: "resource",
        entity_id: r.id!,
        after: {
          classes: ctx.args["p_class_ids"],
          from: new Date(from).toISOString(),
          until: until === null ? null : new Date(until).toISOString(),
        },
      },
      tx,
    );
  });
  return classIds.length;
};

/** Stops showing it to a class: removed if it never started, otherwise ended now. */
const unpublishResource: RpcHandler = async (ctx) => {
  const id = str(ctx.args["p_resource_id"]);
  const classId = trimmed(ctx.args["p_class_id"]);
  const r = id ? await getRow("resources", id) : null;
  if (!r || !(await canPublishToClass(ctx, classId, String(r["subject_code"])))) {
    fail("LBR03", "Resource not found");
  }
  const admin = await isSchoolAdmin(ctx, String(r["institution_id"]));
  return db().runTransaction(async (tx) => {
    const doc = ref("resource_publications", docId(r.id!, classId));
    const p = await getRow("resource_publications", doc.id, tx);
    const at = Date.now();
    const until = millis(p?.["unpublish_at"]);
    if (!p || (until !== null && until <= at)) return false;
    if ((millis(p["publish_at"]) ?? 0) > at) tx.delete(doc);
    else tx.update(doc, { unpublish_at: Timestamp.fromMillis(at), updated_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: staffRole(admin),
        institution_id: String(r["institution_id"]),
        action: "resource.unpublish",
        entity_type: "resource",
        entity_id: r.id!,
        after: { class: classId },
      },
      tx,
    );
    return true;
  });
};

const resourcePublishing: RpcHandler = async (ctx) => {
  const id = str(ctx.args["p_resource_id"]);
  const r = id ? await getRow("resources", id) : null;
  const school = String(r?.["institution_id"] ?? "");
  if (!r || !(await isInstitutionMember(ctx, school))) fail("LBR03", "Resource not found");
  const subject = String(r["subject_code"]);
  const classes = await rows(
    col("classes").where("institution_id", "==", school).where("grade_code", "==", r["grade_code"]),
  );
  const pubs = new Map((await publicationsOf(r.id!)).map((p) => [String(p["class_id"]), p]));
  const years = new Map<string, boolean>();
  const out: Row[] = [];
  for (const c of classes) {
    const p = pubs.get(c.id!);
    const canChange = await canPublishToClass(ctx, c.id!, subject);
    const yearId = String(c["academic_year_id"]);
    if (!years.has(yearId))
      years.set(yearId, (await getRow("academic_years", yearId))?.["is_current"] === true);
    if (p || (c["status"] === "active" && years.get(yearId) && canChange)) {
      out.push({
        class_id: c.id,
        class_name: c["name"],
        publish_at: p ? iso(p["publish_at"]) : null,
        unpublish_at: p ? iso(p["unpublish_at"]) : null,
        can_change: canChange,
      });
    }
  }
  return out.sort((a, b) => String(a["class_name"]).localeCompare(String(b["class_name"])));
};

const schoolPublicationSummary: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  if (!(await isInstitutionMember(ctx, school))) {
    fail("42501", "Only this school's staff can do this");
  }
  const resources = await rows(col("resources").where("institution_id", "==", school));
  const pubs = await rows(col("resource_publications").where("institution_id", "==", school));
  const classNames = new Map(
    (await rows(col("classes").where("institution_id", "==", school))).map((c) => [
      c.id!,
      String(c["name"]),
    ]),
  );
  const at = Date.now();
  return resources.map((r) => {
    const mine = pubs.filter((p) => p["resource_id"] === r.id);
    const names = (list: Row[]) =>
      list
        .map((p) => classNames.get(String(p["class_id"])) ?? "")
        .filter(Boolean)
        .sort();
    return {
      resource_id: r.id,
      live_classes: names(mine.filter((p) => isLive(p, at))),
      scheduled_classes: names(mine.filter((p) => (millis(p["publish_at"]) ?? 0) > at)),
      has_notes: (r["notes"] ?? null) !== null,
    };
  });
};

export const RESOURCE_HANDLERS: Record<string, RpcHandler> = {
  // P5-01
  resource_targets: resourceTargets,
  save_resource_folder: saveResourceFolder,
  save_resource: saveResource,
  set_resource_archived: setResourceArchived,
  school_resources: schoolResources,
  school_resource_folders: schoolResourceFolders,
  my_resources: myResources,
  // P5-02
  begin_file_upload: beginFileUpload,
  finish_file_upload: finishFileUpload,
  set_resource_file: setResourceFile,
  learning_file_link: learningFileLink,
  // P5-04
  set_resource_notes: setResourceNotes,
  resource_notes: resourceNotes,
  publish_resource: publishResource,
  unpublish_resource: unpublishResource,
  resource_publishing: resourcePublishing,
  school_publication_summary: schoolPublicationSummary,
};
