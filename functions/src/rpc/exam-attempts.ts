/**
 * Sitting a test: db/pending/P8-04-exam-attempts.sql, P8-05-exam-autosave.sql,
 * P8-06-auto-marking.sql and the learner side of P8-09-exam-integrity.sql (stage F7).
 *
 * Collections:
 *   assessment_attempts/{sitting_learner}        one attempt per learner per sitting
 *   attempt_answers/{attempt_question}           latest answer and its client sequence
 *   attempt_question_marks/{attempt_question}    automatic and teacher marks
 *   attempt_events/{id}                          what happened during the attempt
 *
 * The database triggers become plain steps: handIn() writes the hand-in, its
 * event and the automatic marks; startAttempt writes the "started" event.
 * closeOverdueAttempts() runs on a schedule (exam-functions.ts).
 */
import { FieldValue, Timestamp, type Transaction } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import { col, db, docId, getRow, iso, millis, now, ref, rows, type Row } from "./core.js";
import { teachesClassSubject } from "./assignments.js";
import {
  learnerName,
  learnerSittings,
  md5,
  myLearnerId,
  sittingAccess,
  sittingContent,
  sittingEligible,
  sittingMinutes,
} from "./exams.js";
import { fail } from "./fail.js";
import { subjectRow } from "./learners.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

/** Grace period after the deadline for the last save in flight. */
export const GRACE_MS = 30_000;

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

export const attemptRow = (id: string, tx?: Transaction) => getRow("assessment_attempts", id, tx);
export const marksOf = (attemptId: string, tx?: Transaction) =>
  rows(col("attempt_question_marks").where("attempt_id", "==", attemptId), tx);
export const answersOf = (attemptId: string, tx?: Transaction) =>
  rows(col("attempt_answers").where("attempt_id", "==", attemptId), tx);
export const eventsOf = (attemptId: string) =>
  rows(col("attempt_events").where("attempt_id", "==", attemptId));

/** attempt_submitted_at(): handed in, or counts as handed in at the deadline once the grace has passed. */
export function submittedAtOf(t: Row, at = Date.now()): string | null {
  if (t["submitted_at"] != null) return iso(t["submitted_at"]);
  const deadline = millis(t["deadline_at"]) ?? Infinity;
  return at > deadline + GRACE_MS ? iso(t["deadline_at"]) : null;
}

/** A mark's final value: the teacher's, else the automatic one. */
export const finalMark = (m: Row): number | null =>
  m["manual_marks"] != null
    ? Number(m["manual_marks"])
    : m["auto_marks"] != null
      ? Number(m["auto_marks"])
      : null;

/** Still waiting for a teacher. */
export const awaitsTeacher = (m: Row) =>
  m["manual_marks"] == null && (m["needs_review"] === true || m["auto_marks"] == null);

/** sum(coalesce(manual_marks, auto_marks)), or null when nothing is marked. */
export function scoreOf(marks: Row[]): number | null {
  let total: number | null = null;
  for (const m of marks) {
    const v = finalMark(m);
    if (v !== null) total = (total ?? 0) + v;
  }
  return total === null ? null : Math.round(total * 10) / 10;
}

function addEvent(
  tx: Transaction | null,
  attemptId: string,
  kind: string,
  actorId: string | null,
  extra: { client_at?: Timestamp | null; detail?: Row | null } = {},
) {
  const doc = col("attempt_events").doc();
  const row = {
    id: doc.id,
    attempt_id: attemptId,
    kind,
    at: now(),
    client_at: extra.client_at ?? null,
    detail: extra.detail ?? null,
    actor_id: actorId,
  };
  if (tx) tx.create(doc, row);
  else return doc.create(row);
}

/** can_mark_sitting(): a school admin, or the class's teacher for that subject. */
export async function canMarkSitting(ctx: RpcContext, st: Row | null): Promise<boolean> {
  if (!st) return false;
  const a = await getRow("assessments", String(st["assessment_id"]));
  if (!a) return false;
  if (await isSchoolAdmin(ctx, String(a["institution_id"]))) return true;
  return teachesClassSubject(ctx, String(st["class_id"]), String(a["subject_code"]));
}

/** The caller's own attempt (my_attempt()), or LBR03. */
async function myAttempt(ctx: RpcContext, attemptId: string): Promise<Row> {
  const learner = await myLearnerId(ctx);
  const t = learner ? await attemptRow(attemptId) : null;
  if (!t || t["learner_id"] !== learner) fail("LBR03", "Attempt not found");
  return t!;
}

// --- P8-06 Automatic marking ---------------------------------------------------------------------

const normalise = (s: unknown) =>
  String(s ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

/** auto_mark_answer(): one question's automatic mark. */
export function autoMarkAnswer(
  type: unknown,
  body: Row,
  max: number,
  answer: Row | null,
): { marks: number | null; review: boolean } {
  if (type === "long_answer") {
    return { marks: null, review: String(answer?.["text"] ?? "").trim().length > 0 };
  }
  if (type === "multiple_choice" || type === "multiple_select") {
    const selected = Array.isArray(answer?.["selected"]) ? (answer!["selected"] as unknown[]) : [];
    if (selected.length === 0) return { marks: 0, review: false };
    const options = (Array.isArray(body["options"]) ? body["options"] : []) as Row[];
    const correct = options.filter((o) => o["correct"] === true).length;
    let right = 0;
    let wrong = 0;
    for (const x of new Set(selected)) {
      const o = typeof x === "number" ? options[x] : undefined;
      if (!o) continue;
      if (o["correct"] === true) right++;
      else wrong++;
    }
    if (type === "multiple_choice") {
      return { marks: right === 1 && wrong === 0 ? max : 0, review: false };
    }
    const raw = (Math.max(0, right - wrong) * max) / Math.max(correct, 1);
    return { marks: Math.floor(raw * 2) / 2, review: false };
  }
  if (type === "true_false") {
    const v = answer?.["value"];
    if (typeof v !== "boolean") return { marks: 0, review: false };
    return { marks: v === body["answer"] ? max : 0, review: false };
  }
  const t = String(answer?.["text"] ?? "").trim();
  if (t === "") return { marks: 0, review: false };
  if (type === "short_answer") {
    const accepted = (Array.isArray(body["accepted"]) ? body["accepted"] : []) as unknown[];
    return accepted.some((a) => normalise(a) === normalise(t))
      ? { marks: max, review: false }
      : { marks: 0, review: true };
  }
  // numeric
  const n = t.replace(/ /g, "").replace(/,/g, ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(n)) return { marks: 0, review: true };
  const tolerance = Number(body["tolerance"] ?? 0);
  return {
    marks: Math.abs(Number(n) - Number(body["value"])) <= tolerance ? max : 0,
    review: false,
  };
}

/** auto_mark_attempt(): mark (or re-mark) a handed-in attempt. Teacher marks stay. */
export async function autoMarkAttempt(attemptId: string): Promise<number> {
  return db().runTransaction(async (tx) => {
    const t = await attemptRow(attemptId, tx);
    if (!t || t["submitted_at"] == null) return 0;
    const st = await getRow("assessment_sittings", String(t["sitting_id"]), tx);
    if (!st) return 0;
    const content = await sittingContent(st, tx);
    const answers = new Map(
      (await answersOf(attemptId, tx)).map((a) => [String(a["question_id"]), a["answer"] as Row]),
    );
    const existing = new Map(
      (await marksOf(attemptId, tx)).map((m) => [String(m["question_id"]), m]),
    );
    const questions = (content["questions"] as Row[] | undefined) ?? [];
    for (const q of questions) {
      const qid = String(q["id"]);
      const max = Number(q["marks"] ?? 0);
      const m = autoMarkAnswer(q["type"], (q["body"] as Row) ?? {}, max, answers.get(qid) ?? null);
      const old = existing.get(qid);
      const doc = ref("attempt_question_marks", docId(attemptId, qid));
      if (old) {
        tx.update(doc, {
          max_marks: max,
          auto_marks: m.marks,
          needs_review: m.review && old["manual_marks"] == null,
        });
      } else {
        tx.create(doc, {
          attempt_id: attemptId,
          question_id: qid,
          max_marks: max,
          auto_marks: m.marks,
          needs_review: m.review,
          manual_marks: null,
          feedback: null,
          marked_by: null,
          marked_at: null,
        });
      }
    }
    return questions.length;
  });
}

/**
 * Hand in an attempt (once), then mark it automatically. `event` is the event
 * to record: null when the caller records its own (a teacher's hand-in).
 * Returns the hand-in time, or the existing one.
 */
export async function handIn(
  attemptId: string,
  at: (t: Row) => number,
  reason: (t: Row) => "learner" | "time_up",
  event: ((t: Row) => string) | null,
  actorId: string | null,
): Promise<string | null> {
  const result = await db().runTransaction(async (tx) => {
    const t = await attemptRow(attemptId, tx);
    if (!t) return { time: null, changed: false };
    if (t["submitted_at"] != null) return { time: iso(t["submitted_at"]), changed: false };
    const when = Timestamp.fromMillis(at(t));
    tx.update(ref("assessment_attempts", attemptId), {
      submitted_at: when,
      submit_reason: reason(t),
    });
    if (event) addEvent(tx, attemptId, event(t), actorId);
    return { time: iso(when), changed: true };
  });
  if (result.changed) await autoMarkAttempt(attemptId);
  return result.time;
}

const overdue = (t: Row, at = Date.now()) =>
  t["submitted_at"] == null && at > (millis(t["deadline_at"]) ?? Infinity) + GRACE_MS;

/** Record time-up hand-ins for overdue attempts (all, or one sitting's). Returns how many. */
export async function closeOverdueAttempts(sittingId?: string): Promise<number> {
  const q = sittingId
    ? col("assessment_attempts").where("sitting_id", "==", sittingId)
    : col("assessment_attempts").where("submitted_at", "==", null);
  let n = 0;
  for (const t of await rows(q)) {
    if (!overdue(t)) continue;
    await handIn(
      String(t.id),
      (x) => millis(x["deadline_at"]) ?? Date.now(),
      () => "time_up",
      () => "time_up",
      null,
    );
    n++;
  }
  return n;
}

// --- P8-04 / P8-05 The exam screen ---------------------------------------------------------------

/** answer_shape_ok() */
function answerShapeOk(type: unknown, optionCount: number, answer: unknown): boolean {
  if (!isObject(answer)) return false;
  if (type === "multiple_choice" || type === "multiple_select") {
    const sel = answer["selected"];
    if (!Array.isArray(sel) || sel.length > Math.max(optionCount, 0)) return false;
    if (type === "multiple_choice" && sel.length > 1) return false;
    return sel.every(
      (x) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < optionCount,
    );
  }
  if (type === "true_false")
    return typeof answer["value"] === "boolean" || answer["value"] === null;
  const t = answer["text"];
  return typeof t === "string" && t.length <= (type === "long_answer" ? 20000 : 500);
}

/** Start, or resume, the caller's attempt. Returns the attempt id. */
const startAttempt: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const learner = await myLearnerId(ctx);
  if (!learner) fail("LBR03", "Only learners sit tests");
  const sittingId = String(ctx.args["p_sitting_id"] ?? "");
  const id = docId(sittingId, learner!);
  if (await attemptRow(id)) return id;
  const st = await getRow("assessment_sittings", sittingId);
  const access = await sittingAccess(st, learner!);
  if (access !== "open") fail("LBRE1", "Can't start now", access);
  const minutes = await sittingMinutes(st!, learner!);
  const deadline = Math.min(Date.now() + minutes * 60_000, millis(st!["closes_at"]) ?? Infinity);
  await db().runTransaction(async (tx) => {
    if (await attemptRow(id, tx)) return;
    tx.create(ref("assessment_attempts", id), {
      id,
      sitting_id: sittingId,
      learner_id: learner,
      institution_id: st!["institution_id"],
      started_at: now(),
      deadline_at: Timestamp.fromMillis(deadline),
      submitted_at: null,
      submit_reason: null,
      last_saved_at: null,
      feedback: null,
    });
    addEvent(tx, id, "started", uid);
  });
  return id;
};

/** The paper as the learner sees it: no answers, in this attempt's order. */
const attemptPaper: RpcHandler = async (ctx) => {
  const t = await myAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  const st = await getRow("assessment_sittings", String(t["sitting_id"]));
  const c = st ? await sittingContent(st) : { questions: [] };
  const rules = (c["rules"] as Row | undefined) ?? {};
  const shuffleQ = rules["shuffle_questions"] === true;
  const shuffleO = rules["shuffle_options"] === true;
  const tid = String(t.id);
  const questions = ((c["questions"] as Row[] | undefined) ?? []).map((q, n) => {
    const qid = String(q["id"]);
    const isChoice = q["type"] === "multiple_choice" || q["type"] === "multiple_select";
    const opts = ((q["body"] as Row | undefined)?.["options"] as Row[] | undefined) ?? [];
    const options = isChoice
      ? opts
          .map((o, i) => ({
            key: shuffleO ? md5(`${tid}${qid}${i + 1}`) : String(i + 1).padStart(4, "0"),
            index: i,
            text: o["text"],
          }))
          .sort((x, y) => x.key.localeCompare(y.key))
          .map(({ index, text }) => ({ index, text }))
      : null;
    return {
      key: shuffleQ ? md5(`${tid}${qid}`) : String(n + 1).padStart(4, "0"),
      q: { id: qid, type: q["type"], prompt: q["prompt"], marks: Number(q["marks"]), options },
    };
  });
  questions.sort((x, y) => x.key.localeCompare(y.key));
  const answers: Record<string, unknown> = {};
  const seqs: Record<string, number> = {};
  for (const a of await answersOf(tid)) {
    answers[String(a["question_id"])] = a["answer"];
    seqs[String(a["question_id"])] = Number(a["client_seq"] ?? 0);
  }
  return {
    attempt: {
      id: tid,
      sitting_id: t["sitting_id"],
      started_at: iso(t["started_at"]),
      deadline_at: iso(t["deadline_at"]),
      submitted_at: submittedAtOf(t),
      last_saved_at: iso(t["last_saved_at"]),
      server_now: new Date().toISOString(),
      title: c["title"],
      instructions: c["instructions"],
      total_marks: Number(c["total_marks"] ?? 0),
      allow_back: rules["allow_back"] !== false,
    },
    questions: questions.map((x) => x.q),
    answers,
    seqs,
  };
};

/** Save answers ({question_id: answer}) sent with sequence number p_seq. */
const saveAnswers: RpcHandler = async (ctx) => {
  const first = await myAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  const answers = ctx.args["p_answers"];
  const seq = ctx.args["p_seq"] ?? 0;
  if (!isObject(answers) || typeof seq !== "number" || !Number.isInteger(seq) || seq < 0) {
    fail("LBRE3", "Bad answers");
  }
  const st = await getRow("assessment_sittings", String(first["sitting_id"]));
  const c = st ? await sittingContent(st) : { questions: [] };
  const byId = new Map(
    ((c["questions"] as Row[] | undefined) ?? []).map((q) => [String(q["id"]), q]),
  );
  const entries = Object.entries(answers as Record<string, unknown>);
  for (const [key, val] of entries) {
    const q = byId.get(key);
    const optionCount = (((q?.["body"] as Row | undefined)?.["options"] as unknown[]) ?? []).length;
    if (!q || !answerShapeOk(q["type"], optionCount, val)) fail("LBRE3", "Bad answer", key);
  }
  const tid = String(first.id);
  return db().runTransaction(async (tx) => {
    const t = await attemptRow(tid, tx);
    if (
      !t ||
      t["submitted_at"] != null ||
      Date.now() > (millis(t["deadline_at"]) ?? 0) + GRACE_MS
    ) {
      fail("LBRE2", "No more changes");
    }
    const docs = entries.map(([key]) => ref("attempt_answers", docId(tid, key)));
    const current = docs.length > 0 ? await tx.getAll(...docs) : [];
    const taken: string[] = [];
    entries.forEach(([key, val], i) => {
      const old = current[i];
      const oldSeq = old?.exists ? Number(old.get("client_seq") ?? 0) : null;
      if (oldSeq !== null && seq < oldSeq) return;
      tx.set(docs[i]!, {
        attempt_id: tid,
        question_id: key,
        answer: val,
        client_seq: seq,
        saved_at: now(),
      });
      taken.push(key);
    });
    tx.update(ref("assessment_attempts", tid), { last_saved_at: now() });
    return { saved_at: new Date().toISOString(), taken };
  });
};

/** Hand in. Returns the server's hand-in time (the existing one if already in). */
const submitAttempt: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const t = await myAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  const late = (x: Row) => Date.now() > (millis(x["deadline_at"]) ?? 0);
  return handIn(
    String(t.id),
    (x) =>
      Date.now() > (millis(x["deadline_at"]) ?? 0) + GRACE_MS
        ? (millis(x["deadline_at"]) ?? Date.now())
        : Date.now(),
    (x) => (late(x) ? "time_up" : "learner"),
    (x) => (late(x) ? "time_up" : "submitted"),
    uid,
  );
};

/** Learner view: my scheduled tests and exams, whether I can start, and my attempt. */
const mySittings: RpcHandler = async (ctx) => {
  const learner = await myLearnerId(ctx);
  if (!learner) return [];
  const out = [];
  for (const st of await learnerSittings(learner)) {
    const content = await sittingContent(st);
    const a = await getRow("assessments", String(st["assessment_id"]));
    const subject = a ? await subjectRow(String(a["subject_code"])) : null;
    const t = await attemptRow(docId(String(st.id), learner));
    out.push({
      id: st.id,
      title: content["title"],
      kind: content["kind"],
      subject_name: subject?.name ?? a?.["subject_code"] ?? "",
      instructions: content["instructions"],
      duration_minutes: await sittingMinutes(st, learner, content),
      total_marks: Number(content["total_marks"] ?? 0),
      question_count: ((content["questions"] as unknown[] | undefined) ?? []).length,
      opens_at: iso(st["opens_at"]),
      closes_at: iso(st["closes_at"]),
      late_entry_minutes: st["late_entry_minutes"] ?? null,
      access: await sittingAccess(st, learner),
      attempt_id: t?.id ?? null,
      deadline_at: t ? iso(t["deadline_at"]) : null,
      submitted_at: t ? submittedAtOf(t) : null,
    });
  }
  return out;
};

// --- P8-09 Integrity: what the learner's device reports -----------------------------------------

const DEVICE_EVENTS = ["left_page", "returned", "offline", "online"];

const logAttemptEvents: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const t = await myAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  const events = ctx.args["p_events"];
  if (!Array.isArray(events) || events.length > 50) fail("LBRI1", "Bad events", "events");
  const have = (await col("attempt_events").where("attempt_id", "==", t.id).count().get()).data()
    .count;
  const batch = db().batch();
  let n = 0;
  for (const e of events as unknown[]) {
    if (have + n >= 500) break;
    if (!isObject(e) || !DEVICE_EVENTS.includes(String(e["kind"] ?? ""))) continue;
    const clientMs = typeof e["client_at"] === "string" ? Date.parse(e["client_at"]) : NaN;
    const doc = col("attempt_events").doc();
    batch.create(doc, {
      id: doc.id,
      attempt_id: t.id,
      kind: e["kind"],
      at: FieldValue.serverTimestamp(),
      client_at: Number.isFinite(clientMs) ? Timestamp.fromMillis(clientMs) : null,
      detail: null,
      actor_id: uid,
    });
    n++;
  }
  if (n > 0) await batch.commit();
  return n;
};

/** Opening the paper again after starting counts as a resume. */
const noteAttemptResumed: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const t = await myAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  if (t["submitted_at"] != null) return null;
  // The first open right after starting isn't a resume.
  if (Date.now() - (millis(t["started_at"]) ?? Date.now()) < 20_000) return null;
  await addEvent(null, String(t.id), "resumed", uid);
  return null;
};

// --- P8-06 Staff: marking state of a sitting -----------------------------------------------------

/** A sitting the caller may mark, or LBR03. */
export async function markableSitting(ctx: RpcContext, sittingId: string): Promise<Row> {
  const st = await getRow("assessment_sittings", sittingId);
  if (!st || !(await canMarkSitting(ctx, st))) fail("LBR03", "Sitting not found");
  return st!;
}

/** mark_sitting(): close time-up attempts in this sitting and mark anything not yet marked. */
export async function markSitting(sittingId: string): Promise<number> {
  await closeOverdueAttempts(sittingId);
  let n = 0;
  for (const t of await rows(col("assessment_attempts").where("sitting_id", "==", sittingId))) {
    if (t["submitted_at"] == null) continue;
    const marked = await col("attempt_question_marks")
      .where("attempt_id", "==", t.id)
      .limit(1)
      .get();
    if (!marked.empty) continue;
    await autoMarkAttempt(String(t.id));
    n++;
  }
  return n;
}

const markSittingHandler: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const st = await markableSitting(ctx, String(ctx.args["p_sitting_id"] ?? ""));
  return markSitting(String(st.id));
};

/**
 * The learners a staff view lists for a sitting: everyone with an attempt,
 * plus everyone eligible, by surname. Each with their attempt (or null).
 */
export async function sittingLearners(st: Row): Promise<{ learner: Row; attempt: Row | null }[]> {
  const attempts = new Map(
    (await rows(col("assessment_attempts").where("sitting_id", "==", st.id))).map((t) => [
      String(t["learner_id"]),
      t,
    ]),
  );
  const ids = new Set(
    (await rows(col("class_memberships").where("class_id", "==", st["class_id"]))).map((m) =>
      String(m["learner_id"]),
    ),
  );
  const out: { learner: Row; attempt: Row | null }[] = [];
  for (const id of ids) {
    const attempt = attempts.get(id) ?? null;
    if (!attempt && !(await sittingEligible(st, id))) continue;
    const learner = await getRow("learners", id);
    if (learner) out.push({ learner, attempt });
  }
  return out.sort(
    (x, y) =>
      String(x.learner["last_name"]).localeCompare(String(y.learner["last_name"])) ||
      String(x.learner["first_name"]).localeCompare(String(y.learner["first_name"])),
  );
}

/** Each learner's state and totals in a sitting, for staff. */
const sittingResults: RpcHandler = async (ctx) => {
  const st = await markableSitting(ctx, String(ctx.args["p_sitting_id"] ?? ""));
  const total = Number((await sittingContent(st))["total_marks"] ?? 0);
  const out = [];
  for (const { learner, attempt: t } of await sittingLearners(st)) {
    const marks = t ? await marksOf(String(t.id)) : [];
    out.push({
      learner_id: learner.id,
      name: learnerName(learner),
      attempt_id: t?.id ?? null,
      started_at: t ? iso(t["started_at"]) : null,
      submitted_at: t ? iso(t["submitted_at"]) : null,
      submit_reason: t?.["submit_reason"] ?? null,
      total_marks: total,
      score: scoreOf(marks),
      to_review: marks.filter(awaitsTeacher).length,
    });
  }
  return out;
};

export const EXAM_ATTEMPT_HANDLERS: Record<string, RpcHandler> = {
  // P8-03 / P8-04 / P8-05
  my_sittings: mySittings,
  start_attempt: startAttempt,
  attempt_paper: attemptPaper,
  save_answers: saveAnswers,
  submit_attempt: submitAttempt,
  // P8-06
  mark_sitting: markSittingHandler,
  sitting_results: sittingResults,
  // P8-09 (learner side)
  log_attempt_events: logAttemptEvents,
  note_attempt_resumed: noteAttemptResumed,
};
