/**
 * Inside a live lesson: people panel and moderation, raised hands, chat and
 * questions, hybrid room marks, attendance, the shared whiteboard and
 * recordings. Ports db/pending/P6-06, P6-07, P6-08, P6-09, P6-11, P5-10 and
 * P6-13 (git history before the F10 commit) for stage F5.
 *
 * Collections (besides live_lessons and live_lesson_participants in
 * live-lessons.ts):
 *   live_lesson_chat/{id}       id is a rising number (ms * 1000 + random), so the app pages with "after id"
 *   live_lesson_inroom/{lesson}_{learner}
 *   live_presence/{id}          one interval a person was in the room
 *   live_presence_events/{eventId}   LiveKit's event ids, so a repeat delivery changes nothing
 *   live_recordings/{id}
 *
 * The three operations only the server may call (record_lesson_presence,
 * close_lesson_presence, record_egress_event) are plain exported functions used
 * by the `liveServer` Cloud Function, not rpc handlers.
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
import {
  hostsLiveLesson,
  inLiveLesson,
  learnerName,
  LATE_AFTER_MINUTES,
  liveLessonRow,
  myLearnerInClass,
  participantDocId,
  participantRow,
  requireHost,
} from "./live-lessons.js";
import { hasContactDetails, personName, schoolPolicy } from "./messaging.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const MINUTE = 60_000;

const requireActive = async (ctx: RpcContext) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return fail("42501", "Sign in first");
  return ctx.uid;
};

/** The person's name as other people in the lesson see it. */
async function participantName(p: Row | null, userId: string): Promise<string> {
  const learner = p?.["learner_id"] ? await getRow("learners", String(p["learner_id"])) : null;
  return learner ? learnerName(learner) : personName(userId);
}

const lessonId = (ctx: RpcContext) => trimmed(ctx.args["p_lesson_id"]);

/** A rising number for chat, like a bigint identity (ms * 1000 + random, below 2^53). */
const risingId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);

// --- People panel and moderation (P6-06, P6-07) ---------------------------------------------------

const liveLessonRoster: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const people = (
    await rows(col("live_lesson_participants").where("lesson_id", "==", lesson.id))
  ).filter((p) => p["status"] !== "left");
  const hands = people
    .filter((p) => p["hand_raised_at"])
    .map((p) => millis(p["hand_raised_at"]) ?? 0)
    .sort((a, b) => a - b);
  const startsAt = millis(lesson["starts_at"]) ?? 0;
  const handAt = (p: Row) => millis(p["hand_raised_at"]);
  people.sort(
    (a, b) =>
      Number(b["status"] === "waiting") - Number(a["status"] === "waiting") ||
      (handAt(a) ?? Infinity) - (handAt(b) ?? Infinity) ||
      (millis(a["requested_at"]) ?? 0) - (millis(b["requested_at"]) ?? 0),
  );
  const out = [];
  for (const p of people) {
    const h = handAt(p);
    out.push({
      user_id: p["user_id"],
      name: await participantName(p, String(p["user_id"])),
      role: p["role"],
      status: p["status"],
      requested_at: iso(p["requested_at"]),
      late: (millis(p["requested_at"]) ?? 0) > startsAt + LATE_AFTER_MINUTES * MINUTE,
      can_speak: p["role"] === "host" || p["can_speak"] === true,
      muted: Boolean(p["muted_at"]),
      hand_raised_at: iso(p["hand_raised_at"]),
      // rank(): equal times share a place.
      queue_position: h === null ? null : hands.filter((x) => x < h).length + 1,
    });
  }
  return out;
};

const ACTIONS = ["allow_speaking", "revoke_speaking", "mute", "mute_all", "remove"];

async function hasRecordingConsent(learnerId: string): Promise<boolean> {
  const list = (
    await rows(
      col("consents").where("learner_id", "==", learnerId).where("type", "==", "lesson_recording"),
    )
  ).sort((a, b) => (millis(b["recorded_at"]) ?? 0) - (millis(a["recorded_at"]) ?? 0));
  return list[0]?.["granted"] === true;
}

const activeRecording = async (id: string) =>
  (
    await rows(
      col("live_recordings").where("lesson_id", "==", id).where("status", "==", "recording"),
    )
  )[0] ?? null;

const moderateLiveLesson: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const id = String(lesson.id);
  const action = str(ctx.args["p_action"]);
  const target = str(ctx.args["p_user_id"]);
  if (!action || !ACTIONS.includes(action)) return fail("LBRJ4", "Unknown action");
  if ((action === "mute_all") !== (target === null) || target === ctx.uid) {
    return fail("LBRJ4", "That action needs a learner");
  }
  let reason = trimmed(ctx.args["p_reason"]) || null;
  if (action === "remove") reason = requireReason(ctx.args["p_reason"]);

  if (action === "mute_all") {
    const admitted = (
      await rows(
        col("live_lesson_participants")
          .where("lesson_id", "==", id)
          .where("status", "==", "admitted"),
      )
    ).filter((p) => p["role"] === "learner");
    const batch = db().batch();
    for (const p of admitted)
      batch.update(ref("live_lesson_participants", String(p.id)), { muted_at: now() });
    await writeAuditFor(ctx, lesson, action, target, reason, batch);
    await batch.commit();
    return admitted.map((p) => ({ user_id: p["user_id"] }));
  }

  const p = await participantRow(id, target!);
  if (!p || p["role"] !== "learner" || !["admitted", "waiting"].includes(String(p["status"]))) {
    return fail("LBRJ4", "No such learner in this lesson");
  }
  if (action !== "remove" && p["status"] !== "admitted") {
    return fail("LBRJ4", "That learner isn't in the room yet");
  }
  // Someone without recording consent can't be allowed to speak while the lesson is recorded (P6-13).
  if (
    action === "allow_speaking" &&
    (await activeRecording(id)) &&
    !(p["learner_id"] && (await hasRecordingConsent(String(p["learner_id"]))))
  ) {
    return fail("LBRR3", "No recording consent");
  }
  const patch: Record<string, unknown> = {};
  if (action === "allow_speaking") {
    patch["can_speak"] = true;
    patch["muted_at"] = null;
    patch["hand_raised_at"] = null;
  } else if (action === "revoke_speaking") {
    patch["can_speak"] = false;
    patch["muted_at"] = now();
  } else if (action === "mute") {
    patch["muted_at"] = now();
  } else {
    patch["status"] = "removed";
    patch["removed_by"] = ctx.uid;
    patch["removed_reason"] = reason;
    patch["left_at"] = now();
    patch["hand_raised_at"] = null;
  }
  const batch = db().batch();
  batch.update(ref("live_lesson_participants", participantDocId(id, target!)), patch);
  await writeAuditFor(ctx, lesson, action, target, reason, batch);
  await batch.commit();
  return [{ user_id: target }];
};

async function writeAuditFor(
  ctx: RpcContext,
  lesson: Row,
  action: string,
  target: string | null,
  reason: string | null,
  batch: FirebaseFirestore.WriteBatch,
) {
  const entryId = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  batch.create(ref("audit_log", String(entryId)), {
    id: entryId,
    occurred_at: now(),
    actor_user_id: ctx.uid,
    actor_role: "teacher",
    institution_id: lesson["institution_id"],
    action: `live_lesson.${action}`,
    entity_type: "live_lesson",
    entity_id: String(lesson.id),
    before: null,
    after: { user_id: target },
    reason,
  });
}

// --- Raised hands (P6-07) -------------------------------------------------------------------------

const raiseHand: RpcHandler = async (ctx) => {
  const uid = await requireActive(ctx);
  const id = lessonId(ctx);
  const l = await liveLessonRow(id);
  const docRef = ref("live_lesson_participants", participantDocId(id, uid));
  await db().runTransaction(async (tx) => {
    const p = await getRow("live_lesson_participants", participantDocId(id, uid), tx);
    if (
      !l ||
      !["scheduled", "live"].includes(String(l["status"])) ||
      !p ||
      p["role"] !== "learner" ||
      p["status"] !== "admitted" ||
      p["can_speak"] === true
    ) {
      return fail("LBRJ4", "You can't raise your hand now");
    }
    tx.update(docRef, { hand_raised_at: p["hand_raised_at"] ?? now() });
  });
  return null;
};

const lowerHand: RpcHandler = async (ctx) => {
  const uid = await requireActive(ctx);
  const docRef = ref("live_lesson_participants", participantDocId(lessonId(ctx), uid));
  if ((await docRef.get()).exists) await docRef.update({ hand_raised_at: null });
  return null;
};

const declineHand: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const target = trimmed(ctx.args["p_user_id"]);
  const docId_ = participantDocId(String(lesson.id), target);
  await db().runTransaction(async (tx) => {
    const p = await getRow("live_lesson_participants", docId_, tx);
    if (!p || p["role"] !== "learner" || !p["hand_raised_at"]) {
      return fail("LBRJ4", "That hand isn't raised");
    }
    tx.update(ref("live_lesson_participants", docId_), { hand_raised_at: null });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: "teacher",
        institution_id: String(lesson["institution_id"]),
        action: "live_lesson.decline_hand",
        entity_type: "live_lesson",
        entity_id: String(lesson.id),
        after: { user_id: target },
      },
      tx,
    );
  });
  return null;
};

const myHand: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const id = lessonId(ctx);
  const p = await participantRow(id, ctx.uid);
  if (!p) return [];
  const at = millis(p["hand_raised_at"]);
  let position: number | null = null;
  if (at !== null) {
    const others = await rows(
      col("live_lesson_participants")
        .where("lesson_id", "==", id)
        .where("status", "==", "admitted"),
    );
    position = others.filter(
      (q) => q["hand_raised_at"] && (millis(q["hand_raised_at"]) ?? 0) <= at,
    ).length;
  }
  return [{ raised: at !== null, queue_position: position, can_speak: p["can_speak"] === true }];
};

// --- Chat and questions (P6-08) -------------------------------------------------------------------

const sendLiveChat: RpcHandler = async (ctx) => {
  const uid = await requireActive(ctx).catch(() => null);
  const id = lessonId(ctx);
  const l = await liveLessonRow(id);
  if (!uid || !(await inLiveLesson(ctx, l))) return fail("LBRJ2", "You're not in this lesson");
  if (!["scheduled", "live"].includes(String(l!["status"])))
    return fail("LBRJ2", "This lesson is over");
  let kind = str(ctx.args["p_kind"]);
  const body = trimmed(ctx.args["p_body"]);
  if (!kind || !["chat", "question"].includes(kind) || body.length < 1 || body.length > 400) {
    return fail("LBRC1", "Invalid message");
  }
  const host = await hostsLiveLesson(ctx, l);
  if (!host) {
    if (kind === "chat" && l!["chat_enabled"] === false) return fail("LBRC2", "Chat is off");
    if (hasContactDetails(body)) return fail("LBRC4", "No contact details or links");
    const since = Timestamp.fromMillis(Date.now() - MINUTE);
    const recent = await rows(
      col("live_lesson_chat").where("user_id", "==", uid).where("created_at", ">", since),
    );
    if (recent.length >= 12) return fail("LBRC3", "Too many messages");
  } else if (kind === "question") {
    kind = "chat";
  }
  const messageId = risingId();
  await ref("live_lesson_chat", String(messageId)).create({
    id: messageId,
    lesson_id: id,
    user_id: uid,
    kind,
    body,
    created_at: now(),
    hidden_at: null,
    hidden_by: null,
    hidden_reason: null,
    answer: null,
    answered_by: null,
    answered_at: null,
  });
  return messageId;
};

const liveChatMessages: RpcHandler = async (ctx) => {
  const id = lessonId(ctx);
  const l = await liveLessonRow(id);
  if (!(await inLiveLesson(ctx, l))) return fail("LBRJ2", "You're not in this lesson");
  const host = await hostsLiveLesson(ctx, l);
  const after = Number(ctx.args["p_after_id"] ?? 0) || 0;
  const list = await rows(
    col("live_lesson_chat")
      .where("lesson_id", "==", id)
      .where("id", ">", after)
      .orderBy("id")
      .limit(300),
  );
  const out = [];
  // One lookup per sender, not per message: every learner polls this every few seconds (P10-10).
  const senders = new Map<string, Promise<{ p: Row | null; name: string }>>();
  const sender = (userId: string) => {
    let s = senders.get(userId);
    if (!s) {
      s = participantRow(id, userId).then(async (p) => ({ p, name: await participantName(p, userId) }));
      senders.set(userId, s);
    }
    return s;
  };
  const answerers = new Map<string, Promise<string>>();
  const answerer = (userId: string) => {
    let s = answerers.get(userId);
    if (!s) {
      s = personName(userId);
      answerers.set(userId, s);
    }
    return s;
  };
  for (const c of list) {
    const { p, name } = await sender(String(c["user_id"]));
    const hidden = Boolean(c["hidden_at"]);
    out.push({
      id: c["id"],
      sender_name: name,
      sender_is_host: p?.["role"] === "host",
      mine: c["user_id"] === ctx.uid,
      kind: c["kind"],
      body: !hidden || host ? c["body"] : null,
      created_at: iso(c["created_at"]),
      hidden,
      answer: hidden ? null : (c["answer"] ?? null),
      answered_by_name: c["answered_by"] ? await answerer(String(c["answered_by"])) : null,
      answered_at: iso(c["answered_at"]),
      chat_enabled: l!["chat_enabled"] !== false,
    });
  }
  return out;
};

const answerLiveQuestion: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const answer = trimmed(ctx.args["p_answer"]);
  if (answer.length < 1 || answer.length > 1000) return fail("LBRC1", "Invalid answer");
  const docRef = ref("live_lesson_chat", String(Number(ctx.args["p_message_id"])));
  await db().runTransaction(async (tx) => {
    const m = await tx.get(docRef);
    const d = m.data();
    if (!d || d["lesson_id"] !== lesson.id || d["kind"] !== "question" || d["hidden_at"]) {
      return fail("LBR03", "Question not found");
    }
    tx.update(docRef, { answer, answered_by: ctx.uid, answered_at: now() });
  });
  return null;
};

const hideLiveChat: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const reason = requireReason(ctx.args["p_reason"]);
  const messageId = Number(ctx.args["p_message_id"]);
  const docRef = ref("live_lesson_chat", String(messageId));
  await db().runTransaction(async (tx) => {
    const m = await tx.get(docRef);
    const d = m.data();
    if (!d || d["lesson_id"] !== lesson.id || d["hidden_at"])
      return fail("LBR03", "Message not found");
    tx.update(docRef, { hidden_at: now(), hidden_by: ctx.uid, hidden_reason: reason });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: "teacher",
        institution_id: String(lesson["institution_id"]),
        action: "live_lesson.hide_chat",
        entity_type: "live_lesson",
        entity_id: String(lesson.id),
        after: { message_id: messageId },
        reason,
      },
      tx,
    );
  });
  return null;
};

const setLiveChatEnabled: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const enabled = ctx.args["p_enabled"] !== false;
  const batch = db().batch();
  batch.update(ref("live_lessons", String(lesson.id)), { chat_enabled: enabled });
  await writeAuditFor(ctx, lesson, enabled ? "chat_on" : "chat_off", null, null, batch);
  await batch.commit();
  return null;
};

/** Safeguarding: a school admin reads the whole chat (audited). */
const schoolLiveChat: RpcHandler = async (ctx) => {
  const lesson = await liveLessonRow(ctx.args["p_lesson_id"]);
  const school = lesson ? String(lesson["institution_id"]) : "";
  const platform = await isPlatformAdmin(ctx);
  if (!lesson || !(platform || (await isSchoolAdmin(ctx, school))))
    return fail("LBR03", "Lesson not found");
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: platform ? "platform_admin" : "school_admin",
    institution_id: school,
    action: "live_lesson.chat_view",
    entity_type: "live_lesson",
    entity_id: String(lesson.id),
  });
  const list = await rows(
    col("live_lesson_chat").where("lesson_id", "==", lesson.id).orderBy("id"),
  );
  const out = [];
  for (const c of list) {
    out.push({
      id: c["id"],
      sender_name: await personName(c["user_id"]),
      kind: c["kind"],
      body: c["body"],
      created_at: iso(c["created_at"]),
      hidden: Boolean(c["hidden_at"]),
      hidden_reason: c["hidden_reason"] ?? null,
      answer: c["answer"] ?? null,
    });
  }
  return out;
};

// --- Hybrid room (P6-11) --------------------------------------------------------------------------

const setInroomLearners: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  if (
    lesson["status"] === "cancelled" ||
    Date.now() > (millis(lesson["ends_at"]) ?? 0) + 120 * MINUTE
  ) {
    return fail("LBRH1", "That lesson can't be changed");
  }
  const wanted = [
    ...new Set(((ctx.args["p_learner_ids"] as unknown[] | undefined) ?? []).map((x) => String(x))),
  ];
  const members = new Set(
    (
      await rows(
        col("class_memberships")
          .where("class_id", "==", lesson["class_id"])
          .where("ended_on", "==", null),
      )
    ).map((m) => String(m["learner_id"])),
  );
  if (wanted.some((x) => !members.has(x))) return fail("LBRH1", "A learner isn't in this class");
  const current = await rows(col("live_lesson_inroom").where("lesson_id", "==", lesson.id));
  const batch = db().batch();
  for (const c of current) {
    if (!wanted.includes(String(c["learner_id"])))
      batch.delete(ref("live_lesson_inroom", String(c.id)));
  }
  const have = new Set(current.map((c) => String(c["learner_id"])));
  for (const l of wanted) {
    if (!have.has(l)) {
      batch.create(ref("live_lesson_inroom", docId(String(lesson.id), l)), {
        lesson_id: lesson.id,
        learner_id: l,
        marked_by: ctx.uid,
        marked_at: now(),
      });
    }
  }
  const entryId = risingId();
  batch.create(ref("audit_log", String(entryId)), {
    id: entryId,
    occurred_at: now(),
    actor_user_id: ctx.uid,
    actor_role: "teacher",
    institution_id: lesson["institution_id"],
    action: "live_lesson.inroom",
    entity_type: "live_lesson",
    entity_id: String(lesson.id),
    before: null,
    after: { learners: wanted.length },
    reason: null,
  });
  await batch.commit();
  return wanted.length;
};

/** The host, the platform or the school's admins may see who is marked in the room. */
async function canSeeLesson(ctx: RpcContext, lesson: Row | null): Promise<boolean> {
  if (!lesson) return false;
  return (
    (await hostsLiveLesson(ctx, lesson)) ||
    (await isPlatformAdmin(ctx)) ||
    (await isSchoolAdmin(ctx, String(lesson["institution_id"])))
  );
}

const liveLessonInroomLearners: RpcHandler = async (ctx) => {
  const lesson = await liveLessonRow(ctx.args["p_lesson_id"]);
  if (!(await canSeeLesson(ctx, lesson))) return fail("LBR03", "Lesson not found");
  return (await rows(col("live_lesson_inroom").where("lesson_id", "==", lesson!.id))).map((i) => ({
    learner_id: i["learner_id"],
  }));
};

// --- Attendance (P6-09) ---------------------------------------------------------------------------

/**
 * LiveKit says someone joined or left (server only). Safe to call twice: the
 * event id is remembered, and a join while an interval is open changes nothing.
 */
export async function recordLessonPresence(a: {
  eventId: string;
  lessonId: string;
  userId: string;
  event: string;
  at: string;
}): Promise<void> {
  const p = await participantRow(a.lessonId, a.userId);
  if (!p || !p["admitted_at"]) return;
  const at = Timestamp.fromMillis(Date.parse(a.at));
  const eventRef = ref("live_presence_events", a.eventId.replace(/\//g, "_"));
  await db().runTransaction(async (tx) => {
    if ((await tx.get(eventRef)).exists) return;
    const open = await rows(
      col("live_presence")
        .where("lesson_id", "==", a.lessonId)
        .where("user_id", "==", a.userId)
        .where("left_at", "==", null)
        .limit(1),
      tx,
    );
    if (a.event === "joined") {
      if (open.length === 0) {
        const id = newId();
        tx.create(ref("live_presence", id), {
          id,
          lesson_id: a.lessonId,
          user_id: a.userId,
          joined_at: at,
          left_at: null,
          join_event_id: a.eventId,
          left_event_id: null,
        });
      }
    } else if (a.event === "left" && open[0]) {
      const joined = millis(open[0]["joined_at"]) ?? 0;
      tx.update(ref("live_presence", String(open[0].id)), {
        left_at: Timestamp.fromMillis(Math.max(at.toMillis(), joined)),
        left_event_id: a.eventId,
      });
    }
    tx.set(eventRef, { at: now() });
  });
}

/** The room closed, so everyone still in it left (server only). Returns how many. */
export async function closeLessonPresence(lessonId_: string, at: string): Promise<number> {
  const open = await rows(
    col("live_presence").where("lesson_id", "==", lessonId_).where("left_at", "==", null),
  );
  const batch = db().batch();
  for (const o of open) {
    batch.update(ref("live_presence", String(o.id)), {
      left_at: Timestamp.fromMillis(Math.max(Date.parse(at), millis(o["joined_at"]) ?? 0)),
    });
  }
  await batch.commit();
  return open.length;
}

/**
 * One learner's attendance at one lesson from their presence rows (also used
 * by the weekly academic summary, P9-09). Each interval is clipped to the
 * lesson and overlaps are merged so time counts once.
 */
export function presenceStatus(start: number, end: number, mine: Row[]) {
  const spans = mine
    .map((p) => [
      Math.max(millis(p["joined_at"]) ?? 0, start),
      Math.min(millis(p["left_at"]) ?? Date.now(), end),
    ])
    .filter(([a, b]) => b! > a!)
    .sort((x, y) => x[0]! - y[0]! || x[1]! - y[1]!);
  const merged: number[][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0]! <= last[1]!) last[1] = Math.max(last[1]!, s[1]!);
    else merged.push([...s]);
  }
  const secs = merged.reduce((t, s) => t + (s[1]! - s[0]!) / 1000, 0);
  const first = mine.length
    ? Math.min(...mine.map((p) => millis(p["joined_at"]) ?? Infinity))
    : null;
  const status: "absent" | "partial" | "late" | "present" =
    merged.length === 0
      ? "absent"
      : secs / Math.max((end - start) / 1000, 1) < 0.5
        ? "partial"
        : first! > start + 5 * MINUTE
          ? "late"
          : "present";
  return { status, secs, merged, first };
}

const liveLessonAttendance: RpcHandler = async (ctx) => {
  const lesson = await liveLessonRow(ctx.args["p_lesson_id"]);
  if (!(await canSeeLesson(ctx, lesson))) return fail("LBR03", "Lesson not found");
  const id = String(lesson!.id);
  const start = millis(lesson!["starts_at"]) ?? 0;
  const end = millis(lesson!["ends_at"]) ?? 0;
  const presence = await rows(col("live_presence").where("lesson_id", "==", id));
  const chat = await rows(col("live_lesson_chat").where("lesson_id", "==", id));
  const members = await rows(
    col("class_memberships")
      .where("class_id", "==", lesson!["class_id"])
      .where("ended_on", "==", null),
  );
  const out = [];
  for (const m of members) {
    const le = await getRow("learners", String(m["learner_id"]));
    if (!le) continue;
    const uid = le["user_id"] as string | undefined;
    const mine = uid ? presence.filter((p) => p["user_id"] === uid) : [];
    const { status, secs, merged, first } = presenceStatus(start, end, mine);
    out.push({
      learner_id: le.id,
      name: learnerName(le),
      status,
      minutes: Math.round(secs / 60),
      first_joined_at: first === null ? null : new Date(first).toISOString(),
      reconnects: Math.max(merged.length - 1, 0),
      messages: chat.filter((c) => c["user_id"] === uid && c["kind"] === "chat").length,
      questions: chat.filter((c) => c["user_id"] === uid && c["kind"] === "question").length,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
};

// --- Whiteboard in the lesson (P5-10) -------------------------------------------------------------

const myBoardsForLesson: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const boards = (
    await rows(
      col("whiteboards")
        .where("institution_id", "==", lesson["institution_id"])
        .where("owner_user_id", "==", ctx.uid),
    )
  ).filter((b) => b["archived"] !== true);
  boards.sort((a, b) => (millis(b["updated_at"]) ?? 0) - (millis(a["updated_at"]) ?? 0));
  const out = [];
  for (const b of boards) {
    const pages = await rows(col("whiteboard_pages").where("board_id", "==", b.id));
    out.push({ id: b.id, title: b["title"], page_count: pages.length });
  }
  return out;
};

const setLiveBoard: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const boardId = str(ctx.args["p_board_id"]);
  if (boardId) {
    const b = await getRow("whiteboards", boardId);
    if (
      !b ||
      b["owner_user_id"] !== ctx.uid ||
      b["institution_id"] !== lesson["institution_id"] ||
      b["archived"] === true
    ) {
      return fail("LBR03", "Board not found");
    }
  }
  const batch = db().batch();
  batch.update(ref("live_lessons", String(lesson.id)), {
    board_id: boardId,
    board_position: 1,
    board_presenting: false,
    updated_at: now(),
  });
  const entryId = risingId();
  batch.create(ref("audit_log", String(entryId)), {
    id: entryId,
    occurred_at: now(),
    actor_user_id: ctx.uid,
    actor_role: "teacher",
    institution_id: lesson["institution_id"],
    action: "live_lesson.board",
    entity_type: "live_lesson",
    entity_id: String(lesson.id),
    before: null,
    after: { board_id: boardId },
    reason: null,
  });
  await batch.commit();
  return null;
};

const presentLiveBoard: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const wanted = Number.isInteger(ctx.args["p_position"])
    ? Number(ctx.args["p_position"])
    : Number(lesson["board_position"] ?? 1);
  const pages = lesson["board_id"]
    ? await rows(col("whiteboard_pages").where("board_id", "==", lesson["board_id"]))
    : [];
  if (!lesson["board_id"] || !pages.some((p) => Number(p["position"]) === wanted)) {
    return fail("LBRB5", "No such board page");
  }
  await ref("live_lessons", String(lesson.id)).update({
    board_presenting: ctx.args["p_presenting"] === true,
    board_position: wanted,
    updated_at: now(),
  });
  return null;
};

const liveBoardState: RpcHandler = async (ctx) => {
  const lesson = await liveLessonRow(ctx.args["p_lesson_id"]);
  if (!(await inLiveLesson(ctx, lesson))) return fail("LBRJ2", "You're not in this lesson");
  const host = await hostsLiveLesson(ctx, lesson);
  if (!lesson!["board_id"] || (lesson!["board_presenting"] !== true && !host)) return [];
  const b = await getRow("whiteboards", String(lesson!["board_id"]));
  if (!b) return [];
  const pages = await rows(col("whiteboard_pages").where("board_id", "==", b.id));
  const page = pages.find((p) => Number(p["position"]) === Number(lesson!["board_position"] ?? 1));
  if (!page) return [];
  return [
    {
      board_id: b.id,
      title: b["title"],
      presenting: lesson!["board_presenting"] === true,
      position: Number(lesson!["board_position"] ?? 1),
      page_id: page.id,
      items: page["items"] ?? [],
      version: page["version"] ?? 1,
      page_count: pages.length,
    },
  ];
};

// --- Recordings (P6-13) ---------------------------------------------------------------------------

const RETENTION_DAYS = 90;

const recordingAllowed = (lesson: Row) =>
  schoolPolicy(String(lesson["institution_id"]), "lesson_recording", false);

const beginLessonRecording: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const id = String(lesson.id);
  if (!(await recordingAllowed(lesson))) return fail("LBRR1", "Recording is off at this school");
  if (lesson["status"] !== "live" || (await activeRecording(id)))
    return fail("LBRR2", "Not possible now");
  // Learners already allowed to speak without consent must stop first.
  const speakers = (
    await rows(
      col("live_lesson_participants")
        .where("lesson_id", "==", id)
        .where("status", "==", "admitted"),
    )
  ).filter((p) => p["role"] === "learner" && p["can_speak"] === true);
  for (const p of speakers) {
    if (!(p["learner_id"] && (await hasRecordingConsent(String(p["learner_id"]))))) {
      return fail("LBRR3", "A speaker has not consented");
    }
  }
  const recordingId = newId();
  const path = `${String(lesson["institution_id"])}/${id}/${recordingId}.mp4`;
  await db().runTransaction(async (tx) => {
    // The one-active-recording rule: read first, so two starts at once can't both win.
    if (
      (
        await rows(
          col("live_recordings").where("lesson_id", "==", id).where("status", "==", "recording"),
          tx,
        )
      ).length > 0
    ) {
      return fail("LBRR2", "Not possible now");
    }
    tx.create(ref("live_recordings", recordingId), {
      id: recordingId,
      lesson_id: id,
      status: "recording",
      egress_id: null,
      file_path: path,
      started_at: now(),
      ended_at: null,
      duration_seconds: null,
      size_bytes: null,
      started_by: ctx.uid,
      retention_until: null,
      failure: null,
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: "teacher",
        institution_id: String(lesson["institution_id"]),
        action: "recording.start",
        entity_type: "live_lesson",
        entity_id: id,
        after: { recording: recordingId },
      },
      tx,
    );
  });
  return [{ recording_id: recordingId, file_path: path, room_name: lesson["room_name"] }];
};

const attachRecordingEgress: RpcHandler = async (ctx) => {
  const recordingId = trimmed(ctx.args["p_recording_id"]);
  const r = await getRow("live_recordings", recordingId);
  const lesson = r ? await liveLessonRow(r["lesson_id"]) : null;
  if (!r || !lesson || !(await hostsLiveLesson(ctx, lesson)))
    return fail("LBR03", "Recording not found");
  const failure = str(ctx.args["p_failure"]);
  if (r["status"] !== "recording") return null;
  await ref("live_recordings", recordingId).update(
    failure
      ? { status: "failed", failure: failure.slice(0, 300), ended_at: now() }
      : { egress_id: str(ctx.args["p_egress_id"]) },
  );
  return null;
};

const endLessonRecording: RpcHandler = async (ctx) => {
  const lesson = await requireHost(ctx, ctx.args["p_lesson_id"]);
  const id = String(lesson.id);
  let result: { recording_id: string; egress_id: string | null } | null = null;
  await db().runTransaction(async (tx) => {
    const [r] = await rows(
      col("live_recordings").where("lesson_id", "==", id).where("status", "==", "recording"),
      tx,
    );
    if (!r) return fail("LBRR2", "Not recording");
    tx.update(ref("live_recordings", String(r.id)), { status: "processing", ended_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: "teacher",
        institution_id: String(lesson["institution_id"]),
        action: "recording.stop",
        entity_type: "live_lesson",
        entity_id: id,
        after: { recording: r.id },
      },
      tx,
    );
    result = { recording_id: String(r.id), egress_id: (r["egress_id"] as string | null) ?? null };
  });
  return [result];
};

/** LiveKit says a recording ended (server only): ready with its size and length, or failed. */
export async function recordEgressEvent(a: {
  egressId: string;
  event: string;
  durationSeconds: number;
  sizeBytes: number;
  failure: string | null;
}): Promise<void> {
  if (a.event !== "ended") return;
  const [r] = await rows(col("live_recordings").where("egress_id", "==", a.egressId).limit(1));
  if (!r || !["recording", "processing"].includes(String(r["status"]))) return;
  const ok = !a.failure && a.sizeBytes > 0;
  await ref("live_recordings", String(r.id)).update({
    status: ok ? "ready" : "failed",
    ended_at: r["ended_at"] ?? now(),
    duration_seconds: a.durationSeconds,
    size_bytes: a.sizeBytes,
    failure: a.failure ? a.failure.slice(0, 300) : null,
    retention_until: ok ? Timestamp.fromMillis(Date.now() + RETENTION_DAYS * 86_400_000) : null,
  });
}

const liveRecordingActive: RpcHandler = async (ctx) => {
  const lesson = await liveLessonRow(ctx.args["p_lesson_id"]);
  if (!lesson || !((await inLiveLesson(ctx, lesson)) || (await hostsLiveLesson(ctx, lesson))))
    return [];
  const active = await activeRecording(String(lesson.id));
  return [
    {
      active: Boolean(active),
      since: active ? iso(active["started_at"]) : null,
      allowed: await recordingAllowed(lesson),
    },
  ];
};

/** The teacher, the school's admins, the platform and the learners in the class may watch. */
async function canWatchRecordings(ctx: RpcContext, lesson: Row): Promise<boolean> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  return (
    (await hostsLiveLesson(ctx, lesson)) ||
    (await isPlatformAdmin(ctx)) ||
    (await isSchoolAdmin(ctx, String(lesson["institution_id"]))) ||
    (await myLearnerInClass(ctx, String(lesson["class_id"]))) !== null
  );
}

const lessonRecordings: RpcHandler = async (ctx) => {
  const lesson = await liveLessonRow(ctx.args["p_lesson_id"]);
  if (!lesson || !(await canWatchRecordings(ctx, lesson)))
    return fail("LBRR4", "Recording not available");
  const seeAll = (await hostsLiveLesson(ctx, lesson)) || (await isPlatformAdmin(ctx));
  const list = (await rows(col("live_recordings").where("lesson_id", "==", lesson.id)))
    .filter((r) => r["status"] !== "deleted" && (r["status"] === "ready" || seeAll))
    .sort((a, b) => (millis(b["started_at"]) ?? 0) - (millis(a["started_at"]) ?? 0));
  return list.map((r) => ({
    id: r.id,
    status: r["status"],
    started_at: iso(r["started_at"]),
    duration_seconds: r["duration_seconds"] ?? null,
    retention_until: iso(r["retention_until"]),
    mine: r["started_by"] === ctx.uid,
  }));
};

/** The file to play, after the check; audited. The app server turns the path into a short-lived link. */
const recordingToPlay: RpcHandler = async (ctx) => {
  const r = await getRow("live_recordings", trimmed(ctx.args["p_recording_id"]));
  const lesson = r ? await liveLessonRow(r["lesson_id"]) : null;
  if (
    !r ||
    !lesson ||
    r["status"] !== "ready" ||
    (millis(r["retention_until"]) ?? 0) < Date.now() ||
    !(await canWatchRecordings(ctx, lesson))
  ) {
    return fail("LBRR4", "Recording not available");
  }
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: "self",
    institution_id: String(lesson["institution_id"]),
    action: "recording.view",
    entity_type: "live_recording",
    entity_id: String(r.id),
  });
  return r["file_path"];
};

/** Daily job: recordings past their retention are marked deleted; returns the files to remove. */
export async function purgeExpiredRecordings(): Promise<string[]> {
  const out: string[] = [];
  const cutoff = Date.now();
  for (const r of await rows(col("live_recordings").where("status", "in", ["ready", "failed"]))) {
    const until =
      millis(r["retention_until"]) ?? (millis(r["started_at"]) ?? 0) + RETENTION_DAYS * 86_400_000;
    if (until < cutoff) {
      await ref("live_recordings", String(r.id)).update({ status: "deleted" });
      if (r["file_path"]) out.push(String(r["file_path"]));
    }
  }
  return out;
}

export const LIVE_ROOM_HANDLERS: Record<string, RpcHandler> = {
  live_lesson_roster: liveLessonRoster,
  moderate_live_lesson: moderateLiveLesson,
  raise_hand: raiseHand,
  lower_hand: lowerHand,
  decline_hand: declineHand,
  my_hand: myHand,
  send_live_chat: sendLiveChat,
  live_chat_messages: liveChatMessages,
  answer_live_question: answerLiveQuestion,
  hide_live_chat: hideLiveChat,
  set_live_chat_enabled: setLiveChatEnabled,
  school_live_chat: schoolLiveChat,
  set_inroom_learners: setInroomLearners,
  live_lesson_inroom_learners: liveLessonInroomLearners,
  live_lesson_attendance: liveLessonAttendance,
  my_boards_for_lesson: myBoardsForLesson,
  set_live_board: setLiveBoard,
  present_live_board: presentLiveBoard,
  live_board_state: liveBoardState,
  begin_lesson_recording: beginLessonRecording,
  attach_recording_egress: attachRecordingEgress,
  end_lesson_recording: endLessonRecording,
  live_recording_active: liveRecordingActive,
  lesson_recordings: lessonRecordings,
  recording_to_play: recordingToPlay,
};
