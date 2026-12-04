/**
 * Parent-teacher meetings: db/pending/P7-06-meetings.sql (stage F6).
 *
 * Collections:
 *   meeting_slots/{id}       booking_id holds the one live booking (null when open)
 *   meeting_bookings/{id}    keeps the slot's times, so a parent's overlaps can be checked
 *   meeting_locks/{user}     written by every slot added and booking made by that person
 *
 * "One live booking per slot" was a unique index; here booking sets the slot's
 * booking_id inside a transaction that first reads it, so two parents booking
 * at the same moment can't both succeed. The per-person lock documents do the
 * same for "no overlapping slots" (teacher) and "no overlapping bookings" (parent).
 */
import { Timestamp } from "firebase-admin/firestore";

import {
  col,
  db,
  getRow,
  isAccountActive,
  iso,
  millis,
  newId,
  now,
  ref,
  requireReason,
  rows,
  str,
  trimmed,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { membershipTeaches, personName, schoolPolicy } from "./messaging.js";
import { notifyQuietly } from "./notifications.js";
import type { RpcContext, RpcHandler } from "./types.js";

const MINUTE = 60_000;
const MODES = ["online", "in_person"];
const learnerName = (l: Row | null) =>
  l ? `${(l["preferred_name"] as string | null) || l["first_name"]} ${l["last_name"]}` : "";
const firstName = (l: Row | null) =>
  l ? (l["preferred_name"] as string | null) || String(l["first_name"]) : "";

/** my_teacher_membership(): my active teacher membership at an active school. */
async function myTeacherMembership(ctx: RpcContext, institutionId: string): Promise<Row | null> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  const inst = await getRow("institutions", institutionId);
  if (inst?.["status"] !== "active") return null;
  const [m] = await rows(
    col("institution_memberships")
      .where("institution_id", "==", institutionId)
      .where("user_id", "==", ctx.uid)
      .where("role", "==", "teacher")
      .where("status", "==", "active")
      .limit(1),
  );
  return m ?? null;
}

const notifyMeeting = (
  userId: string,
  title: string,
  body: string,
  link: string,
  slotId: string,
  school: string,
) =>
  notifyQuietly({
    userId,
    category: "messages",
    title,
    body,
    link,
    entityType: "meeting",
    entityId: slotId,
    institutionId: school,
  });

// --- Teachers offer slots ------------------------------------------------------------------------

const addMeetingSlot: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  const member = await myTeacherMembership(ctx, school);
  if (!member) return fail("42501", "Only teachers can offer meetings");
  const start = Date.parse(trimmed(ctx.args["p_starts_at"]));
  if (
    !Number.isFinite(start) ||
    start < Date.now() + 60 * MINUTE ||
    start > Date.now() + 120 * 24 * 60 * MINUTE
  ) {
    fail("LBRP1", "Invalid time", "time");
  }
  const minutes = Number(ctx.args["p_minutes"]);
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 60)
    fail("LBRP1", "Invalid length", "minutes");
  const mode = str(ctx.args["p_mode"]) ?? "";
  if (!MODES.includes(mode)) fail("LBRP1", "Invalid mode", "mode");
  const location = trimmed(ctx.args["p_location"]) || null;
  if (location && location.length > 120) fail("LBRP1", "Invalid location", "location");
  const end = start + minutes * MINUTE;
  const uid = ctx.uid!;
  const myMemberships = (
    await rows(col("institution_memberships").where("user_id", "==", uid))
  ).map((m) => String(m.id));

  const id = newId();
  await db().runTransaction(async (tx) => {
    await tx.get(ref("meeting_locks", uid));
    for (let i = 0; i < myMemberships.length; i += 30) {
      const mine = await rows(
        col("meeting_slots")
          .where("membership_id", "in", myMemberships.slice(i, i + 30))
          .where("cancelled_at", "==", null),
        tx,
      );
      if (
        mine.some((s) => (millis(s["starts_at"]) ?? 0) < end && start < (millis(s["ends_at"]) ?? 0))
      ) {
        fail("LBRP2", "You already have a slot then");
      }
    }
    tx.set(ref("meeting_locks", uid), { at: now() });
    tx.create(ref("meeting_slots", id), {
      id,
      institution_id: school,
      membership_id: member.id,
      teacher_user_id: uid,
      starts_at: Timestamp.fromMillis(start),
      ends_at: Timestamp.fromMillis(end),
      mode,
      location,
      created_at: now(),
      cancelled_at: null,
      booking_id: null,
    });
  });
  return id;
};

const cancelMeetingSlot: RpcHandler = async (ctx) => {
  const slotId = trimmed(ctx.args["p_slot_id"]);
  const s0 = slotId ? await getRow("meeting_slots", slotId) : null;
  const m = s0 ? await getRow("institution_memberships", String(s0["membership_id"])) : null;
  if (
    !s0 ||
    !m ||
    m["user_id"] !== ctx.uid ||
    s0["cancelled_at"] != null ||
    !(await isAccountActive(ctx.uid))
  ) {
    return fail("LBR03", "Slot not found");
  }
  const reason = requireReason(ctx.args["p_reason"]);
  const booking = await db().runTransaction(async (tx) => {
    const s = (await getRow("meeting_slots", slotId, tx))!;
    if (s["cancelled_at"] != null) return null;
    const b = s["booking_id"]
      ? await getRow("meeting_bookings", String(s["booking_id"]), tx)
      : null;
    tx.update(ref("meeting_slots", slotId), { cancelled_at: now(), booking_id: null });
    if (b && b["status"] === "booked") {
      tx.update(ref("meeting_bookings", String(b.id)), {
        status: "cancelled",
        cancelled_by: ctx.uid,
        cancelled_reason: reason,
        cancelled_at: now(),
      });
      return b;
    }
    return null;
  });
  if (booking) {
    await notifyMeeting(
      String(booking["parent_user_id"]),
      "Your meeting was cancelled",
      `${await personName(ctx.uid)} cancelled the meeting: ${reason}`,
      "/family/meetings",
      slotId,
      String(s0["institution_id"]),
    );
  }
  return null;
};

// --- Parents book ----------------------------------------------------------------------------------

/** My active parent records' children at a school: learner id → learner row. */
async function myChildrenAt(uid: string, school: string): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (const g of await rows(
    col("guardians")
      .where("user_id", "==", uid)
      .where("status", "==", "active")
      .where("institution_id", "==", school),
  )) {
    for (const link of await rows(col("learner_guardians").where("guardian_id", "==", g.id))) {
      const l = await getRow("learners", String(link["learner_id"]));
      if (l) out.set(String(l.id), l);
    }
  }
  return out;
}

const availableMeetings: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const schools = new Set(
    (
      await rows(col("guardians").where("user_id", "==", ctx.uid).where("status", "==", "active"))
    ).map((g) => String(g["institution_id"])),
  );
  const out = [];
  for (const school of schools) {
    const inst = await getRow("institutions", school);
    if (inst?.["status"] !== "active" || !(await schoolPolicy(school, "parent_messaging", true)))
      continue;
    const children = await myChildrenAt(ctx.uid, school);
    const open = (
      await rows(
        col("meeting_slots")
          .where("institution_id", "==", school)
          .where("cancelled_at", "==", null)
          .where("starts_at", ">", Timestamp.now()),
      )
    ).filter((s) => !s["booking_id"]);
    for (const s of open) {
      const m = await getRow("institution_memberships", String(s["membership_id"]));
      if (m?.["status"] !== "active") continue;
      for (const [lid, l] of children) {
        if (!(await membershipTeaches(String(s["membership_id"]), lid))) continue;
        out.push({
          slot_id: s.id,
          learner_id: lid,
          learner_name: learnerName(l),
          teacher_name: await personName(m["user_id"]),
          institution_name: inst["name"],
          starts_at: iso(s["starts_at"]),
          ends_at: iso(s["ends_at"]),
          mode: s["mode"],
          location: s["location"] ?? null,
          timezone: inst["timezone"] ?? "Africa/Johannesburg",
        });
      }
    }
  }
  return out.sort(
    (a, b) =>
      String(a.starts_at).localeCompare(String(b.starts_at)) ||
      a.learner_name.localeCompare(b.learner_name),
  );
};

const bookMeeting: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return fail("42501", "Sign in first");
  const uid = ctx.uid;
  const slotId = trimmed(ctx.args["p_slot_id"]);
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const note = trimmed(ctx.args["p_note"]) || null;
  if (note && note.length > 300) fail("LBRP1", "Note too long", "note");
  const s0 = slotId ? await getRow("meeting_slots", slotId) : null;
  if (!s0 || s0["cancelled_at"] != null || (millis(s0["starts_at"]) ?? 0) <= Date.now()) {
    return fail("LBRP5", "That meeting isn't open");
  }
  const school = String(s0["institution_id"]);
  if (
    !(await myChildrenAt(uid, school)).has(learnerId) ||
    !(await membershipTeaches(String(s0["membership_id"]), learnerId)) ||
    !(await schoolPolicy(school, "parent_messaging", true))
  ) {
    fail("LBRP5", "You can't book this meeting");
  }

  const id = newId();
  await db().runTransaction(async (tx) => {
    await tx.get(ref("meeting_locks", uid));
    const s = await getRow("meeting_slots", slotId, tx);
    if (!s || s["cancelled_at"] != null || (millis(s["starts_at"]) ?? 0) <= Date.now()) {
      fail("LBRP5", "That meeting isn't open");
    }
    if (s["booking_id"]) fail("LBRP3", "Already booked");
    const start = millis(s["starts_at"]) ?? 0;
    const end = millis(s["ends_at"]) ?? 0;
    const mine = await rows(
      col("meeting_bookings").where("parent_user_id", "==", uid).where("status", "==", "booked"),
      tx,
    );
    if (
      mine.some((b) => (millis(b["starts_at"]) ?? 0) < end && start < (millis(b["ends_at"]) ?? 0))
    ) {
      fail("LBRP4", "You already have a meeting then");
    }
    tx.set(ref("meeting_locks", uid), { at: now() });
    tx.update(ref("meeting_slots", slotId), { booking_id: id });
    tx.create(ref("meeting_bookings", id), {
      id,
      slot_id: slotId,
      institution_id: school,
      parent_user_id: uid,
      learner_id: learnerId,
      starts_at: s["starts_at"],
      ends_at: s["ends_at"],
      status: "booked",
      note,
      created_at: now(),
      cancelled_by: null,
      cancelled_reason: null,
      cancelled_at: null,
    });
  });
  const teacher = await getRow("institution_memberships", String(s0["membership_id"]));
  await notifyMeeting(
    String(teacher?.["user_id"] ?? ""),
    "New meeting booked",
    `${await personName(uid)} booked a meeting about ${firstName(await getRow("learners", learnerId))}.`,
    "/teach/meetings",
    slotId,
    school,
  );
  return id;
};

const cancelMeetingBooking: RpcHandler = async (ctx) => {
  const bookingId = trimmed(ctx.args["p_booking_id"]);
  const b0 = bookingId ? await getRow("meeting_bookings", bookingId) : null;
  if (
    !b0 ||
    b0["parent_user_id"] !== ctx.uid ||
    b0["status"] !== "booked" ||
    !(await isAccountActive(ctx.uid))
  ) {
    return fail("LBR03", "Booking not found");
  }
  const reason = requireReason(ctx.args["p_reason"]);
  const slotId = String(b0["slot_id"]);
  await db().runTransaction(async (tx) => {
    const b = await getRow("meeting_bookings", bookingId, tx);
    const s = await getRow("meeting_slots", slotId, tx);
    if (!b || b["status"] !== "booked") return;
    tx.update(ref("meeting_bookings", bookingId), {
      status: "cancelled",
      cancelled_by: ctx.uid,
      cancelled_reason: reason,
      cancelled_at: now(),
    });
    // The slot opens again.
    if (s && s["booking_id"] === bookingId)
      tx.update(ref("meeting_slots", slotId), { booking_id: null });
  });
  const s = await getRow("meeting_slots", slotId);
  const m = s ? await getRow("institution_memberships", String(s["membership_id"])) : null;
  if (m) {
    await notifyMeeting(
      String(m["user_id"]),
      "A meeting was cancelled",
      `${await personName(ctx.uid)} cancelled: ${reason}`,
      "/teach/meetings",
      slotId,
      String(s!["institution_id"]),
    );
  }
  return null;
};

// --- Lists --------------------------------------------------------------------------------------------

const myMeetingSlots: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const since = Timestamp.fromMillis(Date.now() - 24 * 60 * MINUTE);
  const out = [];
  for (const m of await rows(col("institution_memberships").where("user_id", "==", ctx.uid))) {
    const inst = await getRow("institutions", String(m["institution_id"]));
    for (const s of await rows(
      col("meeting_slots").where("membership_id", "==", m.id).where("ends_at", ">", since),
    )) {
      const b = s["booking_id"] ? await getRow("meeting_bookings", String(s["booking_id"])) : null;
      const live = b && b["status"] === "booked" ? b : null;
      out.push({
        slot_id: s.id,
        institution_name: inst?.["name"] ?? "",
        starts_at: iso(s["starts_at"]),
        ends_at: iso(s["ends_at"]),
        mode: s["mode"],
        location: s["location"] ?? null,
        timezone: inst?.["timezone"] ?? "Africa/Johannesburg",
        cancelled: s["cancelled_at"] != null,
        booking_id: live?.id ?? null,
        parent_name: live ? await personName(live["parent_user_id"]) : null,
        learner_name: live
          ? learnerName(await getRow("learners", String(live["learner_id"])))
          : null,
        note: live?.["note"] ?? null,
      });
    }
  }
  return out.sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
};

const myMeetings: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const since = Date.now() - 30 * 24 * 60 * MINUTE;
  const out = [];
  for (const b of await rows(col("meeting_bookings").where("parent_user_id", "==", ctx.uid))) {
    if ((millis(b["ends_at"]) ?? 0) <= since) continue;
    const s = await getRow("meeting_slots", String(b["slot_id"]));
    if (!s) continue;
    const m = await getRow("institution_memberships", String(s["membership_id"]));
    const inst = await getRow("institutions", String(s["institution_id"]));
    out.push({
      booking_id: b.id,
      slot_id: s.id,
      institution_name: inst?.["name"] ?? "",
      teacher_name: await personName(m?.["user_id"]),
      learner_name: learnerName(await getRow("learners", String(b["learner_id"]))),
      starts_at: iso(s["starts_at"]),
      ends_at: iso(s["ends_at"]),
      mode: s["mode"],
      location: s["location"] ?? null,
      timezone: inst?.["timezone"] ?? "Africa/Johannesburg",
      cancelled: b["status"] === "cancelled",
      cancelled_reason: b["cancelled_reason"] ?? null,
    });
  }
  return out.sort(
    (a, b) =>
      Number(a.cancelled) - Number(b.cancelled) ||
      String(a.starts_at).localeCompare(String(b.starts_at)),
  );
};

export const MEETING_HANDLERS: Record<string, RpcHandler> = {
  add_meeting_slot: addMeetingSlot,
  cancel_meeting_slot: cancelMeetingSlot,
  available_meetings: availableMeetings,
  book_meeting: bookMeeting,
  cancel_meeting_booking: cancelMeetingBooking,
  my_meeting_slots: myMeetingSlots,
  my_meetings: myMeetings,
};
