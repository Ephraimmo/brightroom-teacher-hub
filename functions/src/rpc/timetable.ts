/**
 * Timetable and school calendar: db/pending/P4-06-timetable.sql (stage F3).
 *
 * Collections:
 *   timetable_slots/{id}                       recurring weekly lessons
 *   lesson_cancellations/{slot_id_on_date}     one lesson on one date called off
 *   calendar_events/{id}                       holidays, exams, events, meetings
 *   timetable_locks/{institution_id}           written by every save, so two
 *                                              saves at one school run one at a time
 *
 * Times are school-local wall-clock "HH:MM:SS"; reads return real instants
 * (ISO) worked out in the school's timezone.
 *
 * Clashes refused on save: the same class, the same teacher (at any school;
 * another school's lesson is reported without details) or the same room.
 * The lock covers one school; a teacher clash across two schools saved at the
 * same instant isn't serialised (Postgres used one advisory lock per school too).
 */
import type { Transaction } from "firebase-admin/firestore";

import {
  bool,
  blankNull,
  col,
  db,
  docId,
  getRow,
  isAccountActive,
  isPlatformAdmin,
  newId,
  now,
  ref,
  requireReason,
  rows,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { emailsOf } from "./accounts.js";
import { fail } from "./fail.js";
import { subjectRow } from "./learners.js";
import { dateArg, requireSchoolAdmin } from "./school-settings.js";
import { dayBefore } from "./teaching.js";
import { adminActorRole, isInstitutionMember, isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const KINDS = ["holiday", "exam", "event", "meeting"];
const DAY = 86_400_000;

// --- Dates and times -------------------------------------------------------------------------

/** "8:00", "08:00" or "08:00:00" → "08:00:00"; null if not a time. */
export function timeArg(v: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed(v));
  if (!m) return null;
  const [h, min, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (h > 23 || min > 59 || s > 59) return null;
  return [h, min, s].map((n) => String(n).padStart(2, "0")).join(":");
}
const seconds = (t: string) => {
  const [h, m, s] = t.split(":").map(Number);
  return h! * 3600 + m! * 60 + (s ?? 0);
};
const hhmm = (t: string) => t.slice(0, 5);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
/** ISO weekday: 1 = Monday ... 7 = Sunday. */
const isoWeekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;

/** Offset (ms) of a timezone from UTC at an instant. */
function tzOffset(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return (
    Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) -
    at
  );
}

/** A school-local date and wall-clock time as a real instant (ISO). */
export function zonedInstant(day: string, time: string, timeZone: string): string {
  const wall = Date.parse(`${day}T${time}Z`);
  let at = wall - tzOffset(wall, timeZone);
  at = wall - tzOffset(at, timeZone);
  return new Date(at).toISOString();
}

// --- Occurrences ---------------------------------------------------------------------------

interface Occurrence {
  slot: Row;
  on_date: string;
  starts_at: string;
  ends_at: string;
  cancelled: boolean;
  cancel_reason: string | null;
}

/** lesson_occurrences(): each date a slot happens between from and to. */
async function occurrences(slots: Row[], from: string, to: string): Promise<Occurrence[]> {
  const schools = new Map<string, { tz: string; holidays: Row[] }>();
  const years = new Map<string, Row[]>();
  const out: Occurrence[] = [];
  for (const s of slots) {
    const school = String(s["institution_id"]);
    if (!schools.has(school)) {
      const inst = await getRow("institutions", school);
      const holidays = (
        await rows(
          col("calendar_events")
            .where("institution_id", "==", school)
            .where("cancels_lessons", "==", true),
        )
      ).filter((e) => String(e["starts_on"]) <= to && String(e["ends_on"]) >= from);
      schools.set(school, { tz: String(inst?.["timezone"] ?? "Africa/Johannesburg"), holidays });
    }
    const yearId = String(s["academic_year_id"]);
    if (!years.has(yearId))
      years.set(yearId, await rows(col("terms").where("academic_year_id", "==", yearId)));
    const { tz, holidays } = schools.get(school)!;
    const terms = years.get(yearId)!;
    const first = from > String(s["starts_on"]) ? from : String(s["starts_on"]);
    const last = to < String(s["ends_on"]) ? to : String(s["ends_on"]);
    const cancels = new Map(
      (await rows(col("lesson_cancellations").where("slot_id", "==", s.id)))
        .filter((c) => String(c["on_date"]) >= first && String(c["on_date"]) <= last)
        .map((c) => [String(c["on_date"]), String(c["reason"])]),
    );
    for (let d = first; d <= last; d = addDays(d, 1)) {
      if (isoWeekday(d) !== Number(s["weekday"])) continue;
      if (
        terms.length > 0 &&
        !terms.some((t) => String(t["starts_on"]) <= d && String(t["ends_on"]) >= d)
      )
        continue;
      if (holidays.some((e) => String(e["starts_on"]) <= d && String(e["ends_on"]) >= d)) continue;
      out.push({
        slot: s,
        on_date: d,
        starts_at: zonedInstant(d, String(s["starts_at"]), tz),
        ends_at: zonedInstant(d, String(s["ends_at"]), tz),
        cancelled: cancels.has(d),
        cancel_reason: cancels.get(d) ?? null,
      });
    }
  }
  return out;
}

// --- Clashes -------------------------------------------------------------------------------

interface SlotInput {
  id: string | null;
  institution_id: string;
  class_id: string;
  membership_id: string;
  teacher_user: string;
  weekday: number;
  starts_at: string;
  ends_at: string;
  room: string | null;
  starts_on: string;
  ends_on: string;
}

async function describe(s: Row, tx: Transaction) {
  const c = await getRow("classes", String(s["class_id"]), tx);
  const sub = await subjectRow(String(s["subject_code"]), tx);
  return (
    `${c?.["name"] ?? "A class"} ${sub?.name ?? s["subject_code"]}, ` +
    `${hhmm(String(s["starts_at"]))}-${hhmm(String(s["ends_at"]))}` +
    (s["room"] ? ` in ${s["room"]}` : "")
  );
}

/** timetable_clash(): the first clash (class, then teacher, then room), or null. */
async function findClash(
  p: SlotInput,
  tx: Transaction,
): Promise<{ kind: string; detail: string } | null> {
  const overlapping = (
    await rows(col("timetable_slots").where("weekday", "==", p.weekday), tx)
  ).filter(
    (s) =>
      s.id !== p.id &&
      String(s["starts_at"]) < p.ends_at &&
      p.starts_at < String(s["ends_at"]) &&
      String(s["starts_on"]) <= p.ends_on &&
      p.starts_on <= String(s["ends_on"]) &&
      String(s["ends_on"]) >= String(s["starts_on"]),
  );
  const sameClass = overlapping.find((s) => s["class_id"] === p.class_id);
  if (sameClass) return { kind: "class", detail: await describe(sameClass, tx) };
  const sameTeacher = overlapping.find((s) => s["teacher_user"] === p.teacher_user);
  if (sameTeacher) {
    return {
      kind: "teacher",
      detail:
        sameTeacher["institution_id"] === p.institution_id
          ? await describe(sameTeacher, tx)
          : "a lesson at another school",
    };
  }
  if (p.room) {
    const room = p.room.toLowerCase();
    const sameRoom = overlapping.find(
      (s) =>
        s["institution_id"] === p.institution_id &&
        String(s["room"] ?? "")
          .trim()
          .toLowerCase() === room,
    );
    if (sameRoom) return { kind: "room", detail: await describe(sameRoom, tx) };
  }
  return null;
}

// --- Saving lessons ------------------------------------------------------------------------

const saveTimetableSlot: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const slotId = blankNull(ctx.args["p_slot_id"]);
  const classId = trimmed(ctx.args["p_class_id"]);
  const subject = trimmed(ctx.args["p_subject_code"]);
  const membershipId = trimmed(ctx.args["p_membership_id"]);
  const weekday = Number(ctx.args["p_weekday"]);
  const startsAt = timeArg(ctx.args["p_starts_at"]);
  const endsAt = timeArg(ctx.args["p_ends_at"]);
  const room = blankNull(ctx.args["p_room"]);

  return db().runTransaction(async (tx) => {
    const lock = ref("timetable_locks", institutionId);
    await tx.get(lock);
    const before = slotId ? await getRow("timetable_slots", slotId, tx) : null;
    if (slotId && (!before || before["institution_id"] !== institutionId))
      fail("LBR03", "Lesson not found");
    const cls = await getRow("classes", classId, tx);
    if (!cls || cls["institution_id"] !== institutionId) fail("LBR03", "Class not found");
    if (cls["status"] !== "active") fail("LBRT1", "Class is archived", "class");
    const year = await getRow("academic_years", String(cls["academic_year_id"]), tx);
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7)
      fail("LBRT1", "Invalid weekday", "weekday");
    if (!startsAt || !endsAt || endsAt <= startsAt) fail("LBRT1", "Invalid times", "times");
    const length = seconds(endsAt) - seconds(startsAt);
    if (length < 600 || length > 4 * 3600) fail("LBRT1", "Invalid times", "times");
    if (room && room.length > 40) fail("LBRT1", "Invalid room", "room");
    const from = dateArg(ctx.args["p_starts_on"]) ?? String(year?.["starts_on"] ?? "");
    const to = dateArg(ctx.args["p_ends_on"]) ?? String(year?.["ends_on"] ?? "");
    if (
      !year ||
      !from ||
      !to ||
      from < String(year["starts_on"]) ||
      to > String(year["ends_on"]) ||
      to < from
    ) {
      fail("LBRT1", "Dates must fall in the class's academic year", "dates");
    }
    const m = await getRow("institution_memberships", membershipId, tx);
    const assigned =
      m &&
      m["status"] === "active" &&
      m["institution_id"] === institutionId &&
      (
        await rows(
          col("teaching_assignments")
            .where("class_id", "==", classId)
            .where("subject_code", "==", subject)
            .where("membership_id", "==", membershipId),
          tx,
        )
      ).some(
        (a) =>
          String(a["starts_on"]) <= to && (a["ends_on"] == null || from <= String(a["ends_on"])),
      );
    if (!assigned || !m) fail("LBRT3", "Not assigned to teach this", "teacher");

    const input: SlotInput = {
      id: slotId,
      institution_id: institutionId,
      class_id: classId,
      membership_id: membershipId,
      teacher_user: String(m["user_id"]),
      weekday,
      starts_at: startsAt,
      ends_at: endsAt,
      room,
      starts_on: from,
      ends_on: to,
    };
    const clash = await findClash(input, tx);
    if (clash) fail("LBRT2", `Timetable clash: ${clash.detail}`, clash.kind);

    // All reads done: write.
    tx.set(lock, { institution_id: institutionId, at: now() });
    const id = slotId ?? newId();
    const fields = {
      academic_year_id: cls["academic_year_id"],
      class_id: classId,
      subject_code: subject,
      membership_id: membershipId,
      teacher_user: input.teacher_user,
      weekday,
      starts_at: startsAt,
      ends_at: endsAt,
      room,
      starts_on: from,
      ends_on: to,
      updated_at: now(),
    };
    if (slotId) tx.update(ref("timetable_slots", id), fields);
    else {
      tx.create(ref("timetable_slots", id), {
        id,
        institution_id: institutionId,
        ...fields,
        created_by: ctx.uid,
        created_at: now(),
      });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: slotId ? "timetable.update" : "timetable.add",
        entity_type: "timetable_slot",
        entity_id: id,
        before: before
          ? {
              weekday: before["weekday"],
              starts_at: before["starts_at"],
              ends_at: before["ends_at"],
              room: before["room"] ?? null,
              subject: before["subject_code"],
            }
          : null,
        after: { class_id: classId, subject, weekday, starts_at: startsAt, ends_at: endsAt, room },
      },
      tx,
    );
    return id;
  });
};

const endTimetableSlot: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_slot_id"]);
  const s0 = await getRow("timetable_slots", id);
  if (
    !s0 ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(s0["institution_id"]))))
  ) {
    fail("LBR03", "Lesson not found");
  }
  const actor = await adminActorRole(ctx, String(s0["institution_id"]));
  const fromArg = dateArg(ctx.args["p_from"]) ?? new Date().toISOString().slice(0, 10);
  await db().runTransaction(async (tx) => {
    const s = (await getRow("timetable_slots", id, tx))!;
    const start = String(s["starts_on"]);
    const last = dayBefore(fromArg > start ? fromArg : start);
    if (last >= String(s["ends_on"])) return;
    tx.update(ref("timetable_slots", id), { ends_on: last, updated_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: String(s["institution_id"]),
        action: "timetable.end",
        entity_type: "timetable_slot",
        entity_id: id,
        before: { ends_on: s["ends_on"] },
        after: { ends_on: last },
      },
      tx,
    );
  });
  return null;
};

// --- Cancelling one lesson -----------------------------------------------------------------

/** can_change_lesson(): the school's admins or the lesson's own teacher. Returns the actor role. */
async function lessonChanger(ctx: RpcContext, slot: Row | null): Promise<string | null> {
  if (!slot) return null;
  if (await isPlatformAdmin(ctx)) return "platform_admin";
  if (await isSchoolAdmin(ctx, String(slot["institution_id"]))) return "school_admin";
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  const m = await getRow("institution_memberships", String(slot["membership_id"]));
  if (!m || m["user_id"] !== ctx.uid || m["status"] !== "active") return null;
  const inst = await getRow("institutions", String(m["institution_id"]));
  return inst?.["status"] === "active" ? "teacher" : null;
}

const cancelLesson: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_slot_id"]);
  const slot = await getRow("timetable_slots", id);
  const actor = await lessonChanger(ctx, slot);
  if (!actor || !slot) return fail("LBR03", "Lesson not found");
  const reason = requireReason(ctx.args["p_reason"]);
  if (reason.length > 300) fail("LBRT1", "Reason too long", "reason");
  const on = dateArg(ctx.args["p_on"]);
  if (!on || (await occurrences([slot], on, on)).length === 0)
    fail("LBRT1", "No lesson on that date", "date");
  const doc = ref("lesson_cancellations", docId(id, on));
  const existing = await doc.get();
  if (existing.exists) await doc.update({ reason });
  else
    await doc.create({
      slot_id: id,
      on_date: on,
      reason,
      cancelled_by: ctx.uid,
      cancelled_at: now(),
    });
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: actor,
    institution_id: String(slot["institution_id"]),
    action: "lesson.cancel",
    entity_type: "timetable_slot",
    entity_id: id,
    after: { on },
    reason,
  });
  return null;
};

const restoreLesson: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_slot_id"]);
  const slot = await getRow("timetable_slots", id);
  const actor = await lessonChanger(ctx, slot);
  if (!actor || !slot) return fail("LBR03", "Lesson not found");
  const on = dateArg(ctx.args["p_on"]) ?? "";
  const doc = ref("lesson_cancellations", docId(id, on));
  if (!(await doc.get()).exists) return null;
  await doc.delete();
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: actor,
    institution_id: String(slot["institution_id"]),
    action: "lesson.restore",
    entity_type: "timetable_slot",
    entity_id: id,
    after: { on },
  });
  return null;
};

// --- Calendar events -------------------------------------------------------------------------

const saveCalendarEvent: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const eventId = blankNull(ctx.args["p_event_id"]);
  const title = trimmed(ctx.args["p_title"]);
  const kind = trimmed(ctx.args["p_kind"]);
  const from = dateArg(ctx.args["p_starts_on"]);
  const to = dateArg(ctx.args["p_ends_on"]) ?? from;
  const details = blankNull(ctx.args["p_details"]);
  const cancels = bool(ctx.args["p_cancels_lessons"], false);
  if (title.length < 2 || title.length > 120) fail("LBRT1", "Invalid title", "title");
  if (!KINDS.includes(kind)) fail("LBRT1", "Invalid kind", "kind");
  if (!from || !to || to < from || daysBetween(from, to) > 366)
    fail("LBRT1", "Invalid dates", "dates");
  if (details && details.length > 500) fail("LBRT1", "Details too long", "details");

  const fields = { title, kind, starts_on: from, ends_on: to, cancels_lessons: cancels, details };
  let id = eventId;
  if (eventId) {
    const e = await getRow("calendar_events", eventId);
    if (!e || e["institution_id"] !== institutionId) fail("LBR03", "Event not found");
    await ref("calendar_events", eventId).update(fields);
  } else {
    id = newId();
    await ref("calendar_events", id).create({
      id,
      institution_id: institutionId,
      ...fields,
      created_by: ctx.uid,
      created_at: now(),
    });
  }
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: actor,
    institution_id: institutionId,
    action: eventId ? "calendar.update" : "calendar.add",
    entity_type: "calendar_event",
    entity_id: id!,
    after: { title, kind, starts_on: from, ends_on: to, cancels_lessons: cancels },
  });
  return id;
};

const deleteCalendarEvent: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_event_id"]);
  const e = await getRow("calendar_events", id);
  if (
    !e ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(e["institution_id"]))))
  ) {
    return fail("LBR03", "Event not found");
  }
  const actor = await adminActorRole(ctx, String(e["institution_id"]));
  await ref("calendar_events", id).delete();
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: actor,
    institution_id: String(e["institution_id"]),
    action: "calendar.delete",
    entity_type: "calendar_event",
    entity_id: id,
    before: { title: e["title"], starts_on: e["starts_on"] },
  });
  return null;
};

// --- Reading -------------------------------------------------------------------------------

async function teacherNames(memberships: string[], emailFallback: "email" | "local") {
  const out = new Map<string, string>();
  const members = new Map<string, Row | null>();
  for (const id of new Set(memberships))
    members.set(id, await getRow("institution_memberships", id));
  const uids = [...members.values()].map((m) => String(m?.["user_id"] ?? ""));
  const emails = await emailsOf(uids);
  for (const [id, m] of members) {
    const uid = String(m?.["user_id"] ?? "");
    const p = uid ? await getRow("profiles", uid) : null;
    const email = emails.get(uid) ?? "";
    const fallback = emailFallback === "email" ? email : email.split("@")[0]!;
    out.set(id, String(p?.["full_name"] ?? "").trim() || fallback);
  }
  return out;
}

const schoolTimetable: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  const slots = (
    await rows(col("timetable_slots").where("institution_id", "==", institutionId))
  ).filter((s) => String(s["ends_on"]) >= String(s["starts_on"]));
  const names = await teacherNames(
    slots.map((s) => String(s["membership_id"])),
    "email",
  );
  const out = [];
  for (const s of slots) {
    const c = await getRow("classes", String(s["class_id"]));
    const sub = await subjectRow(String(s["subject_code"]));
    out.push({
      id: s.id,
      class_id: s["class_id"],
      class_name: c?.["name"] ?? "",
      grade_code: c?.["grade_code"] ?? null,
      subject_code: s["subject_code"],
      subject_name: sub?.name ?? s["subject_code"],
      membership_id: s["membership_id"],
      teacher_name: names.get(String(s["membership_id"])) ?? "",
      weekday: s["weekday"],
      starts_at: s["starts_at"],
      ends_at: s["ends_at"],
      room: s["room"] ?? null,
      starts_on: s["starts_on"],
      ends_on: s["ends_on"],
    });
  }
  return out.sort(
    (a, b) =>
      String(a.class_name).localeCompare(String(b.class_name)) ||
      Number(a.weekday) - Number(b.weekday) ||
      String(a.starts_at).localeCompare(String(b.starts_at)),
  );
};

interface Mine {
  slot: Row;
  rel: "teaching" | "learning" | "child";
  learner: Row | null;
  from: string | null;
  to: string | null;
}

/** Slots in classes a learner was in, limited to their time in the class. */
async function learnerSlots(learner: Row, rel: "learning" | "child", institutionId: string | null) {
  const out: Mine[] = [];
  let q = col("class_memberships").where("learner_id", "==", learner.id);
  if (institutionId) q = q.where("institution_id", "==", institutionId);
  for (const cm of await rows(q)) {
    for (const s of await rows(col("timetable_slots").where("class_id", "==", cm["class_id"]))) {
      out.push({
        slot: s,
        rel,
        learner,
        from: String(cm["started_on"]),
        to: (cm["ended_on"] as string | null) ?? null,
      });
    }
  }
  return out;
}

const myLessons: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return fail("42501", "Sign in first");
  const from = dateArg(ctx.args["p_from"]);
  const to = dateArg(ctx.args["p_to"]);
  if (!from || !to || to < from || daysBetween(from, to) > 62)
    fail("LBRT1", "Choose up to 62 days", "range");
  const activeSchool = async (id: string) =>
    (await getRow("institutions", id))?.["status"] === "active";

  const mine: Mine[] = [];
  for (const m of await rows(
    col("institution_memberships").where("user_id", "==", ctx.uid).where("status", "==", "active"),
  )) {
    if (!(await activeSchool(String(m["institution_id"])))) continue;
    for (const s of await rows(col("timetable_slots").where("membership_id", "==", m.id))) {
      mine.push({ slot: s, rel: "teaching", learner: null, from: null, to: null });
    }
  }
  for (const l of await rows(col("learners").where("user_id", "==", ctx.uid))) {
    for (const x of await learnerSlots(l, "learning", null)) {
      if (await activeSchool(String(x.slot["institution_id"]))) mine.push(x);
    }
  }
  for (const g of await rows(
    col("guardians").where("user_id", "==", ctx.uid).where("status", "==", "active"),
  )) {
    if (!(await activeSchool(String(g["institution_id"])))) continue;
    for (const link of await rows(col("learner_guardians").where("guardian_id", "==", g.id))) {
      const l = await getRow("learners", String(link["learner_id"]));
      if (l) mine.push(...(await learnerSlots(l, "child", String(g["institution_id"]))));
    }
  }

  const unique = new Map(mine.map((x) => [String(x.slot.id), x.slot]));
  const occ = await occurrences([...unique.values()], from, to);
  const names = await teacherNames(
    [...unique.values()].map((s) => String(s["membership_id"])),
    "local",
  );
  const cache = new Map<string, Row | null>();
  const cached = async (table: string, id: string) => {
    const key = `${table}/${id}`;
    if (!cache.has(key)) cache.set(key, await getRow(table, id));
    return cache.get(key) ?? null;
  };

  const out = [];
  for (const x of mine) {
    for (const o of occ.filter((o) => o.slot.id === x.slot.id)) {
      if ((x.from && o.on_date < x.from) || (x.to && o.on_date > x.to)) continue;
      const s = x.slot;
      const inst = await cached("institutions", String(s["institution_id"]));
      const c = await cached("classes", String(s["class_id"]));
      const sub = await subjectRow(String(s["subject_code"]));
      out.push({
        slot_id: s.id,
        on_date: o.on_date,
        starts_at: o.starts_at,
        ends_at: o.ends_at,
        relation: x.rel,
        learner_id: x.learner?.id ?? null,
        learner_name:
          x.rel === "child" && x.learner
            ? `${(x.learner["preferred_name"] as string | null) || x.learner["first_name"]} ${x.learner["last_name"]}`
            : null,
        institution_id: s["institution_id"],
        institution_name: inst?.["name"] ?? "",
        timezone: inst?.["timezone"] ?? "Africa/Johannesburg",
        class_id: s["class_id"],
        class_name: c?.["name"] ?? "",
        subject_code: s["subject_code"],
        subject_name: sub?.name ?? s["subject_code"],
        teacher_name: names.get(String(s["membership_id"])) ?? "",
        room: s["room"] ?? null,
        cancelled: o.cancelled,
        cancel_reason: o.cancel_reason,
      });
    }
  }
  return out.sort(
    (a, b) =>
      a.starts_at.localeCompare(b.starts_at) ||
      String(a.class_name).localeCompare(String(b.class_name)) ||
      String(a.learner_id ?? "").localeCompare(String(b.learner_id ?? "")),
  );
};

/** Schools whose calendar this person sees: staff, enrolled learner, or linked parent. */
async function mySchools(uid: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const m of await rows(
    col("institution_memberships").where("user_id", "==", uid).where("status", "==", "active"),
  )) {
    out.add(String(m["institution_id"]));
  }
  for (const l of await rows(col("learners").where("user_id", "==", uid))) {
    for (const e of await rows(
      col("enrolments").where("learner_id", "==", l.id).where("status", "==", "active"),
    )) {
      out.add(String(e["institution_id"]));
    }
  }
  for (const g of await rows(
    col("guardians").where("user_id", "==", uid).where("status", "==", "active"),
  )) {
    out.add(String(g["institution_id"]));
  }
  return out;
}

const eventRow = (e: Row) => ({
  id: e.id,
  title: e["title"],
  kind: e["kind"],
  starts_on: e["starts_on"],
  ends_on: e["ends_on"],
  cancels_lessons: e["cancels_lessons"] === true,
  details: e["details"] ?? null,
});
const byDateThenTitle = (
  a: { starts_on: unknown; title: unknown },
  b: { starts_on: unknown; title: unknown },
) =>
  String(a.starts_on).localeCompare(String(b.starts_on)) ||
  String(a.title).localeCompare(String(b.title));

const myCalendarEvents: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const from = dateArg(ctx.args["p_from"]) ?? "0000-01-01";
  const to = dateArg(ctx.args["p_to"]) ?? "9999-12-31";
  const out = [];
  for (const id of await mySchools(ctx.uid)) {
    const inst = await getRow("institutions", id);
    if (inst?.["status"] !== "active") continue;
    for (const e of await rows(col("calendar_events").where("institution_id", "==", id))) {
      if (String(e["starts_on"]) > to || String(e["ends_on"]) < from) continue;
      out.push({ ...eventRow(e), institution_id: id, institution_name: inst["name"] });
    }
  }
  return out.sort(byDateThenTitle);
};

const schoolCalendarEvents: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  if (!((await isPlatformAdmin(ctx)) || (await isInstitutionMember(ctx, id)))) {
    fail("42501", "Only this school's members can see its calendar");
  }
  return (await rows(col("calendar_events").where("institution_id", "==", id)))
    .map(eventRow)
    .sort(byDateThenTitle);
};

export const TIMETABLE_HANDLERS: Record<string, RpcHandler> = {
  save_timetable_slot: saveTimetableSlot,
  end_timetable_slot: endTimetableSlot,
  cancel_lesson: cancelLesson,
  restore_lesson: restoreLesson,
  save_calendar_event: saveCalendarEvent,
  delete_calendar_event: deleteCalendarEvent,
  school_timetable: schoolTimetable,
  my_lessons: myLessons,
  my_calendar_events: myCalendarEvents,
  school_calendar_events: schoolCalendarEvents,
};

/** For later stages (live lessons, attendance): occurrences of given slots. */
export { occurrences as lessonOccurrences };
