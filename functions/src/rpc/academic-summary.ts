/**
 * Parent academic summary and alerts (tracker P9-09). New on Firebase; there
 * was no SQL version.
 *
 * A linked parent gets, for each child:
 *   - a weekly summary (Sunday evening): online-lesson attendance, homework
 *     due that week, and marks released that week (homework, and tests once
 *     F7 is ported), with the average;
 *   - alerts (daily): homework that has just become overdue, and a released
 *     mark under 40% (CAPS level 1 or 2, "Elementary" or "Not achieved").
 * Everything is read from the real records; nothing is stored about the child
 * except which summaries and alerts were already sent, so a retried job never
 * sends twice:
 *   academic_summaries/{parent_learner_weekKey}
 *   academic_alerts/{parent_learner_kind_itemId}
 *
 * Preferences and consent:
 *   - Sent through notifyUser() in the "summaries" category, so the parent's
 *     choices per channel (in the app, email, SMS, WhatsApp) apply, and they
 *     can switch summaries off.
 *   - Not sent for a learner whose latest data-processing consent is refused,
 *     nor to a parent whose guardian record isn't active and claimed, or whose
 *     school isn't active.
 *
 * Parents (and the learner) can also open this week's summary in the app:
 * child_academic_summary(p_learner_id, p_days).
 * Developed only, not tested.
 */
import {
  col,
  docId,
  getRow,
  isAccountActive,
  iso,
  millis,
  ref,
  rows,
  trimmed,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { assignmentsReaching, homeworkState } from "./assignments.js";
import { isLinkedParent, learnerRow, subjectRow } from "./learners.js";
import { presenceStatus } from "./live-room.js";
import { notifyUser } from "./notifications.js";
import type { RpcHandler } from "./types.js";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** Below this a released mark is an alert (CAPS levels 1 and 2). */
export const LOW_MARK_PERCENT = 40;

type Attendance = "present" | "late" | "partial" | "absent";

export interface ChildSummary {
  learner_id: string;
  name: string;
  from: string;
  to: string;
  /** Null when the child has no login, so online attendance can't be known. */
  attendance: {
    lessons: number;
    present: number;
    late: number;
    partial: number;
    absent: number;
    items: { lesson_id: string; title: string; starts_at: string | null; status: Attendance }[];
  } | null;
  homework: {
    due: number;
    handed_in: number;
    late: number;
    overdue: number;
    items: {
      assignment_id: string;
      title: string;
      subject_name: string;
      due_at: string | null;
      state: string;
    }[];
  };
  results: {
    kind: "homework" | "test";
    id: string;
    title: string;
    subject_name: string;
    score: number;
    max_marks: number;
    percent: number;
    released_at: string | null;
  }[];
  average_percent: number | null;
}

const childName = (l: Row) => String(l["preferred_name"] || l["first_name"] || "Your child");

/** The learner's live-lesson attendance for lessons that ended in [from, to). */
async function attendanceIn(learner: Row, from: number, to: number) {
  const uid = typeof learner["user_id"] === "string" ? learner["user_id"] : null;
  if (!uid) return null;
  const classIds = (
    await rows(
      col("class_memberships").where("learner_id", "==", learner.id).where("ended_on", "==", null),
    )
  ).map((m) => String(m["class_id"]));
  const items: NonNullable<ChildSummary["attendance"]>["items"] = [];
  for (const classId of classIds) {
    for (const l of await rows(col("live_lessons").where("class_id", "==", classId))) {
      const start = millis(l["starts_at"]) ?? 0;
      const end = millis(l["ends_at"]) ?? 0;
      if (l["status"] === "cancelled" || l["cancelled_at"] != null) continue;
      if (end < from || end >= to || end > Date.now()) continue;
      const mine = await rows(
        col("live_presence").where("lesson_id", "==", l.id).where("user_id", "==", uid),
      );
      items.push({
        lesson_id: String(l.id),
        title: String(l["title"] ?? "Live lesson"),
        starts_at: iso(l["starts_at"]),
        status: presenceStatus(start, end, mine).status,
      });
    }
  }
  items.sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  const count = (s: Attendance) => items.filter((i) => i.status === s).length;
  return {
    lessons: items.length,
    present: count("present"),
    late: count("late"),
    partial: count("partial"),
    absent: count("absent"),
    items,
  };
}

/** Homework that reached the learner and was due in [from, to). */
async function homeworkIn(learnerId: string, from: number, to: number) {
  const subs = await rows(col("submissions").where("learner_id", "==", learnerId));
  const items: ChildSummary["homework"]["items"] = [];
  for (const a of await assignmentsReaching(learnerId)) {
    const due = millis(a["due_at"]) ?? 0;
    if (due < from || due >= to) continue;
    const s = subs.find((x) => x["assignment_id"] === a.id) ?? null;
    const sub = await subjectRow(String(a["subject_code"]));
    items.push({
      assignment_id: String(a.id),
      title: String(a["title"]),
      subject_name: sub?.name ?? String(a["subject_code"]),
      due_at: iso(a["due_at"]),
      state: homeworkState(a, s),
    });
  }
  items.sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
  const n = (states: string[]) => items.filter((i) => states.includes(i.state)).length;
  return {
    due: items.length,
    handed_in: n(["submitted", "late", "marked", "returned"]),
    late: n(["late"]),
    overdue: n(["overdue"]),
    items,
  };
}

/** Released homework marks and (after F7) test results, released in [from, to). */
async function resultsIn(learnerId: string, from: number, to: number) {
  const out: ChildSummary["results"] = [];
  const inWindow = (v: unknown) => {
    const t = millis(v);
    return t !== null && t >= from && t < to;
  };

  // Homework: the released mark of the version that was marked.
  for (const s of await rows(col("submissions").where("learner_id", "==", learnerId))) {
    const a = await getRow("assignments", String(s["assignment_id"]));
    if (!a || a["status"] !== "published") continue;
    const max = Number(a["max_marks"] ?? 0);
    if (!(max > 0)) continue;
    for (const m of await rows(col("submission_marks").where("submission_id", "==", s.id))) {
      if (!inWindow(m["released_at"]) || typeof m["score"] !== "number") continue;
      const sub = await subjectRow(String(a["subject_code"]));
      out.push({
        kind: "homework",
        id: docId(String(s.id), Number(m["version"] ?? 0)),
        title: String(a["title"]),
        subject_name: sub?.name ?? String(a["subject_code"]),
        score: m["score"],
        max_marks: max,
        percent: Math.round((m["score"] / max) * 100),
        released_at: iso(m["released_at"]),
      });
    }
  }

  // Tests (F7, session 5e's names): submitted attempts on sittings whose results are released.
  // Per question coalesce(manual_marks, auto_marks), as in P8-08. Empty until F7 is ported.
  for (const att of await rows(col("assessment_attempts").where("learner_id", "==", learnerId))) {
    if (att["submitted_at"] == null) continue;
    const sitting = await getRow("assessment_sittings", String(att["sitting_id"]));
    if (!sitting || sitting["cancelled_at"] != null) continue;
    if (!inWindow(sitting["results_released_at"])) continue;
    const marks = await rows(col("attempt_question_marks").where("attempt_id", "==", att.id));
    const max = marks.reduce((t, m) => t + Number(m["max_marks"] ?? 0), 0);
    if (!(max > 0)) continue;
    const score = marks.reduce((t, m) => t + Number(m["manual_marks"] ?? m["auto_marks"] ?? 0), 0);
    const assessment = await getRow("assessments", String(sitting["assessment_id"]));
    const sub = assessment ? await subjectRow(String(assessment["subject_code"] ?? "")) : null;
    out.push({
      kind: "test",
      id: String(att.id),
      title: String(assessment?.["title"] ?? "Test"),
      subject_name: sub?.name ?? String(assessment?.["subject_code"] ?? ""),
      score,
      max_marks: max,
      percent: Math.round((score / max) * 100),
      released_at: iso(sitting["results_released_at"]),
    });
  }
  return out.sort((a, b) => String(a.released_at).localeCompare(String(b.released_at)));
}

export async function childSummary(learner: Row, from: number, to: number): Promise<ChildSummary> {
  const learnerId = String(learner.id);
  const [attendance, homework, results] = await Promise.all([
    attendanceIn(learner, from, to),
    homeworkIn(learnerId, from, to),
    resultsIn(learnerId, from, to),
  ]);
  const average = results.length
    ? Math.round(results.reduce((t, r) => t + r.percent, 0) / results.length)
    : null;
  return {
    learner_id: learnerId,
    name: childName(learner),
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    attendance,
    homework,
    results,
    average_percent: average,
  };
}

/** child_academic_summary(p_learner_id, p_days = 7): a linked parent or the learner. */
const childAcademicSummary: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const l = learnerId ? await learnerRow(learnerId) : null;
  if (
    !l ||
    !ctx.uid ||
    !(await isAccountActive(ctx.uid)) ||
    !(l["user_id"] === ctx.uid || (await isLinkedParent(ctx, learnerId)))
  ) {
    return fail("LBR03", "Learner not found");
  }
  const days = ctx.args["p_days"] === undefined ? 7 : Number(ctx.args["p_days"]);
  if (!Number.isInteger(days) || days < 1 || days > 31) {
    return fail("LBRA1", "Choose between 1 and 31 days", "p_days");
  }
  const to = Date.now();
  return childSummary(l, to - days * DAY, to);
};

// --- Who gets summaries --------------------------------------------------------------------------

/** A learner whose latest data-processing consent was refused gets no summaries or alerts. */
async function consentRefused(learnerId: string): Promise<boolean> {
  const list = (
    await rows(
      col("consents").where("learner_id", "==", learnerId).where("type", "==", "data_processing"),
    )
  ).sort((a, b) => (millis(b["recorded_at"]) ?? 0) - (millis(a["recorded_at"]) ?? 0));
  return list[0]?.["granted"] === false;
}

/** Each (parent account, learner) pair: claimed active guardian record, active school. */
async function parentChildPairs(): Promise<{ parent: string; learner: Row }[]> {
  const pairs = new Map<string, { parent: string; learner: Row }>();
  const schools = new Map<string, boolean>();
  for (const g of await rows(col("guardians").where("status", "==", "active"))) {
    const parent = typeof g["user_id"] === "string" ? g["user_id"] : null;
    if (!parent) continue;
    const school = String(g["institution_id"]);
    if (!schools.has(school)) {
      schools.set(school, (await getRow("institutions", school))?.["status"] === "active");
    }
    if (!schools.get(school)) continue;
    if (!(await isAccountActive(parent))) continue;
    for (const link of await rows(col("learner_guardians").where("guardian_id", "==", g.id))) {
      const learnerId = String(link["learner_id"]);
      const key = docId(parent, learnerId);
      if (pairs.has(key)) continue;
      const learner = await learnerRow(learnerId);
      if (!learner || (await consentRefused(learnerId))) continue;
      pairs.set(key, { parent, learner });
    }
  }
  return [...pairs.values()];
}

/** Claims a send; false if it was already sent (a retried run). */
async function claim(collection: string, id: string, data: Row): Promise<boolean> {
  try {
    await ref(collection, id).create({ ...data, sent_at: new Date() });
    return true;
  } catch {
    return false;
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summaryText(s: ChildSummary): { title: string; body: string } | null {
  const lines: string[] = [];
  if (s.attendance && s.attendance.lessons > 0) {
    const a = s.attendance;
    const parts = [`${a.present} on time`];
    if (a.late) parts.push(`${a.late} late`);
    if (a.partial) parts.push(`${a.partial} for less than half`);
    if (a.absent) parts.push(`${a.absent} missed`);
    lines.push(`Live lessons: ${plural(a.lessons, "lesson")} (${parts.join(", ")}).`);
  }
  if (s.homework.due > 0) {
    const h = s.homework;
    const parts = [`${h.handed_in} handed in`];
    if (h.late) parts.push(`${h.late} of them late`);
    if (h.overdue) parts.push(`${h.overdue} not handed in`);
    lines.push(`Homework: ${plural(h.due, "piece")} due (${parts.join(", ")}).`);
  }
  if (s.results.length > 0) {
    const shown = s.results
      .slice(0, 5)
      .map((r) => `${r.subject_name} ${r.title}: ${r.percent}%`)
      .join("; ");
    const more = s.results.length > 5 ? ` and ${s.results.length - 5} more` : "";
    lines.push(`Marks released: ${shown}${more}. Average ${s.average_percent}%.`);
  }
  if (lines.length === 0) return null; // A quiet week sends nothing.
  return { title: `${s.name}'s week at school`, body: lines.join("\n") };
}

/** The ISO week that a time falls in, e.g. "2026-W49" (South African time). */
export function weekKey(ms: number): string {
  const d = new Date(ms + 2 * 3_600_000);
  const day = (d.getUTCDay() + 6) % 7; // Monday 0
  const thursday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3),
  );
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.floor((thursday.getTime() - yearStart) / WEEK) + 1;
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The weekly job: one summary per parent per child, for the last seven days. */
export async function sendWeeklySummaries(
  at = Date.now(),
): Promise<{ sent: number; quiet: number }> {
  let sent = 0;
  let quiet = 0;
  const week = weekKey(at);
  for (const { parent, learner } of await parentChildPairs()) {
    try {
      const summary = await childSummary(learner, at - WEEK, at);
      const text = summaryText(summary);
      if (!text) {
        quiet++;
        continue;
      }
      const id = docId(parent, String(learner.id), week);
      if (
        !(await claim("academic_summaries", id, { user_id: parent, learner_id: learner.id, week }))
      ) {
        continue;
      }
      await notifyUser({
        userId: parent,
        category: "summaries",
        title: text.title,
        body: text.body,
        link: "/family",
        entityType: "learner",
        entityId: String(learner.id),
        audience: ["parent"],
      });
      sent++;
    } catch (e) {
      console.warn("weekly summary not sent", learner.id, e);
    }
  }
  return { sent, quiet };
}

/**
 * The daily alerts job: homework that became overdue, and marks under 40%,
 * in the last two days (two, so a missed run is caught up; each item alerts once).
 */
export async function sendAcademicAlerts(at = Date.now()): Promise<{ sent: number }> {
  let sent = 0;
  const from = at - 2 * DAY;
  for (const { parent, learner } of await parentChildPairs()) {
    try {
      const name = childName(learner);
      const learnerId = String(learner.id);
      const alerts: { kind: string; item: string; title: string; body: string }[] = [];
      for (const h of (await homeworkIn(learnerId, from, at)).items) {
        if (h.state !== "overdue") continue;
        alerts.push({
          kind: "overdue",
          item: h.assignment_id,
          title: `${name} hasn't handed in homework`,
          body: `${h.subject_name}: "${h.title}" was due ${h.due_at?.slice(0, 10) ?? ""} and hasn't been handed in.`,
        });
      }
      for (const r of await resultsIn(learnerId, from, at)) {
        if (r.percent >= LOW_MARK_PERCENT) continue;
        alerts.push({
          kind: "low_mark",
          item: r.id,
          title: `${name} got a low mark`,
          body: `${r.subject_name}: ${r.title}, ${r.score} out of ${r.max_marks} (${r.percent}%). The teacher's feedback is in Results.`,
        });
      }
      for (const a of alerts) {
        const id = docId(parent, learnerId, a.kind, a.item);
        if (
          !(await claim("academic_alerts", id, {
            user_id: parent,
            learner_id: learnerId,
            kind: a.kind,
          }))
        ) {
          continue;
        }
        await notifyUser({
          userId: parent,
          category: "summaries",
          title: a.title,
          body: a.body,
          link: a.kind === "low_mark" ? "/family/results" : "/family",
          entityType: "learner",
          entityId: learnerId,
          audience: ["parent"],
        });
        sent++;
      }
    } catch (e) {
      console.warn("academic alerts not sent", learner.id, e);
    }
  }
  return { sent };
}

export const ACADEMIC_SUMMARY_HANDLERS: Record<string, RpcHandler> = {
  child_academic_summary: childAcademicSummary,
};
