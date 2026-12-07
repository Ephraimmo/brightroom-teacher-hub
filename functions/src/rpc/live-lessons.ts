/**
 * Live lessons: schedule, change, cancel, join and the waiting room.
 * Ports db/pending/P6-02-live-lessons.sql and P6-03-join-lessons.sql
 * (git history before the F10 commit) for stage F5.
 *
 * Collections:
 *   live_lessons/{id}                      one session; room_name is "lesson-<id>"
 *   live_lesson_participants/{lesson}_{user}  who asked to join and where they stand
 *   live_host_locks/{userId}               read and written by every schedule/update of a host,
 *                                          so two overlapping lessons can't both be saved
 *                                          (was an advisory lock)
 *
 * The moderation, hand, chat, attendance, hybrid, board and recording parts are in
 * live-room.ts and live-extras.ts and use the helpers exported here.
 */
import { Timestamp } from "firebase-admin/firestore";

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
import { learnerEntitlements, learnerMayLearn } from "./billing.js";
import { subjectRow } from "./learners.js";
import { personName } from "./messaging.js";
import { notifyQuietly } from "./notifications.js";
import { schoolToday } from "./school-settings.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const MINUTE = 60_000;
export const MODES = ["online", "hybrid"];
export const LATE_AFTER_MINUTES = 5;

export const liveLessonRow = (id: unknown) =>
  typeof id === "string" && id ? getRow("live_lessons", id) : Promise.resolve(null);
export const participantDocId = (lessonId: string, userId: string) => docId(lessonId, userId);
export const participantRow = (lessonId: string, userId: string) =>
  getRow("live_lesson_participants", participantDocId(lessonId, userId));

const isCurrent = (ta: Row, today = schoolToday()) =>
  String(ta["starts_on"]) <= today && (ta["ends_on"] == null || String(ta["ends_on"]) >= today);
const learnerName = (l: Row | null) =>
  l ? `${(l["preferred_name"] as string | null) || l["first_name"]} ${l["last_name"]}` : "";
export { learnerName };

/** my_hosting_membership(): my membership id if I'm assigned to this class and subject today. */
export async function myHostingMembership(
  ctx: RpcContext,
  classId: string,
  subjectCode: string,
): Promise<string | null> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  for (const ta of await rows(col("teaching_assignments").where("class_id", "==", classId))) {
    if (ta["subject_code"] !== subjectCode || !isCurrent(ta)) continue;
    const m = await getRow("institution_memberships", String(ta["membership_id"]));
    if (!m || m["user_id"] !== ctx.uid || m["status"] !== "active") continue;
    const inst = await getRow("institutions", String(ta["institution_id"]));
    if (inst?.["status"] === "active") return String(m.id);
  }
  return null;
}

/** hosts_live_lesson(): I'm an assigned teacher for this lesson right now. */
export async function hostsLiveLesson(ctx: RpcContext, lesson: Row | null): Promise<boolean> {
  if (!lesson) return false;
  return (
    (await myHostingMembership(ctx, String(lesson["class_id"]), String(lesson["subject_code"]))) !==
    null
  );
}

/** my_learner_in_class(): my learner record if I'm in the class now. */
export async function myLearnerInClass(ctx: RpcContext, classId: string): Promise<Row | null> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  for (const l of await rows(col("learners").where("user_id", "==", ctx.uid))) {
    const m = await rows(
      col("class_memberships")
        .where("learner_id", "==", l.id)
        .where("class_id", "==", classId)
        .where("ended_on", "==", null)
        .limit(1),
    );
    if (m.length > 0) return l;
  }
  return null;
}

/** can_manage_live_lesson(): the host's membership, or the school's admins. */
async function canManageLesson(ctx: RpcContext, lesson: Row | null): Promise<boolean> {
  if (!lesson) return false;
  if (
    (await isPlatformAdmin(ctx)) ||
    (await isSchoolAdmin(ctx, String(lesson["institution_id"])))
  ) {
    return true;
  }
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  const m = await getRow("institution_memberships", String(lesson["host_membership_id"]));
  return Boolean(m && m["user_id"] === ctx.uid && m["status"] === "active");
}

/** The lesson, or LBR03 when it doesn't exist or I don't host it. */
export async function requireHost(ctx: RpcContext, lessonId: unknown): Promise<Row> {
  const lesson = await liveLessonRow(lessonId);
  if (!lesson || !(await hostsLiveLesson(ctx, lesson))) return fail("LBR03", "Lesson not found");
  return lesson;
}

/** in_live_lesson(): admitted to this lesson, or hosting it. */
export async function inLiveLesson(ctx: RpcContext, lesson: Row | null): Promise<boolean> {
  if (!lesson || !ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  if (await hostsLiveLesson(ctx, lesson)) return true;
  const p = await participantRow(String(lesson.id), ctx.uid);
  return p?.["status"] === "admitted";
}

// --- Notifications ------------------------------------------------------------------------------

/** The class's learners (with a login) and their parents, except the caller. */
async function classPeople(cls: Row, institutionId: string, except: string | null) {
  const people = new Set<string>();
  for (const cm of await rows(
    col("class_memberships").where("class_id", "==", cls.id).where("ended_on", "==", null),
  )) {
    const l = await getRow("learners", String(cm["learner_id"]));
    if (l?.["user_id"]) people.add(String(l["user_id"]));
    for (const link of await rows(
      col("learner_guardians").where("learner_id", "==", cm["learner_id"]),
    )) {
      const g = await getRow("guardians", String(link["guardian_id"]));
      if (g?.["user_id"] && g["status"] === "active" && g["institution_id"] === institutionId) {
        people.add(String(g["user_id"]));
      }
    }
  }
  if (except) people.delete(except);
  return [...people];
}

async function notifyLiveLesson(ctx: RpcContext, lesson: Row, title: string, body: string) {
  try {
    const cls = await getRow("classes", String(lesson["class_id"]));
    if (!cls) return;
    for (const uid of await classPeople(cls, String(lesson["institution_id"]), ctx.uid)) {
      if (!(await isAccountActive(uid))) continue;
      await notifyQuietly({
        userId: uid,
        category: "learning",
        title,
        body,
        entityType: "live_lesson",
        entityId: String(lesson.id),
        institutionId: String(lesson["institution_id"]),
        audience: ["learner", "parent"],
      });
    }
  } catch (e) {
    console.warn("live lesson notification not created", e);
  }
}

// --- Checks -------------------------------------------------------------------------------------

/** check_live_lesson_times(): returns the end instant (ms). Run inside the host's lock. */
async function checkTimes(
  hostUserId: string,
  lessonId: string | null,
  startsAt: unknown,
  minutes: unknown,
  tx: FirebaseFirestore.Transaction,
): Promise<number> {
  const start = typeof startsAt === "string" ? Date.parse(startsAt) : NaN;
  if (
    !Number.isFinite(start) ||
    start < Date.now() - 5 * MINUTE ||
    start > Date.now() + 400 * 86_400_000
  ) {
    fail("LBRL1", "Invalid time", "time");
  }
  const len = Number(minutes);
  if (!Number.isInteger(len) || len < 10 || len > 240) fail("LBRL1", "Invalid length", "minutes");
  const end = start + len * MINUTE;
  const mine = await rows(
    col("live_lessons")
      .where("host_user_id", "==", hostUserId)
      .where("status", "in", ["scheduled", "live"]),
    tx,
  );
  if (
    mine.some(
      (x) =>
        x.id !== lessonId &&
        (millis(x["starts_at"]) ?? 0) < end &&
        start < (millis(x["ends_at"]) ?? 0),
    )
  ) {
    fail("LBRL2", "The teacher already hosts a lesson then");
  }
  return end;
}

function checkDetails(title: string, description: string | null, mode: unknown) {
  if (title.length < 3 || title.length > 120) fail("LBRL1", "Invalid title", "title");
  if (description && description.length > 1000)
    fail("LBRL1", "Description too long", "description");
  if (typeof mode !== "string" || !MODES.includes(mode)) fail("LBRL1", "Invalid mode", "mode");
}

const actorFor = async (ctx: RpcContext, institutionId: string) =>
  (await isPlatformAdmin(ctx))
    ? "platform_admin"
    : (await isSchoolAdmin(ctx, institutionId))
      ? "school_admin"
      : "teacher";

// --- Schedule, change, cancel -------------------------------------------------------------------

const scheduleLiveLesson: RpcHandler = async (ctx) => {
  if (!ctx.uid) return fail("42501", "Sign in first");
  const classId = trimmed(ctx.args["p_class_id"]);
  const cls = classId ? await getRow("classes", classId) : null;
  if (!cls) return fail("LBR03", "Class not found");
  const school = String(cls["institution_id"]);
  const subject = trimmed(ctx.args["p_subject_code"]);

  let host = await myHostingMembership(ctx, classId, subject);
  let actor = "teacher";
  if (!host) {
    const named = str(ctx.args["p_host_membership_id"]);
    if (named && ((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, school)))) {
      actor = await actorFor(ctx, school);
      const today = schoolToday();
      const ok = (await rows(col("teaching_assignments").where("class_id", "==", classId))).some(
        (a) => a["subject_code"] === subject && a["membership_id"] === named && isCurrent(a, today),
      );
      if (!ok) return fail("LBRL3", "That teacher isn't assigned");
      host = named;
    } else {
      return fail("LBRL3", "You aren't assigned to teach this");
    }
  }
  const hostMembership = await getRow("institution_memberships", host);
  const hostUser = String(hostMembership?.["user_id"] ?? "");
  const title = trimmed(ctx.args["p_title"]);
  const description = trimmed(ctx.args["p_description"]) || null;
  checkDetails(title, description, ctx.args["p_mode"]);
  if (!(await subjectRow(subject))) return fail("LBRL1", "Invalid subject", "subject");

  const id = newId();
  let lesson: Row = {};
  await db().runTransaction(async (tx) => {
    await tx.get(ref("live_host_locks", hostUser));
    const end = await checkTimes(
      hostUser,
      null,
      ctx.args["p_starts_at"],
      ctx.args["p_minutes"],
      tx,
    );
    const start = Date.parse(String(ctx.args["p_starts_at"]));
    lesson = {
      id,
      institution_id: school,
      class_id: classId,
      subject_code: subject,
      host_membership_id: host,
      host_user_id: hostUser,
      title,
      description,
      starts_at: Timestamp.fromMillis(start),
      ends_at: Timestamp.fromMillis(end),
      mode: ctx.args["p_mode"],
      status: "scheduled",
      timetable_slot_id: str(ctx.args["p_timetable_slot_id"]),
      room_name: `lesson-${id}`,
      waiting_room: true,
      chat_enabled: true,
      created_by: ctx.uid,
      created_at: now(),
      updated_at: now(),
      cancelled_by: null,
      cancelled_reason: null,
      cancelled_at: null,
      board_id: null,
      board_position: 1,
      board_presenting: false,
    };
    tx.set(ref("live_host_locks", hostUser), { at: now() });
    tx.create(ref("live_lessons", id), lesson);
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: school,
        action: "live_lesson.schedule",
        entity_type: "live_lesson",
        entity_id: id,
        after: {
          class_id: classId,
          subject,
          starts_at: ctx.args["p_starts_at"],
          minutes: ctx.args["p_minutes"],
          mode: ctx.args["p_mode"],
        },
      },
      tx,
    );
  });
  await notifyLiveLesson(
    ctx,
    lesson,
    `Live lesson scheduled: ${title}`,
    `${String(cls["name"])} has a live online lesson. Open Live lessons to see the time.`,
  );
  return id;
};

const updateLiveLesson: RpcHandler = async (ctx) => {
  const lessonId = trimmed(ctx.args["p_lesson_id"]);
  const first = await liveLessonRow(lessonId);
  if (!first || !(await canManageLesson(ctx, first))) return fail("LBR03", "Lesson not found");
  const title = trimmed(ctx.args["p_title"]);
  const description = trimmed(ctx.args["p_description"]) || null;
  const hostUser = String(first["host_user_id"]);
  let moved = false;
  let before: Row = first;
  await db().runTransaction(async (tx) => {
    await tx.get(ref("live_host_locks", hostUser));
    const l = await getRow("live_lessons", lessonId, tx);
    if (!l) return fail("LBR03", "Lesson not found");
    before = l;
    if (l["status"] !== "scheduled") return fail("LBRL4", "That lesson can't be changed");
    checkDetails(title, description, ctx.args["p_mode"]);
    const end = await checkTimes(
      hostUser,
      lessonId,
      ctx.args["p_starts_at"],
      ctx.args["p_minutes"],
      tx,
    );
    const start = Date.parse(String(ctx.args["p_starts_at"]));
    moved = millis(l["starts_at"]) !== start;
    tx.set(ref("live_host_locks", hostUser), { at: now() });
    tx.update(ref("live_lessons", lessonId), {
      title,
      description,
      starts_at: Timestamp.fromMillis(start),
      ends_at: Timestamp.fromMillis(end),
      mode: ctx.args["p_mode"],
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: await actorFor(ctx, String(l["institution_id"])),
        institution_id: String(l["institution_id"]),
        action: "live_lesson.update",
        entity_type: "live_lesson",
        entity_id: lessonId,
        before: { title: l["title"], starts_at: iso(l["starts_at"]), mode: l["mode"] },
        after: {
          title,
          starts_at: ctx.args["p_starts_at"],
          minutes: ctx.args["p_minutes"],
          mode: ctx.args["p_mode"],
        },
      },
      tx,
    );
  });
  if (moved) {
    await notifyLiveLesson(
      ctx,
      before,
      `Live lesson moved: ${title}`,
      "The time changed. Open Live lessons to see the new time.",
    );
  }
  return null;
};

const cancelLiveLesson: RpcHandler = async (ctx) => {
  const lessonId = trimmed(ctx.args["p_lesson_id"]);
  const first = await liveLessonRow(lessonId);
  if (!first || !(await canManageLesson(ctx, first))) return fail("LBR03", "Lesson not found");
  let reason = "";
  await db().runTransaction(async (tx) => {
    const l = await getRow("live_lessons", lessonId, tx);
    if (!l || !["scheduled", "live"].includes(String(l["status"]))) {
      return fail("LBRL4", "That lesson can't be changed");
    }
    reason = requireReason(ctx.args["p_reason"]);
    tx.update(ref("live_lessons", lessonId), {
      status: "cancelled",
      cancelled_by: ctx.uid,
      cancelled_reason: reason,
      cancelled_at: now(),
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: await actorFor(ctx, String(l["institution_id"])),
        institution_id: String(l["institution_id"]),
        action: "live_lesson.cancel",
        entity_type: "live_lesson",
        entity_id: lessonId,
        reason,
      },
      tx,
    );
  });
  await notifyLiveLesson(ctx, first, `Live lesson cancelled: ${String(first["title"])}`, reason);
  return null;
};

// --- Lists --------------------------------------------------------------------------------------

/** A scheduled lesson whose end has passed counts as ended. */
const shownStatus = (l: Row) =>
  l["status"] === "scheduled" && (millis(l["ends_at"]) ?? 0) < Date.now()
    ? "ended"
    : String(l["status"]);

async function lessonView(l: Row, relation: string, learner: string | null) {
  const inst = await getRow("institutions", String(l["institution_id"]));
  if (inst?.["status"] !== "active") return null;
  const cls = await getRow("classes", String(l["class_id"]));
  const subject = await subjectRow(String(l["subject_code"]));
  return {
    id: l.id,
    institution_name: inst["name"],
    class_id: l["class_id"],
    class_name: cls?.["name"] ?? "",
    subject_code: l["subject_code"],
    subject_name: subject?.name ?? l["subject_code"],
    teacher_name: await personName(l["host_user_id"]),
    title: l["title"],
    description: l["description"] ?? null,
    starts_at: iso(l["starts_at"]),
    ends_at: iso(l["ends_at"]),
    mode: l["mode"],
    status: shownStatus(l),
    cancelled_reason: l["cancelled_reason"] ?? null,
    room_name: l["room_name"],
    timezone: inst["timezone"] ?? "Africa/Johannesburg",
    relation,
    learner_name: learner,
  };
}

const myLiveLessons: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return fail("42501", "Sign in first");
  const from = Date.parse(String(ctx.args["p_from"]));
  const to = Date.parse(String(ctx.args["p_to"]));
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > 90 * 86_400_000) {
    return fail("LBRL1", "Choose up to 90 days", "range");
  }
  const inRange = (l: Row) =>
    (millis(l["starts_at"]) ?? 0) < to && (millis(l["ends_at"]) ?? 0) > from;
  const picked = new Map<string, { l: Row; relation: string; learner: string | null }>();
  const add = (l: Row, relation: string, learner: string | null) => {
    if (inRange(l)) picked.set(`${l.id}|${relation}|${learner ?? ""}`, { l, relation, learner });
  };
  const classLessons = (classId: unknown) =>
    rows(
      col("live_lessons")
        .where("class_id", "==", classId)
        .where("starts_at", "<", Timestamp.fromMillis(to)),
    );

  for (const l of await rows(col("live_lessons").where("host_user_id", "==", ctx.uid))) {
    add(l, "teaching", null);
  }
  for (const le of await rows(col("learners").where("user_id", "==", ctx.uid))) {
    for (const cm of await rows(
      col("class_memberships").where("learner_id", "==", le.id).where("ended_on", "==", null),
    )) {
      for (const l of await classLessons(cm["class_id"])) add(l, "learning", null);
    }
  }
  for (const g of await rows(
    col("guardians").where("user_id", "==", ctx.uid).where("status", "==", "active"),
  )) {
    for (const link of await rows(col("learner_guardians").where("guardian_id", "==", g.id))) {
      const le = await getRow("learners", String(link["learner_id"]));
      for (const cm of await rows(
        col("class_memberships")
          .where("learner_id", "==", link["learner_id"])
          .where("ended_on", "==", null),
      )) {
        for (const l of await classLessons(cm["class_id"])) add(l, "child", learnerName(le));
      }
    }
  }
  const out = [];
  for (const { l, relation, learner } of picked.values()) {
    const v = await lessonView(l, relation, learner);
    if (v) out.push(v);
  }
  return out.sort(
    (a, b) =>
      String(a.starts_at).localeCompare(String(b.starts_at)) ||
      String(a.class_name).localeCompare(String(b.class_name)),
  );
};

const schoolLiveLessons: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  if (!(await isPlatformAdmin(ctx)) && !(await isSchoolAdmin(ctx, school))) {
    return fail("42501", "Only this school's administrators can do this");
  }
  const from = Date.parse(String(ctx.args["p_from"]));
  const to = Date.parse(String(ctx.args["p_to"]));
  const list = (
    await rows(
      col("live_lessons")
        .where("institution_id", "==", school)
        .where("starts_at", "<", Timestamp.fromMillis(to)),
    )
  ).filter((l) => (millis(l["ends_at"]) ?? 0) > from);
  const out = [];
  for (const l of list.sort(
    (a, b) => (millis(a["starts_at"]) ?? 0) - (millis(b["starts_at"]) ?? 0),
  )) {
    const cls = await getRow("classes", String(l["class_id"]));
    const subject = await subjectRow(String(l["subject_code"]));
    out.push({
      id: l.id,
      class_name: cls?.["name"] ?? "",
      subject_name: subject?.name ?? l["subject_code"],
      teacher_name: await personName(l["host_user_id"]),
      title: l["title"],
      starts_at: iso(l["starts_at"]),
      ends_at: iso(l["ends_at"]),
      mode: l["mode"],
      status: shownStatus(l),
      cancelled_reason: l["cancelled_reason"] ?? null,
    });
    if (out.length >= 500) break;
  }
  return out;
};

// --- Joining ------------------------------------------------------------------------------------

/** require_open_window(): LBRJ1 unless people may come in now. */
function requireOpenWindow(l: Row) {
  if (l["status"] === "cancelled") fail("LBRJ1", "This lesson was cancelled", "cancelled");
  if (l["status"] === "ended" || Date.now() > (millis(l["ends_at"]) ?? 0)) {
    fail("LBRJ1", "This lesson has ended", "closed");
  }
  if (Date.now() < (millis(l["starts_at"]) ?? 0) - 15 * MINUTE) {
    fail("LBRJ1", "Joining opens 15 minutes before the lesson", "early");
  }
}

const joinLiveLesson: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return fail("42501", "Sign in first");
  const uid = ctx.uid;
  const lessonId = trimmed(ctx.args["p_lesson_id"]);
  const first = await liveLessonRow(lessonId);
  if (!first) return fail("LBR03", "Lesson not found");

  let role: "host" | "learner";
  let learnerId: string | null = null;
  if (await hostsLiveLesson(ctx, first)) role = "host";
  else {
    const learner = await myLearnerInClass(ctx, String(first["class_id"]));
    if (!learner) return fail("LBRJ2", "Not in this class", "not_in_class");
    role = "learner";
    learnerId = learner.id ?? null;
  }
  // The checks that read other collections happen before the transaction.
  const existing0 = await participantRow(lessonId, uid);
  if (existing0?.["status"] === "removed") return fail("LBRJ3", "Removed from this lesson");
  requireOpenWindow(first);
  if (role === "learner") {
    if (!(await learnerMayLearn(learnerId!)))
      return fail("LBRJ2", "Learning access is off", "access");
    const ents = (await learnerEntitlements(learnerId!)) as Record<string, unknown>;
    if (ents["live_lessons"] !== true) {
      return fail("LBRJ2", "The plan doesn't include live lessons", "plan");
    }
  }

  let result = { status: "waiting", role, waiting_room: true, late: false };
  await db().runTransaction(async (tx) => {
    const l = (await getRow("live_lessons", lessonId, tx))!;
    const p = await getRow("live_lesson_participants", participantDocId(lessonId, uid), tx);
    if (p?.["status"] === "removed") return fail("LBRJ3", "Removed from this lesson");
    const wanted = role === "host" || l["waiting_room"] === false ? "admitted" : "waiting";
    let status = wanted;
    if (p) {
      status =
        p["status"] === "admitted" || (p["status"] === "left" && p["admitted_at"])
          ? "admitted"
          : wanted;
      tx.update(ref("live_lesson_participants", participantDocId(lessonId, uid)), {
        join_count: Number(p["join_count"] ?? 1) + 1,
        left_at: null,
        status,
        admitted_at:
          status === "admitted" && !p["admitted_at"] ? now() : (p["admitted_at"] ?? null),
      });
    } else {
      tx.create(ref("live_lesson_participants", participantDocId(lessonId, uid)), {
        lesson_id: lessonId,
        user_id: uid,
        learner_id: learnerId,
        role,
        status,
        requested_at: now(),
        admitted_at: status === "admitted" ? now() : null,
        admitted_by: status === "admitted" ? uid : null,
        left_at: null,
        removed_by: null,
        removed_reason: null,
        join_count: 1,
        can_speak: false,
        muted_at: null,
        hand_raised_at: null,
      });
    }
    if (role === "host" && l["status"] === "scheduled") {
      tx.update(ref("live_lessons", lessonId), { status: "live", updated_at: now() });
    }
    result = {
      status,
      role,
      waiting_room: l["waiting_room"] !== false,
      late: Date.now() > (millis(l["starts_at"]) ?? 0) + LATE_AFTER_MINUTES * MINUTE,
    };
  });
  return [result];
};

/** Where I stand in this lesson (the waiting-room poll and the server's token check). */
const liveLessonJoinStatus: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const l = await liveLessonRow(ctx.args["p_lesson_id"]);
  if (!l) return [];
  const p = await participantRow(String(l.id), ctx.uid);
  if (!p) return [];
  if (!["scheduled", "live"].includes(String(l["status"]))) return [];
  if (Date.now() > (millis(l["ends_at"]) ?? 0) + 15 * MINUTE) return [];
  if (p["role"] === "host" && !(await hostsLiveLesson(ctx, l))) return [];
  return [
    {
      status: p["status"],
      role: p["role"],
      room_name: l["room_name"],
      lesson_status: l["status"],
      can_speak: p["role"] === "host" || p["can_speak"] === true,
    },
  ];
};

const leaveLiveLesson: RpcHandler = async (ctx) => {
  if (!ctx.uid) return null;
  const lessonId = trimmed(ctx.args["p_lesson_id"]);
  const docRef = ref("live_lesson_participants", participantDocId(lessonId, ctx.uid));
  await db().runTransaction(async (tx) => {
    const p = await tx.get(docRef);
    if (p.exists && ["admitted", "waiting"].includes(String(p.data()?.["status"]))) {
      tx.update(docRef, { status: "left", left_at: now(), hand_raised_at: null });
    }
  });
  return null;
};

const admitToLiveLesson: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const only = str(ctx.args["p_user_id"]);
  const waiting = (
    await rows(
      col("live_lesson_participants")
        .where("lesson_id", "==", lesson.id)
        .where("status", "==", "waiting"),
    )
  ).filter((p) => !only || p["user_id"] === only);
  const batch = db().batch();
  for (const p of waiting) {
    batch.update(ref("live_lesson_participants", String(p.id)), {
      status: "admitted",
      admitted_at: now(),
      admitted_by: ctx.uid,
    });
  }
  await batch.commit();
  return waiting.length;
};

const removeFromLiveLesson: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const userId = trimmed(ctx.args["p_user_id"]);
  if (!userId || userId === ctx.uid) return fail("LBR03", "Lesson not found");
  const reason = requireReason(ctx.args["p_reason"]);
  const id = participantDocId(String(lesson.id), userId);
  await db().runTransaction(async (tx) => {
    const p = await getRow("live_lesson_participants", id, tx);
    if (!p || p["role"] !== "learner" || p["status"] === "removed") {
      return fail("LBR03", "Participant not found");
    }
    tx.update(ref("live_lesson_participants", id), {
      status: "removed",
      removed_by: ctx.uid,
      removed_reason: reason,
      left_at: now(),
      hand_raised_at: null,
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: "teacher",
        institution_id: String(lesson["institution_id"]),
        action: "live_lesson.remove",
        entity_type: "live_lesson",
        entity_id: String(lesson.id),
        after: { user_id: userId },
        reason,
      },
      tx,
    );
  });
  return null;
};

const endLiveLesson: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const lessonId = String(lesson.id);
  const batch = db().batch();
  if (["scheduled", "live"].includes(String(lesson["status"]))) {
    batch.update(ref("live_lessons", lessonId), { status: "ended", updated_at: now() });
  }
  for (const p of await rows(
    col("live_lesson_participants")
      .where("lesson_id", "==", lessonId)
      .where("status", "in", ["admitted", "waiting"]),
  )) {
    batch.update(ref("live_lesson_participants", String(p.id)), {
      status: "left",
      left_at: now(),
      hand_raised_at: null,
    });
  }
  await batch.commit();
  return null;
};

export const LIVE_LESSON_HANDLERS: Record<string, RpcHandler> = {
  schedule_live_lesson: scheduleLiveLesson,
  update_live_lesson: updateLiveLesson,
  cancel_live_lesson: cancelLiveLesson,
  my_live_lessons: myLiveLessons,
  school_live_lessons: schoolLiveLessons,
  join_live_lesson: joinLiveLesson,
  live_lesson_join_status: liveLessonJoinStatus,
  leave_live_lesson: leaveLiveLesson,
  admit_to_live_lesson: admitToLiveLesson,
  remove_from_live_lesson: removeFromLiveLesson,
  end_live_lesson: endLiveLesson,
};
