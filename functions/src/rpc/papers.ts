/**
 * Question papers, their annotations, and the school library (stage F4 of
 * docs/plan/13-firebase-migration.md): ports of
 * db/pending/P5-05-question-papers.sql, P5-07-paper-annotations.sql and
 * P5-11-library-catalogue.sql, with the same names, arguments and error codes.
 *
 * Collections (same names and columns as the tables):
 *   question_papers/{id}
 *   question_paper_files/{paper_id_position}
 *   paper_annotations/{paper_id_position_page_owner}   one layer per person per page
 *
 * Staff of the school only; learners and parents never see papers.
 * The original files are never changed: no handler replaces a paper's files.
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
  int,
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
import {
  canAddResource,
  gradeLabel,
  namesOf,
  requireStaff,
  staffRole,
  subjectNames,
} from "./resources.js";
import { gradeOrder } from "./school-settings.js";
import { isInstitutionMember, isSchoolAdmin } from "./tenancy.js";
import type { RpcHandler } from "./types.js";

const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_DRAWING_ITEMS = 2000;
const MAX_DRAWING_BYTES = 1_000_000;

/** check_paper_details() */
function checkPaperDetails(title: unknown, year: unknown, label: unknown, source: unknown) {
  const t = trimmed(title);
  if (t.length < 3 || t.length > 150) fail("LBRQ1", "Invalid title", "title");
  if (
    year !== null &&
    year !== undefined &&
    !(int(year) !== null && int(year)! >= 1990 && int(year)! <= 2100)
  ) {
    fail("LBRQ1", "Invalid year", "exam_year");
  }
  if ((str(label) ?? "").length > 60) fail("LBRQ1", "Label too long", "paper_label");
  if ((str(source) ?? "").length > 150) fail("LBRQ1", "Source too long", "source");
}

/** Drawing data: an array of at most 2000 items and 1 MB (as the SQL CHECKs). */
export function validDrawing(items: unknown): items is unknown[] {
  return (
    Array.isArray(items) &&
    items.length <= MAX_DRAWING_ITEMS &&
    Buffer.byteLength(JSON.stringify(items)) <= MAX_DRAWING_BYTES
  );
}

// --- P5-05: papers ---------------------------------------------------------------------------------

const createQuestionPaper: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const a = ctx.args;
  const school = trimmed(a["p_institution_id"]);
  const admin = await requireStaff(ctx, school);
  checkPaperDetails(a["p_title"], a["p_exam_year"], a["p_paper_label"], a["p_source"]);
  const grade = str(a["p_grade"]);
  const subject = str(a["p_subject"]);
  if (!grade || !subject || !(await canAddResource(ctx, school, grade, subject))) {
    fail("LBRR2", "Not a grade and subject you can add to", "subject");
  }
  const fileIds = Array.isArray(a["p_file_ids"]) ? (a["p_file_ids"] as unknown[]).map(String) : [];
  const count = fileIds.length;
  if (count < 1 || count > 40 || new Set(fileIds).size !== count) {
    fail("LBRQ2", "Add 1 to 40 files", "files");
  }
  const files: Row[] = [];
  for (const id of fileIds) {
    const f = await getRow("file_uploads", id);
    if (
      !f ||
      f["institution_id"] !== school ||
      f["status"] !== "ready" ||
      f["scan_status"] === "infected" ||
      f["uploaded_by"] !== uid
    ) {
      fail("LBRQ2", "Those files can't be used", "files");
    }
    files.push(f);
  }
  const images = files.filter((f) => String(f["mime_type"]).startsWith("image/")).length;
  // Several files only when they're page pictures; one file may be a PDF, Word or picture.
  if (
    (count > 1 && images !== count) ||
    files.some((f) => {
      const t = String(f["mime_type"]);
      return !t.startsWith("image/") && t !== "application/pdf" && t !== WORD;
    })
  ) {
    fail("LBRQ2", "Use one PDF or Word file, or pictures of the pages", "files");
  }
  const pages = int(a["p_page_count"]);
  const id = newId();
  await db().runTransaction(async (tx) => {
    tx.create(ref("question_papers", id), {
      institution_id: school,
      title: trimmed(a["p_title"]),
      grade_code: grade,
      subject_code: subject,
      exam_year: int(a["p_exam_year"]),
      paper_label: trimmed(a["p_paper_label"]) || null,
      source: trimmed(a["p_source"]) || null,
      page_count:
        images === count ? count : pages !== null && pages >= 1 && pages <= 500 ? pages : null,
      status: "active",
      owner_user_id: uid,
      licence: null,
      copyright_holder: null,
      licence_note: null,
      approved_at: null,
      approved_by: null,
      created_at: now(),
      updated_at: now(),
    });
    fileIds.forEach((fileId, i) => {
      tx.create(ref("question_paper_files", docId(id, i + 1)), {
        paper_id: id,
        position: i + 1,
        file_id: fileId,
      });
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: staffRole(admin),
        institution_id: school,
        action: "paper.create",
        entity_type: "question_paper",
        entity_id: id,
        after: { grade, subject, files: count },
      },
      tx,
    );
  });
  return id;
};

const updateQuestionPaper: RpcHandler = async (ctx) => {
  const a = ctx.args;
  const id = str(a["p_id"]);
  const p = id ? await getRow("question_papers", id) : null;
  if (!p) fail("LBR03", "Paper not found");
  const school = String(p["institution_id"]);
  const admin = await isSchoolAdmin(ctx, school);
  if (!(admin || ((await isInstitutionMember(ctx, school)) && p["owner_user_id"] === ctx.uid))) {
    fail("LBR03", "Paper not found");
  }
  checkPaperDetails(a["p_title"], a["p_exam_year"], a["p_paper_label"], a["p_source"]);
  const archived = a["p_archived"] === true;
  await db().runTransaction(async (tx) => {
    tx.update(ref("question_papers", p.id!), {
      title: trimmed(a["p_title"]),
      exam_year: int(a["p_exam_year"]),
      paper_label: trimmed(a["p_paper_label"]) || null,
      source: trimmed(a["p_source"]) || null,
      status: archived ? "archived" : "active",
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: staffRole(admin),
        institution_id: school,
        action: "paper.update",
        entity_type: "question_paper",
        entity_id: p.id!,
        after: { archived },
      },
      tx,
    );
  });
  return null;
};

export async function paperFiles(paperId: string) {
  const list = (await rows(col("question_paper_files").where("paper_id", "==", paperId))).sort(
    (a, b) => Number(a["position"]) - Number(b["position"]),
  );
  const out: Row[] = [];
  for (const pf of list) {
    const f = await getRow("file_uploads", String(pf["file_id"]));
    if (f) {
      out.push({
        path: f["storage_path"],
        name: f["file_name"],
        type: f["mime_type"],
        size: f["size_bytes"],
        blocked: f["scan_status"] === "infected",
      });
    }
  }
  return out;
}

const schoolQuestionPapers: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  const admin = await requireStaff(ctx, school);
  const q = trimmed(ctx.args["p_query"]).toLowerCase() || null;
  const archived = ctx.args["p_archived"] === true;
  const all = (await rows(col("question_papers").where("institution_id", "==", school))).filter(
    (p) => (p["status"] === "archived") === archived,
  );
  const subjects = await subjectNames(all.map((p) => p["subject_code"]));
  const list = all
    .filter((p) => {
      if (!q) return true;
      const text = [
        p["title"],
        p["source"] ?? "",
        p["paper_label"] ?? "",
        subjects.get(String(p["subject_code"])),
        p["exam_year"] ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return text.includes(q);
    })
    .sort((a, b) => (millis(b["created_at"]) ?? 0) - (millis(a["created_at"]) ?? 0))
    .slice(0, 500);
  const names = await namesOf(
    list.map((p) => p["owner_user_id"]),
    "A colleague",
  );
  const out: Row[] = [];
  for (const p of list) {
    out.push({
      id: p.id,
      title: p["title"],
      grade_code: p["grade_code"],
      grade_label: gradeLabel(String(p["grade_code"])),
      subject_code: p["subject_code"],
      subject_name: subjects.get(String(p["subject_code"])),
      exam_year: p["exam_year"] ?? null,
      paper_label: p["paper_label"] ?? null,
      source: p["source"] ?? null,
      page_count: p["page_count"] ?? null,
      archived: p["status"] === "archived",
      owner_name: names.get(String(p["owner_user_id"])) ?? "A colleague",
      can_edit: admin || p["owner_user_id"] === ctx.uid,
      files: await paperFiles(p.id!),
      created_at: iso(p["created_at"]),
    });
  }
  return out;
};

// --- P5-07: annotations --------------------------------------------------------------------------------

export async function staffPaper(ctx: Parameters<RpcHandler>[0], paperId: string | null) {
  const p = paperId ? await getRow("question_papers", paperId) : null;
  if (!p || !(await isInstitutionMember(ctx, String(p["institution_id"])))) {
    fail("LBR03", "Paper not found");
  }
  return p;
}

const paperPageAnnotations: RpcHandler = async (ctx) => {
  const p = await staffPaper(ctx, str(ctx.args["p_paper_id"]));
  const position = int(ctx.args["p_file_position"]);
  const page = int(ctx.args["p_page"]);
  const list = (await rows(col("paper_annotations").where("paper_id", "==", p.id))).filter(
    (x) =>
      x["file_position"] === position &&
      x["page"] === page &&
      (x["owner_user_id"] === ctx.uid || x["shared"] === true),
  );
  const names = await namesOf(
    list.map((x) => x["owner_user_id"]),
    "A colleague",
  );
  return list
    .map((x) => ({
      owner_user_id: x["owner_user_id"],
      owner_name: names.get(String(x["owner_user_id"])) ?? "A colleague",
      is_mine: x["owner_user_id"] === ctx.uid,
      items: x["items"] ?? [],
      shared: x["shared"] === true,
      version: x["version"],
    }))
    .sort(
      (a, b) => Number(b.is_mine) - Number(a.is_mine) || a.owner_name.localeCompare(b.owner_name),
    );
};

/** p_version: the version the caller last saw (0 for a new layer). Returns the new version. */
const savePaperAnnotations: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const p = await staffPaper(ctx, str(ctx.args["p_paper_id"]));
  const position = int(ctx.args["p_file_position"]);
  const page = int(ctx.args["p_page"]);
  const items = ctx.args["p_items"];
  const hasFile =
    position !== null && (await getRow("question_paper_files", docId(p.id!, position))) !== null;
  if (!validDrawing(items) || !hasFile || page === null || page < 1 || page > 500) {
    fail("LBRA1", "Invalid drawing");
  }
  const seen = int(ctx.args["p_version"]) ?? 0;
  const doc = ref("paper_annotations", docId(p.id!, position!, page, uid));
  return db().runTransaction(async (tx) => {
    const current = await getRow("paper_annotations", doc.id, tx);
    const version = current ? Number(current["version"]) : 0;
    if (version !== seen) fail("LBRA2", "Changed somewhere else");
    const shared = ctx.args["p_shared"] === true;
    if (!current) {
      tx.create(doc, {
        id: newId(),
        paper_id: p.id,
        institution_id: p["institution_id"],
        owner_user_id: uid,
        file_position: position,
        page,
        items,
        shared,
        version: 1,
        updated_at: now(),
      });
      return 1;
    }
    tx.update(doc, { items, shared, version: version + 1, updated_at: now() });
    return version + 1;
  });
};

// --- P5-11: licences, approval and the catalogue ----------------------------------------------------------

const LICENCES = [
  "own_work",
  "school_licensed",
  "dbe_published",
  "cc_by",
  "cc_by_sa",
  "cc_by_nc",
  "public_domain",
  "permission",
];

const itemTable = (kind: unknown) =>
  kind === "resource" ? "resources" : kind === "paper" ? "question_papers" : null;

const setItemLicence: RpcHandler = async (ctx) => {
  const a = ctx.args;
  const table = itemTable(a["p_kind"]);
  const id = str(a["p_id"]);
  const item = table && id ? await getRow(table, id) : null;
  const school = String(item?.["institution_id"] ?? "");
  if (
    !item ||
    !(
      (await isSchoolAdmin(ctx, school)) ||
      ((await isInstitutionMember(ctx, school)) && item["owner_user_id"] === ctx.uid)
    )
  ) {
    fail("LBR03", "Not found");
  }
  const licence = str(a["p_licence"]);
  const holder = trimmed(a["p_holder"]) || null;
  const note = trimmed(a["p_note"]) || null;
  if (!licence || !LICENCES.includes(licence)) fail("LBRL1", "Choose a licence", "licence");
  if (!holder || holder.length > 150) fail("LBRL1", "Name the copyright holder", "holder");
  if (licence === "permission" && !note) fail("LBRL1", "Say what permission was given", "note");
  if ((note ?? "").length > 500) fail("LBRL1", "Note too long", "note");
  // Changing where it comes from withdraws approval.
  await ref(table!, item.id!).update({
    licence,
    copyright_holder: holder,
    licence_note: note,
    approved_at: null,
    approved_by: null,
    updated_at: now(),
  });
  return null;
};

const setItemApproved: RpcHandler = async (ctx) => {
  const a = ctx.args;
  const table = itemTable(a["p_kind"]);
  const id = str(a["p_id"]);
  const item = table && id ? await getRow(table, id) : null;
  const current =
    item &&
    (table === "resources" ? (item["archived_at"] ?? null) === null : item["status"] === "active");
  const school = String(item?.["institution_id"] ?? "");
  if (!item || !current || !(await isSchoolAdmin(ctx, school))) fail("LBR03", "Not found");
  const approve = a["p_approved"] === true;
  if (approve && (!item["licence"] || !item["copyright_holder"])) {
    fail("LBRL1", "Licence details are needed first", "licence");
  }
  await db().runTransaction(async (tx) => {
    tx.update(ref(table!, item.id!), {
      approved_at: approve ? Timestamp.now() : null,
      approved_by: approve ? ctx.uid : null,
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: "school_admin",
        institution_id: school,
        action: approve ? "library.approve" : "library.withdraw",
        entity_type: table === "resources" ? "resource" : "question_paper",
        entity_id: item.id!,
      },
      tx,
    );
  });
  return null;
};

const libraryCatalogue: RpcHandler = async (ctx) => {
  const a = ctx.args;
  const school = trimmed(a["p_institution_id"]);
  const admin = await requireStaff(ctx, school);
  const q = trimmed(a["p_query"]).toLowerCase() || null;
  const waiting = (str(a["p_status"]) ?? "approved") === "waiting";
  const grade = str(a["p_grade"]);
  const subject = str(a["p_subject"]);
  const kind = str(a["p_kind"]);
  const year = int(a["p_year"]);
  const inScope = (x: Row) =>
    waiting
      ? (x["approved_at"] ?? null) === null && (admin || x["owner_user_id"] === ctx.uid)
      : (x["approved_at"] ?? null) !== null;
  const text = (...parts: unknown[]) =>
    parts
      .map((p) => (typeof p === "string" ? p : ""))
      .join(" ")
      .toLowerCase();

  const resources = (await rows(col("resources").where("institution_id", "==", school))).filter(
    (r) =>
      (r["archived_at"] ?? null) === null &&
      inScope(r) &&
      (!q || text(r["title"], r["description"], r["topic"]).includes(q)),
  );
  const papers = (await rows(col("question_papers").where("institution_id", "==", school))).filter(
    (p) =>
      p["status"] === "active" &&
      inScope(p) &&
      (!q || text(p["title"], p["source"], p["paper_label"]).includes(q)),
  );
  const subjects = await subjectNames([...resources, ...papers].map((x) => x["subject_code"]));
  const names = await namesOf(
    [...resources, ...papers].map((x) => x["owner_user_id"]),
    "A colleague",
  );
  const common = (x: Row) => ({
    id: x.id,
    title: x["title"],
    grade_code: x["grade_code"],
    grade_label: gradeLabel(String(x["grade_code"])),
    subject_code: x["subject_code"],
    subject_name: subjects.get(String(x["subject_code"])) ?? "",
    licence: x["licence"] ?? null,
    copyright_holder: x["copyright_holder"] ?? null,
    licence_note: x["licence_note"] ?? null,
    owner_name: names.get(String(x["owner_user_id"])) ?? "A colleague",
    is_mine: x["owner_user_id"] === ctx.uid,
    approved_at: iso(x["approved_at"]),
  });
  const items: Row[] = [
    ...resources.map((r) => ({
      item_kind: "resource",
      ...common(r),
      kind: r["kind"],
      topic: r["topic"] ?? null,
      exam_year: null,
      paper_label: null,
      file_count: r["file_id"] ? 1 : 0,
    })),
  ];
  for (const p of papers) {
    items.push({
      item_kind: "paper",
      ...common(p),
      kind: "past_paper",
      topic: null,
      exam_year: p["exam_year"] ?? null,
      paper_label: p["paper_label"] ?? null,
      file_count: (await rows(col("question_paper_files").where("paper_id", "==", p.id))).length,
    });
  }
  return items
    .filter(
      (x) =>
        (!grade || x["grade_code"] === grade) &&
        (!subject || x["subject_code"] === subject) &&
        (!kind || x["kind"] === kind) &&
        (year === null || x["exam_year"] === year),
    )
    .sort(
      (a, b) =>
        String(a["subject_name"]).localeCompare(String(b["subject_name"])) ||
        gradeOrder(String(a["grade_code"])) - gradeOrder(String(b["grade_code"])) ||
        // Newest year first, items without a year last.
        (b["exam_year"] === null ? -1 : 0) - (a["exam_year"] === null ? -1 : 0) ||
        Number(b["exam_year"] ?? 0) - Number(a["exam_year"] ?? 0) ||
        String(a["title"]).localeCompare(String(b["title"])),
    )
    .slice(0, 500);
};

export const PAPER_HANDLERS: Record<string, RpcHandler> = {
  // P5-05
  create_question_paper: createQuestionPaper,
  update_question_paper: updateQuestionPaper,
  school_question_papers: schoolQuestionPapers,
  // P5-07
  paper_page_annotations: paperPageAnnotations,
  save_paper_annotations: savePaperAnnotations,
  // P5-11
  set_item_licence: setItemLicence,
  set_item_approved: setItemApproved,
  library_catalogue: libraryCatalogue,
};
