/**
 * OCR and question extraction for question papers (tracker P5-06).
 *
 * A teacher asks for a paper to be read. Mathpix reads the original
 * (mathpix.ts), buildCandidates() splits the text into numbered candidate
 * questions with marks (paper-structure.ts) and flags what is uncertain. The
 * teacher checks each candidate next to the original, corrects it, rejects it,
 * or adds a missed one, and may copy a checked candidate into the question
 * bank. Nothing here changes the original files: they stay the source of truth.
 *
 * Collections:
 *   paper_extractions/{id}
 *     paper_id, institution_id, status (queued | reading | ready | failed),
 *     provider "mathpix", provider_ref (Mathpix pdf_id), requested_by,
 *     requested_area (teacher | school), item_count, flagged_count,
 *     unread_pages[], error_code, created_at, updated_at, finished_at
 *   paper_extraction_items/{extraction_id_n}
 *     extraction_id, paper_id, institution_id, position, number, level, page,
 *     text, marks, total, confidence, flags[], original_number, original_text,
 *     original_marks, review (unchecked | checked | rejected), added,
 *     question_id, reviewed_by, updated_at
 *
 * Staff of the paper's school can see extractions and check them. Starting
 * one (which costs money) is for the paper's owner, school admins and teachers
 * of its grade and subject. Not tested (developed only).
 */
import type { RpcContext, RpcHandler } from "./types.js";

import { requireUser } from "./auth.js";
import {
  col,
  db,
  docId,
  getRow,
  int,
  iso,
  millis,
  now,
  newId,
  ref,
  rows,
  str,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import {
  deleteDocument,
  documentLines,
  documentStatus,
  MathpixError,
  readPicture,
  submitDocument,
  type MathpixKeys,
} from "./mathpix.js";
import { notifyQuietly } from "./notifications.js";
import { buildCandidates, type OcrLine } from "./paper-structure.js";
import { paperFiles, staffPaper } from "./papers.js";
import { canAddResource, staffRole } from "./resources.js";
import { signedReadUrl } from "./storage.js";
import { isSchoolAdmin } from "./tenancy.js";

/** At most this many runs per paper, so a paper can't run up the OCR bill. */
const MAX_RUNS_PER_PAPER = 5;
const MAX_ITEMS = 400;
/** Mathpix fetches pictures of at most 10 MB from a link. */
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
/** Long enough for Mathpix to fetch the original after the request. */
const LINK_SECONDS = 30 * 60;
/** A document still reading after this long is given up. */
const GIVE_UP_MS = 60 * 60 * 1000;
const REVIEWS = ["unchecked", "checked", "rejected"] as const;

const itemId = (extractionId: string, n: number | string) => docId(extractionId, n);

async function canStart(ctx: RpcContext, p: Row): Promise<boolean> {
  const school = String(p["institution_id"]);
  return (
    p["owner_user_id"] === ctx.uid ||
    (await isSchoolAdmin(ctx, school)) ||
    (await canAddResource(ctx, school, String(p["grade_code"]), String(p["subject_code"])))
  );
}

async function latestExtraction(paperId: string): Promise<Row | null> {
  const list = await rows(col("paper_extractions").where("paper_id", "==", paperId));
  list.sort((a, b) => (millis(b["created_at"]) ?? 0) - (millis(a["created_at"]) ?? 0));
  return list[0] ?? null;
}

const extractionOut = (e: Row) => ({
  id: e.id,
  status: e["status"],
  item_count: e["item_count"] ?? 0,
  flagged_count: e["flagged_count"] ?? 0,
  unread_pages: e["unread_pages"] ?? [],
  error_code: e["error_code"] ?? null,
  created_at: iso(e["created_at"]),
  finished_at: iso(e["finished_at"]),
});

const itemOut = (i: Row) => ({
  id: i.id,
  position: i["position"],
  number: i["number"] ?? null,
  level: i["level"] ?? 0,
  page: i["page"] ?? null,
  text: i["text"] ?? "",
  marks: i["marks"] ?? null,
  total: i["total"] ?? null,
  confidence: i["confidence"] ?? null,
  flags: i["flags"] ?? [],
  original_number: i["original_number"] ?? null,
  original_text: i["original_text"] ?? null,
  original_marks: i["original_marks"] ?? null,
  review: i["review"] ?? "unchecked",
  added: i["added"] === true,
  question_id: i["question_id"] ?? null,
});

// --- Handlers ------------------------------------------------------------------------------------

/** paper_extraction(p_paper_id): the latest run and its candidates. */
const paperExtraction: RpcHandler = async (ctx) => {
  const p = await staffPaper(ctx, str(ctx.args["p_paper_id"]));
  const e = await latestExtraction(p.id!);
  const items = e
    ? (await rows(col("paper_extraction_items").where("extraction_id", "==", e.id))).sort(
        (a, b) => Number(a["position"]) - Number(b["position"]),
      )
    : [];
  return {
    can_start: await canStart(ctx, p),
    extraction: e ? extractionOut(e) : null,
    items: items.map(itemOut),
  };
};

/** start_paper_extraction(p_paper_id, p_area): queue a reading of the original. */
const startPaperExtraction: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const p = await staffPaper(ctx, str(ctx.args["p_paper_id"]));
  if (!(await canStart(ctx, p))) fail("42501", "Only the paper's teachers can do this");
  const files = await paperFiles(p.id!);
  if (files.length === 0 || files.some((f) => f["blocked"] === true)) {
    fail("LBRX1", "The original files can't be read");
  }
  const area = ctx.args["p_area"] === "school" ? "school" : "teacher";
  const school = String(p["institution_id"]);
  const admin = await isSchoolAdmin(ctx, school);
  return db().runTransaction(async (tx) => {
    // Read inside the transaction, so two clicks at once start one run.
    const runs = (await tx.get(col("paper_extractions").where("paper_id", "==", p.id))).docs;
    const running = runs.find((r) => ["queued", "reading"].includes(String(r.get("status"))));
    if (running) return running.id;
    if (runs.length >= MAX_RUNS_PER_PAPER) fail("LBRX2", "This paper has been read too many times");
    const id = newId();
    tx.create(ref("paper_extractions", id), {
      paper_id: p.id,
      institution_id: school,
      status: "queued",
      provider: "mathpix",
      provider_ref: null,
      requested_by: uid,
      requested_area: area,
      item_count: 0,
      flagged_count: 0,
      unread_pages: [],
      error_code: null,
      created_at: now(),
      updated_at: now(),
      finished_at: null,
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: staffRole(admin),
        institution_id: school,
        action: "paper.extract",
        entity_type: "question_paper",
        entity_id: p.id!,
        after: { extraction_id: id, provider: "mathpix" },
      },
      tx,
    );
    return id;
  });
};

/** The item and its paper, after checking the caller is staff of that school. */
/** A paper whose reading the caller may correct: the same people who may start one. */
async function editablePaper(ctx: RpcContext, paperId: string) {
  const p = await staffPaper(ctx, paperId);
  if (!(await canStart(ctx, p))) fail("42501", "Only the paper's teachers can do this");
  return p;
}

async function staffItem(ctx: RpcContext, id: string | null) {
  const item = id ? await getRow("paper_extraction_items", id) : null;
  if (!item) fail("LBR03", "Not found");
  await editablePaper(ctx, String(item["paper_id"]));
  return item;
}

function checkItem(number: unknown, text: unknown, marks: unknown) {
  if (trimmed(number).length > 30) fail("LBRQ1", "Number too long", "number");
  const t = trimmed(text);
  if (t.length < 1 || t.length > 5000) fail("LBRQ1", "Invalid text", "text");
  if (marks !== null && marks !== undefined) {
    const m = int(marks);
    if (m === null || m < 0 || m > 200) fail("LBRQ1", "Invalid marks", "marks");
  }
}

/** save_extraction_item(p_item_id, p_number, p_text, p_marks, p_review) */
const saveExtractionItem: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const a = ctx.args;
  const item = await staffItem(ctx, str(a["p_item_id"]));
  const review = String(a["p_review"] ?? "checked");
  if (!(REVIEWS as readonly string[]).includes(review)) fail("LBRQ1", "Invalid review", "review");
  checkItem(a["p_number"], a["p_text"], a["p_marks"]);
  await ref("paper_extraction_items", item.id!).update({
    number: trimmed(a["p_number"]) || null,
    text: trimmed(a["p_text"]),
    marks: a["p_marks"] === null || a["p_marks"] === undefined ? null : int(a["p_marks"]),
    review,
    reviewed_by: uid,
    updated_at: now(),
  });
  return null;
};

/** add_extraction_item(p_extraction_id, p_after_position, p_number, p_text, p_marks, p_page) */
const addExtractionItem: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const a = ctx.args;
  const e = str(a["p_extraction_id"])
    ? await getRow("paper_extractions", str(a["p_extraction_id"])!)
    : null;
  if (!e) fail("LBR03", "Not found");
  await editablePaper(ctx, String(e["paper_id"]));
  if (e["status"] !== "ready") fail("LBRX3", "The paper hasn't been read yet");
  checkItem(a["p_number"], a["p_text"], a["p_marks"]);
  const items = await rows(col("paper_extraction_items").where("extraction_id", "==", e.id));
  if (items.length >= MAX_ITEMS + 100) fail("LBRX4", "Too many questions");
  const positions = items.map((i) => Number(i["position"])).sort((x, y) => x - y);
  const after = typeof a["p_after_position"] === "number" ? a["p_after_position"] : null;
  const next = after === null ? null : positions.find((x) => x > after);
  const position =
    after === null
      ? (positions[positions.length - 1] ?? 0) + 1
      : next === undefined || next === null
        ? after + 1
        : (after + next) / 2;
  const page = int(a["p_page"]);
  const id = itemId(e.id!, `added-${newId().slice(0, 8)}`);
  await ref("paper_extraction_items", id).create({
    extraction_id: e.id,
    paper_id: e["paper_id"],
    institution_id: e["institution_id"],
    position,
    number: trimmed(a["p_number"]) || null,
    level: 1,
    page: page !== null && page >= 1 ? page : null,
    text: trimmed(a["p_text"]),
    marks: a["p_marks"] === null || a["p_marks"] === undefined ? null : int(a["p_marks"]),
    total: null,
    confidence: null,
    flags: [],
    original_number: null,
    original_text: null,
    original_marks: null,
    review: "checked",
    added: true,
    question_id: null,
    reviewed_by: uid,
    updated_at: now(),
  });
  return id;
};

/** link_extraction_question(p_item_id, p_question_id): after copying it into the question bank. */
const linkExtractionQuestion: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const item = await staffItem(ctx, str(ctx.args["p_item_id"]));
  const qid = str(ctx.args["p_question_id"]);
  const q = qid ? await getRow("questions", qid) : null;
  if (!q || q["institution_id"] !== item["institution_id"]) fail("LBR03", "Question not found");
  await ref("paper_extraction_items", item.id!).update({
    question_id: q.id,
    review: "checked",
    reviewed_by: uid,
    updated_at: now(),
  });
  return null;
};

export const PAPER_EXTRACTION_HANDLERS: Record<string, RpcHandler> = {
  paper_extraction: paperExtraction,
  start_paper_extraction: startPaperExtraction,
  save_extraction_item: saveExtractionItem,
  add_extraction_item: addExtractionItem,
  link_extraction_question: linkExtractionQuestion,
};

// --- Jobs (extraction-functions.ts) ----------------------------------------------------------------

const errorCode = (e: unknown) =>
  e instanceof MathpixError
    ? e.code === "http_max_requests"
      ? "quota"
      : e.code === "network"
        ? "unreachable"
        : "provider"
    : "internal";

async function failRun(id: string, code: string): Promise<void> {
  await ref("paper_extractions", id).update({
    status: "failed",
    error_code: code,
    updated_at: now(),
    finished_at: now(),
  });
  const e = await getRow("paper_extractions", id);
  if (e) await tell(e, false);
}

async function tell(e: Row, ok: boolean): Promise<void> {
  const p = await getRow("question_papers", String(e["paper_id"]));
  const base = e["requested_area"] === "school" ? "/school/papers" : "/teach/papers";
  await notifyQuietly({
    userId: String(e["requested_by"]),
    category: "learning",
    title: ok ? "Questions ready to check" : "A paper couldn't be read",
    body: ok
      ? `${String(p?.["title"] ?? "Your paper")}: ${Number(e["item_count"] ?? 0)} candidate questions, ${Number(e["flagged_count"] ?? 0)} flagged.`
      : `${String(p?.["title"] ?? "Your paper")} couldn't be read. The original is unchanged; try again later.`,
    link: `${base}?paper=${encodeURIComponent(String(e["paper_id"]))}`,
    entityType: "question_paper",
    entityId: String(e["paper_id"]),
    institutionId: String(e["institution_id"]),
  });
}

/** Store the candidates and mark the run ready. */
async function finishRun(id: string, lines: OcrLine[], pageCount: number): Promise<void> {
  const e = await getRow("paper_extractions", id);
  if (!e || e["status"] === "ready" || e["status"] === "failed") return;
  const candidates = buildCandidates(lines).slice(0, MAX_ITEMS);
  const read = new Set(lines.map((l) => l.page));
  const unread: number[] = [];
  for (let page = 1; page <= pageCount; page++) if (!read.has(page)) unread.push(page);
  // At most 400 items: two batches stay under Firestore's 500 writes each.
  for (let i = 0; i < candidates.length; i += 250) {
    const batch = db().batch();
    for (const c of candidates.slice(i, i + 250)) {
      batch.set(ref("paper_extraction_items", itemId(id, c.position)), {
        extraction_id: id,
        paper_id: e["paper_id"],
        institution_id: e["institution_id"],
        position: c.position,
        number: c.number,
        level: c.level,
        page: c.page,
        text: c.text,
        marks: c.marks,
        total: c.total,
        confidence: c.confidence,
        flags: c.flags,
        original_number: c.number,
        original_text: c.text,
        original_marks: c.marks,
        review: "unchecked",
        added: false,
        question_id: null,
        reviewed_by: null,
        updated_at: now(),
      });
    }
    await batch.commit();
  }
  await ref("paper_extractions", id).update({
    status: "ready",
    item_count: candidates.length,
    flagged_count: candidates.filter((c) => c.flags.length > 0).length,
    unread_pages: unread,
    error_code: null,
    updated_at: now(),
    finished_at: now(),
  });
  await tell(
    {
      ...e,
      item_count: candidates.length,
      flagged_count: candidates.filter((c) => c.flags.length > 0).length,
    },
    true,
  );
}

/** Start a queued run: submit a document, or read page pictures straight away. */
export async function runExtraction(id: string, keys: MathpixKeys | null): Promise<void> {
  const e = await getRow("paper_extractions", id);
  if (!e || e["status"] !== "queued") return;
  if (!keys) return failRun(id, "not_configured");
  const files = await paperFiles(String(e["paper_id"]));
  if (files.length === 0 || files.some((f) => f["blocked"] === true)) return failRun(id, "files");
  try {
    const pictures = files.every((f) => String(f["type"]).startsWith("image/"));
    if (!pictures) {
      const url = await signedReadUrl(String(files[0]!["path"]), null, LINK_SECONDS);
      const pdfId = await submitDocument(keys, url);
      await ref("paper_extractions", id).update({
        status: "reading",
        provider_ref: pdfId,
        updated_at: now(),
      });
      return;
    }
    await ref("paper_extractions", id).update({ status: "reading", updated_at: now() });
    const lines: OcrLine[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      if (Number(f["size"] ?? 0) > MAX_PICTURE_BYTES) continue; // reported as unread
      const url = await signedReadUrl(String(f["path"]), null, LINK_SECONDS);
      lines.push(...(await readPicture(keys, url, i + 1)));
    }
    await finishRun(id, lines, files.length);
  } catch (err) {
    console.warn("paper extraction failed", id, err instanceof Error ? err.message : err);
    await failRun(id, errorCode(err));
  }
}

/** Check documents Mathpix is still reading; collect the finished ones. */
export async function pollExtractions(keys: MathpixKeys | null): Promise<number> {
  const reading = (await rows(col("paper_extractions").where("status", "==", "reading"))).filter(
    (e) => typeof e["provider_ref"] === "string",
  );
  let finished = 0;
  for (const e of reading) {
    const pdfId = String(e["provider_ref"]);
    try {
      if (!keys) {
        await failRun(e.id!, "not_configured");
        continue;
      }
      const s = await documentStatus(keys, pdfId);
      if (s.state === "completed") {
        const lines = await documentLines(keys, pdfId);
        const pages = Math.max(s.pages ?? 0, ...lines.map((l) => l.page), 0);
        await finishRun(e.id!, lines, pages);
        await deleteDocument(keys, pdfId);
        finished++;
      } else if (s.state === "error") {
        await failRun(e.id!, "unreadable");
        await deleteDocument(keys, pdfId);
      } else if (Date.now() - (millis(e["created_at"]) ?? Date.now()) > GIVE_UP_MS) {
        await failRun(e.id!, "timeout");
        await deleteDocument(keys, pdfId);
      }
    } catch (err) {
      console.warn("paper extraction poll failed", e.id, err instanceof Error ? err.message : err);
      // Network trouble: try again next time, until GIVE_UP_MS.
      if (Date.now() - (millis(e["created_at"]) ?? Date.now()) > GIVE_UP_MS) {
        await failRun(e.id!, errorCode(err));
      }
    }
  }
  return finished;
}
