/**
 * Marking, results and supervision: db/pending/P8-07-exam-marking.sql,
 * P8-08-exam-results.sql and the staff side of P8-09-exam-integrity.sql (stage F7).
 *
 * Collections (besides those in exams.ts and exam-attempts.ts):
 *   exam_mark_changes/{id}    every change to a mark: who, when, before, after, reason
 *
 * learnerExamResults() is exported for other modules (e.g. academic summaries).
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
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import {
  answersOf,
  attemptRow,
  awaitsTeacher,
  canMarkSitting,
  eventsOf,
  finalMark,
  handIn,
  markableSitting,
  marksOf,
  markSitting,
  scoreOf,
  sittingLearners,
} from "./exam-attempts.js";
import { learnerName, myLearnerId, sittingContent } from "./exams.js";
import { fail } from "./fail.js";
import { isLinkedParent, subjectRow } from "./learners.js";
import { namesOf, staffRole } from "./resources.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const role = async (ctx: RpcContext, institutionId: string) =>
  staffRole(await isSchoolAdmin(ctx, institutionId));

/** A handed-in attempt (and its sitting) the caller may mark, or LBR03. */
async function markableAttempt(ctx: RpcContext, attemptId: string) {
  const t = await attemptRow(attemptId);
  const st = t ? await getRow("assessment_sittings", String(t["sitting_id"])) : null;
  if (!t || t["submitted_at"] == null || !(await canMarkSitting(ctx, st))) {
    fail("LBR03", "Attempt not found");
  }
  return { t: t!, st: st! };
}

// --- P8-07 Manual marking and moderation ---------------------------------------------------------

/** Give (or clear, with null) the teacher's mark and feedback for one answer. */
const setExamMark: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const questionId = String(ctx.args["p_question_id"] ?? "");
  const marks = ctx.args["p_marks"] ?? null;
  const feedback = typeof ctx.args["p_feedback"] === "string" ? ctx.args["p_feedback"] : "";
  const reason = trimmed(ctx.args["p_reason"]) || null;
  const { t, st } = await markableAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  if (marks !== null && typeof marks !== "number") fail("LBRM1", "Invalid marks", "marks");
  if (feedback.length > 2000) fail("LBRM1", "Feedback too long", "feedback");
  const actor = await role(ctx, String(st["institution_id"]));
  const attemptId = String(t.id);

  return db().runTransaction(async (tx) => {
    const doc = ref("attempt_question_marks", docId(attemptId, questionId));
    const snap = await tx.get(doc);
    if (!snap.exists) fail("LBR03", "Question not found");
    const m = snap.data()!;
    if (
      marks !== null &&
      ((marks as number) < 0 ||
        (marks as number) > Number(m["max_marks"]) ||
        !Number.isInteger((marks as number) * 2))
    ) {
      fail("LBRM1", "Invalid marks", "marks");
    }
    const sitting = await getRow("assessment_sittings", String(st.id), tx);
    const released = sitting?.["results_released_at"] != null;
    const before = finalMark(m);
    const after =
      marks !== null ? (marks as number) : m["auto_marks"] == null ? null : Number(m["auto_marks"]);
    if (released && before !== after && (reason?.length ?? 0) < 3) fail("LBRM2", "Give a reason");

    tx.update(doc, {
      manual_marks: marks,
      feedback: feedback.trim() || null,
      needs_review: marks === null ? m["needs_review"] === true : false,
      marked_by: uid,
      marked_at: now(),
    });
    if (before !== after) {
      const id = newId();
      tx.create(ref("exam_mark_changes", id), {
        id,
        attempt_id: attemptId,
        question_id: questionId,
        before_marks: before,
        after_marks: after,
        reason,
        moderation: released,
        changed_by: uid,
        changed_at: now(),
      });
      writeAudit(
        {
          actor_user_id: uid,
          actor_role: actor,
          institution_id: String(st["institution_id"]),
          action: released ? "exam.moderate" : "exam.mark",
          entity_type: "assessment_attempt",
          entity_id: attemptId,
          before: { question: questionId, marks: before },
          after: { question: questionId, marks: after, reason },
        },
        tx,
      );
    }
    return true;
  });
};

const setAttemptFeedback: RpcHandler = async (ctx) => {
  requireUser(ctx);
  const feedback = typeof ctx.args["p_feedback"] === "string" ? ctx.args["p_feedback"] : "";
  const { t } = await markableAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  if (feedback.length > 4000) fail("LBRM1", "Feedback too long", "feedback");
  await ref("assessment_attempts", String(t.id)).update({ feedback: feedback.trim() || null });
  return true;
};

/** Answers in a sitting still waiting for a teacher. */
async function waitingInSitting(sittingId: string): Promise<number> {
  let n = 0;
  for (const t of await rows(col("assessment_attempts").where("sitting_id", "==", sittingId))) {
    n += (await marksOf(String(t.id))).filter(awaitsTeacher).length;
  }
  return n;
}

/** Release (true) or withdraw (false) a sitting's results. */
const setSittingRelease: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const release = ctx.args["p_release"] === true;
  const st = await markableSitting(ctx, String(ctx.args["p_sitting_id"] ?? ""));
  if ((st["results_released_at"] != null) === release) return false;
  if (release) {
    await markSitting(String(st.id));
    const waiting = await waitingInSitting(String(st.id));
    if (waiting > 0) fail("LBRM3", "Answers still need marking", String(waiting));
  }
  const actor = await role(ctx, String(st["institution_id"]));
  return db().runTransaction(async (tx) => {
    const cur = await getRow("assessment_sittings", String(st.id), tx);
    if (!cur || (cur["results_released_at"] != null) === release) return false;
    tx.update(ref("assessment_sittings", String(st.id)), {
      results_released_at: release ? now() : null,
      results_released_by: release ? uid : null,
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: actor,
        institution_id: String(st["institution_id"]),
        action: release ? "exam.release" : "exam.withdraw_release",
        entity_type: "assessment",
        entity_id: String(st["assessment_id"]),
        after: { sitting: st.id },
      },
      tx,
    );
    return true;
  });
};

/** One learner's handed-in paper for marking, with the change history. */
const attemptMarking: RpcHandler = async (ctx) => {
  const { t, st } = await markableAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  const attemptId = String(t.id);
  const content = await sittingContent(st);
  const answers = new Map((await answersOf(attemptId)).map((a) => [String(a["question_id"]), a]));
  const marks = new Map((await marksOf(attemptId)).map((m) => [String(m["question_id"]), m]));
  const changes = (await rows(col("exam_mark_changes").where("attempt_id", "==", attemptId))).sort(
    (x, y) => (millis(y["changed_at"]) ?? 0) - (millis(x["changed_at"]) ?? 0),
  );
  const names = await namesOf(
    changes.map((c) => c["changed_by"]),
    "Staff",
  );
  return {
    attempt_id: attemptId,
    learner_name: learnerName(await getRow("learners", String(t["learner_id"]))),
    submitted_at: iso(t["submitted_at"]),
    submit_reason: t["submit_reason"] ?? null,
    feedback: t["feedback"] ?? null,
    released: st["results_released_at"] != null,
    questions: ((content["questions"] as Row[] | undefined) ?? []).map((q, i) => {
      const m = marks.get(String(q["id"]));
      return {
        id: q["id"],
        number: i + 1,
        type: q["type"],
        prompt: q["prompt"],
        marks: Number(q["marks"]),
        body: q["body"],
        answer: answers.get(String(q["id"]))?.["answer"] ?? null,
        auto_marks: m?.["auto_marks"] ?? null,
        manual_marks: m?.["manual_marks"] ?? null,
        needs_review: m ? m["needs_review"] === true : null,
        feedback: m?.["feedback"] ?? null,
      };
    }),
    changes: changes.map((c) => ({
      question_id: c["question_id"],
      before: c["before_marks"] ?? null,
      after: c["after_marks"] ?? null,
      reason: c["reason"] ?? null,
      moderation: c["moderation"] === true,
      at: iso(c["changed_at"]),
      by: names.get(String(c["changed_by"])) ?? "Staff",
    })),
  };
};

const sittingReleaseState: RpcHandler = async (ctx) => {
  const st = await getRow("assessment_sittings", String(ctx.args["p_sitting_id"] ?? ""));
  if (!st || !(await canMarkSitting(ctx, st))) return null;
  return { released_at: iso(st["results_released_at"]), can_mark: true };
};

// --- P8-08 Results and reports -------------------------------------------------------------------

/** achievement_level(): CAPS 7-point scale. */
export function achievementLevel(percent: number | null): number | null {
  if (percent === null) return null;
  if (percent >= 80) return 7;
  if (percent >= 70) return 6;
  if (percent >= 60) return 5;
  if (percent >= 50) return 4;
  if (percent >= 40) return 3;
  if (percent >= 30) return 2;
  return 1;
}

/** attempt_result_visible(): released, or "release on hand-in" with nothing waiting for a teacher. */
export function resultVisible(t: Row, st: Row, content: Row, marks: Row[]): boolean {
  if (t["submitted_at"] == null) return false;
  if (st["results_released_at"] != null) return true;
  const release =
    ((content["rules"] as Row | undefined)?.["release"] as string | undefined) ?? "manual";
  return release === "on_submit" && marks.length > 0 && !marks.some(awaitsTeacher);
}

/**
 * Has everyone finished this sitting? Entry has closed (closing time plus late
 * entry) and no attempt is still being written. Until then a result released
 * on hand-in must not carry the answer key: an early finisher could pass it to
 * classmates still writing (security review P10-09, finding 8).
 */
async function sittingFinished(st: Row): Promise<boolean> {
  if (st["results_released_at"] != null) return true;
  const t = Date.now();
  const closes = millis(st["closes_at"]);
  const late = Number(st["late_entry_minutes"] ?? 0) * 60_000;
  if (closes === null || t <= closes + late) return false;
  const open = await rows(
    col("assessment_attempts")
      .where("sitting_id", "==", st.id)
      .where("submitted_at", "==", null),
  );
  return !open.some((a) => (millis(a["deadline_at"]) ?? Infinity) > t);
}

/** The question without its answer key: option texts stay, so the learner's own choice can be shown. */
function withoutAnswerKey(body: unknown): Row {
  const options = (body as Row | null)?.["options"];
  if (!Array.isArray(options)) return {};
  return { options: (options as Row[]).map((o) => ({ text: o["text"] })) };
}

/**
 * A learner's test and exam history (learner_exam_results() without the
 * access check). Only visible results carry marks and answers; the answer key
 * only once everyone has finished the sitting.
 */
export async function learnerExamResults(learnerId: string) {
  const results = [];
  for (const t of await rows(col("assessment_attempts").where("learner_id", "==", learnerId))) {
    if (t["submitted_at"] == null) continue;
    const st = await getRow("assessment_sittings", String(t["sitting_id"]));
    if (!st) continue;
    const a = await getRow("assessments", String(st["assessment_id"]));
    const subject = a ? await subjectRow(String(a["subject_code"])) : null;
    const content = await sittingContent(st);
    const marks = await marksOf(String(t.id));
    const visible = resultVisible(t, st, content, marks);
    const total = Number(content["total_marks"] ?? 0);
    const score = scoreOf(marks);
    const pct = score !== null && total > 0 ? (score * 100) / total : null;
    let questions = null;
    if (visible) {
      const keyShown = await sittingFinished(st);
      const answers = new Map(
        (await answersOf(String(t.id))).map((x) => [String(x["question_id"]), x["answer"]]),
      );
      const byQ = new Map(marks.map((m) => [String(m["question_id"]), m]));
      questions = ((content["questions"] as Row[] | undefined) ?? []).map((q, i) => {
        const m = byQ.get(String(q["id"]));
        return {
          number: i + 1,
          type: q["type"],
          prompt: q["prompt"],
          marks: Number(q["marks"]),
          body: keyShown ? q["body"] : withoutAnswerKey(q["body"]),
          key_hidden: !keyShown,
          answer: answers.get(String(q["id"])) ?? null,
          awarded: m ? finalMark(m) : null,
          feedback: m?.["feedback"] ?? null,
        };
      });
    }
    results.push({
      attempt_id: t.id,
      sitting_id: st.id,
      subject_code: a?.["subject_code"] ?? null,
      title: content["title"],
      kind: content["kind"],
      subject_name: subject?.name ?? a?.["subject_code"] ?? "",
      submitted_at: iso(t["submitted_at"]),
      total_marks: total,
      visible,
      released_at: visible ? iso(st["results_released_at"] ?? t["submitted_at"]) : null,
      score: visible ? score : null,
      percent: visible && pct !== null ? Math.round(pct) : null,
      level: visible ? achievementLevel(pct) : null,
      feedback: visible ? (t["feedback"] ?? null) : null,
      questions,
    });
  }
  return results.sort((x, y) => String(y.submitted_at).localeCompare(String(x.submitted_at)));
}

/** The learner themself or a linked parent. */
const learnerExamResultsHandler: RpcHandler = async (ctx) => {
  const mine = await myLearnerId(ctx);
  const learnerId = typeof ctx.args["p_learner_id"] === "string" ? ctx.args["p_learner_id"] : mine;
  if (!learnerId || !(learnerId === mine || (await isLinkedParent(ctx, learnerId)))) {
    fail("LBR03", "Not found");
  }
  return {
    learner_name: learnerName(await getRow("learners", learnerId!)),
    results: (await learnerExamResults(learnerId!)).map(
      ({ sitting_id: _s, subject_code: _c, ...r }) => r,
    ),
  };
};

// --- P8-09 Supervision ---------------------------------------------------------------------------

/** An attempt the caller supervises, still being sat; or LBR03 / LBRI2. */
async function supervisedAttempt(ctx: RpcContext, attemptId: string) {
  const t = await attemptRow(attemptId);
  const st = t ? await getRow("assessment_sittings", String(t["sitting_id"])) : null;
  if (!t || !(await canMarkSitting(ctx, st))) fail("LBR03", "Attempt not found");
  if (t!["submitted_at"] != null) fail("LBRI2", "Already handed in");
  return { t: t!, st: st! };
}

/** Extra minutes for one learner, after they started (e.g. a fire drill). */
const extendAttempt: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const minutes = ctx.args["p_minutes"];
  const reason = trimmed(ctx.args["p_reason"]);
  const { t, st } = await supervisedAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
    fail("LBRI1", "Invalid minutes", "minutes");
  }
  if (reason.length < 3) fail("LBRI1", "Give a reason", "reason");
  const actor = await role(ctx, String(st["institution_id"]));
  return db().runTransaction(async (tx) => {
    const cur = await attemptRow(String(t.id), tx);
    if (!cur) fail("LBR03", "Attempt not found");
    if (cur!["submitted_at"] != null) fail("LBRI2", "Already handed in");
    // From the later of now and the old deadline, so time already lost counts.
    const next =
      Math.max(millis(cur!["deadline_at"]) ?? 0, Date.now()) + (minutes as number) * 60_000;
    const deadline = new Date(next).toISOString();
    tx.update(ref("assessment_attempts", String(t.id)), {
      deadline_at: Timestamp.fromMillis(next),
    });
    const ev = col("attempt_events").doc();
    tx.create(ev, {
      id: ev.id,
      attempt_id: t.id,
      kind: "extended",
      at: now(),
      client_at: null,
      detail: { minutes, reason, deadline },
      actor_id: uid,
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: actor,
        institution_id: String(st["institution_id"]),
        action: "exam.extend",
        entity_type: "assessment_attempt",
        entity_id: String(t.id),
        after: { minutes, reason },
      },
      tx,
    );
    return deadline;
  });
};

/** Hand in for a learner (their saved answers are kept and marked). */
const closeAttemptByTeacher: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const reason = trimmed(ctx.args["p_reason"]);
  const { t, st } = await supervisedAttempt(ctx, String(ctx.args["p_attempt_id"] ?? ""));
  if (reason.length < 3) fail("LBRI1", "Give a reason", "reason");
  const time = await handIn(
    String(t.id),
    () => Date.now(),
    () => "learner",
    null,
    uid,
  );
  const ev = col("attempt_events").doc();
  await ev.create({
    id: ev.id,
    attempt_id: t.id,
    kind: "closed_by_teacher",
    at: now(),
    client_at: null,
    detail: { reason },
    actor_id: uid,
  });
  await writeAudit({
    actor_user_id: uid,
    actor_role: await role(ctx, String(st["institution_id"])),
    institution_id: String(st["institution_id"]),
    action: "exam.close_for_learner",
    entity_type: "assessment_attempt",
    entity_id: String(t.id),
    after: { reason },
  });
  return time;
};

/** Live supervision view of a sitting. */
const sittingMonitor: RpcHandler = async (ctx) => {
  const st = await markableSitting(ctx, String(ctx.args["p_sitting_id"] ?? ""));
  const content = await sittingContent(st);
  const learners = [];
  for (const { learner, attempt: t } of await sittingLearners(st)) {
    const events = t
      ? (await eventsOf(String(t.id))).sort(
          (x, y) => (millis(x["at"]) ?? 0) - (millis(y["at"]) ?? 0),
        )
      : [];
    const answered = t
      ? (await col("attempt_answers").where("attempt_id", "==", t.id).count().get()).data().count
      : 0;
    learners.push({
      learner_id: learner.id,
      name: learnerName(learner),
      attempt_id: t?.id ?? null,
      started_at: t ? iso(t["started_at"]) : null,
      deadline_at: t ? iso(t["deadline_at"]) : null,
      submitted_at: t ? iso(t["submitted_at"]) : null,
      last_saved_at: t ? iso(t["last_saved_at"]) : null,
      answered,
      left_page: events.filter((e) => e["kind"] === "left_page").length,
      offline: events.filter((e) => e["kind"] === "offline").length,
      events: events.map((e) => ({
        kind: e["kind"],
        at: iso(e["at"]),
        client_at: iso(e["client_at"]),
        detail: e["detail"] ?? null,
      })),
    });
  }
  return {
    server_now: new Date().toISOString(),
    question_count: ((content["questions"] as unknown[] | undefined) ?? []).length,
    learners,
  };
};

export const EXAM_MARKING_HANDLERS: Record<string, RpcHandler> = {
  // P8-07
  set_exam_mark: setExamMark,
  set_attempt_feedback: setAttemptFeedback,
  set_sitting_release: setSittingRelease,
  attempt_marking: attemptMarking,
  sitting_release_state: sittingReleaseState,
  // P8-08
  learner_exam_results: learnerExamResultsHandler,
  // P8-09 (supervision)
  extend_attempt: extendAttempt,
  close_attempt_by_teacher: closeAttemptByTeacher,
  sitting_monitor: sittingMonitor,
};
