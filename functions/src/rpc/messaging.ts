/**
 * Class announcements and messaging: db/pending/P7-05-messaging.sql (stage F6).
 *
 * Collections:
 *   class_announcements/{id}
 *   conversations/{membership_otherUser_learner}  one per teacher, person and learner;
 *                                                 participants = [teacher, other] for queries
 *   messages/{id}
 *   conversation_reads/{conversation_user}
 *   message_reports/{id}                          also keeps institution_id
 *
 * Rules (docs/plan/03-permissions.md): conversations are only teacher-parent or
 * teacher-learner, about a learner the teacher teaches today; schools switch
 * parent messages (on by default) and learner messages (off by default); no
 * contact details in messages with learners; 30 messages per 10 minutes.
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
import { notifyQuietly, roleRecipients } from "./notifications.js";
import { requireSchoolAdmin, schoolToday } from "./school-settings.js";
import { adminActorRole, isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const MINUTE = 60_000;
const AUDIENCES = ["learners", "parents", "both"];

const isCurrent = (ta: Row, today = schoolToday()) =>
  String(ta["starts_on"]) <= today && (ta["ends_on"] == null || String(ta["ends_on"]) >= today);
const learnerName = (l: Row | null) =>
  l ? `${(l["preferred_name"] as string | null) || l["first_name"]} ${l["last_name"]}` : "";

/** person_name(): display name, else full name; never an email or phone. */
export async function personName(uid: unknown): Promise<string> {
  const p = typeof uid === "string" && uid ? await getRow("profiles", uid) : null;
  return (
    String(p?.["display_name"] ?? "").trim() ||
    String(p?.["full_name"] ?? "").trim() ||
    "LearnBridge user"
  );
}

/** school_policy() for parent_messaging / learner_messaging. */
export async function schoolPolicy(
  institutionId: string,
  key: string,
  fallback: boolean,
): Promise<boolean> {
  const inst = await getRow("institutions", institutionId);
  const policies = (inst?.["settings"] as { policies?: Record<string, unknown> } | undefined)
    ?.policies;
  const v = policies?.[key];
  return typeof v === "boolean" ? v : fallback;
}

/** membership_teaches(): this staff membership teaches this learner today. */
export async function membershipTeaches(membershipId: string, learnerId: string): Promise<boolean> {
  const m = await getRow("institution_memberships", membershipId);
  if (!m || m["status"] !== "active" || !(await isAccountActive(String(m["user_id"]))))
    return false;
  const inst = await getRow("institutions", String(m["institution_id"]));
  if (inst?.["status"] !== "active") return false;
  const classes = new Set(
    (
      await rows(
        col("class_memberships").where("learner_id", "==", learnerId).where("ended_on", "==", null),
      )
    ).map((x) => String(x["class_id"])),
  );
  const today = schoolToday();
  return (await rows(col("teaching_assignments").where("membership_id", "==", membershipId))).some(
    (ta) => classes.has(String(ta["class_id"])) && isCurrent(ta, today),
  );
}

/** conversation_kind(): 'parent', 'learner' or null when they may not talk about this learner now. */
async function conversationKind(
  membershipId: string,
  otherUser: string,
  learnerId: string,
): Promise<"parent" | "learner" | null> {
  if (!(await membershipTeaches(membershipId, learnerId)) || !(await isAccountActive(otherUser)))
    return null;
  const m = (await getRow("institution_memberships", membershipId))!;
  const school = String(m["institution_id"]);
  for (const link of await rows(col("learner_guardians").where("learner_id", "==", learnerId))) {
    const g = await getRow("guardians", String(link["guardian_id"]));
    if (
      g &&
      g["user_id"] === otherUser &&
      g["status"] === "active" &&
      g["institution_id"] === school
    ) {
      if (await schoolPolicy(school, "parent_messaging", true)) return "parent";
    }
  }
  const l = await getRow("learners", learnerId);
  if (l?.["user_id"] === otherUser && (await schoolPolicy(school, "learner_messaging", false)))
    return "learner";
  return null;
}

/** teaches_class(): one of the class's current teachers. */
async function teachesClass(ctx: RpcContext, classId: string): Promise<boolean> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  const today = schoolToday();
  for (const ta of await rows(col("teaching_assignments").where("class_id", "==", classId))) {
    if (!isCurrent(ta, today)) continue;
    const m = await getRow("institution_memberships", String(ta["membership_id"]));
    if (!m || m["user_id"] !== ctx.uid || m["status"] !== "active") continue;
    const inst = await getRow("institutions", String(ta["institution_id"]));
    if (inst?.["status"] === "active") return true;
  }
  return false;
}

const currentMembers = (classId: unknown) =>
  rows(col("class_memberships").where("class_id", "==", classId).where("ended_on", "==", null));

// --- Class announcements -------------------------------------------------------------------------

const postClassAnnouncement: RpcHandler = async (ctx) => {
  const classId = trimmed(ctx.args["p_class_id"]);
  const c = classId ? await getRow("classes", classId) : null;
  if (!c) return fail("LBR03", "Class not found");
  const school = String(c["institution_id"]);
  let actor: string;
  if (await teachesClass(ctx, classId)) actor = "teacher";
  else if ((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, school))) {
    actor = await adminActorRole(ctx, school);
  } else return fail("LBR03", "Class not found");
  const title = trimmed(ctx.args["p_title"]);
  const body = trimmed(ctx.args["p_body"]);
  const audience = str(ctx.args["p_audience"]) ?? "";
  if (title.length < 3 || title.length > 120) fail("LBRM1", "Invalid title", "title");
  if (body.length < 1 || body.length > 2000) fail("LBRM1", "Invalid message", "body");
  if (!AUDIENCES.includes(audience)) fail("LBRM1", "Invalid audience", "audience");

  const id = newId();
  await ref("class_announcements", id).create({
    id,
    institution_id: school,
    class_id: classId,
    author_user_id: ctx.uid,
    title,
    body,
    audience,
    created_at: now(),
    removed_at: null,
    removed_by: null,
    removed_reason: null,
  });
  const people = new Set<string>();
  for (const cm of await currentMembers(classId)) {
    const l = await getRow("learners", String(cm["learner_id"]));
    if (audience !== "parents" && l?.["user_id"]) people.add(String(l["user_id"]));
    if (audience !== "learners") {
      for (const link of await rows(
        col("learner_guardians").where("learner_id", "==", cm["learner_id"]),
      )) {
        const g = await getRow("guardians", String(link["guardian_id"]));
        if (g?.["user_id"] && g["status"] === "active" && g["institution_id"] === school) {
          people.add(String(g["user_id"]));
        }
      }
    }
  }
  let count = 0;
  for (const uid of people) {
    if (uid === ctx.uid || !(await isAccountActive(uid))) continue;
    await notifyQuietly({
      userId: uid,
      category: "announcements",
      title: `${c["name"]}: ${title}`,
      body,
      entityType: "class_announcement",
      entityId: id,
      institutionId: school,
      audience: ["learner", "parent"],
    });
    count++;
  }
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: actor,
    institution_id: school,
    action: "announcement.post",
    entity_type: "class",
    entity_id: classId,
    after: { announcement: id, audience, recipients: count },
  });
  return [{ announcement_id: id, recipient_count: count }];
};

const myClassAnnouncements: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const uid = ctx.uid;
  // class id → what I may see there
  const seen = new Map<string, { teacher: boolean; learner: boolean; parent: boolean }>();
  const mark = (classId: string, k: "teacher" | "learner" | "parent") => {
    const e = seen.get(classId) ?? { teacher: false, learner: false, parent: false };
    e[k] = true;
    seen.set(classId, e);
  };
  const today = schoolToday();
  for (const m of await rows(
    col("institution_memberships").where("user_id", "==", uid).where("status", "==", "active"),
  )) {
    for (const ta of await rows(col("teaching_assignments").where("membership_id", "==", m.id))) {
      if (isCurrent(ta, today)) mark(String(ta["class_id"]), "teacher");
    }
  }
  for (const l of await rows(col("learners").where("user_id", "==", uid))) {
    for (const cm of await rows(
      col("class_memberships").where("learner_id", "==", l.id).where("ended_on", "==", null),
    )) {
      mark(String(cm["class_id"]), "learner");
    }
  }
  for (const g of await rows(
    col("guardians").where("user_id", "==", uid).where("status", "==", "active"),
  )) {
    for (const link of await rows(col("learner_guardians").where("guardian_id", "==", g.id))) {
      for (const cm of await rows(
        col("class_memberships")
          .where("learner_id", "==", link["learner_id"])
          .where("ended_on", "==", null),
      )) {
        mark(String(cm["class_id"]), "parent");
      }
    }
  }
  const since = Timestamp.fromMillis(Date.now() - 90 * 24 * 60 * MINUTE);
  const out = [];
  for (const [classId, who] of seen) {
    const c = await getRow("classes", classId);
    const inst = c ? await getRow("institutions", String(c["institution_id"])) : null;
    if (!c || inst?.["status"] !== "active") continue;
    for (const a of await rows(
      col("class_announcements").where("class_id", "==", classId).where("created_at", ">", since),
    )) {
      if (a["removed_at"] != null) continue;
      const aud = String(a["audience"]);
      const ok =
        who.teacher ||
        (who.learner && (aud === "learners" || aud === "both")) ||
        (who.parent && (aud === "parents" || aud === "both"));
      if (!ok) continue;
      out.push({
        id: a.id,
        class_id: classId,
        class_name: c["name"],
        institution_name: inst["name"],
        author_name: await personName(a["author_user_id"]),
        title: a["title"],
        body: a["body"],
        audience: aud,
        created_at: iso(a["created_at"]),
        mine: a["author_user_id"] === uid,
      });
    }
  }
  return out.sort((x, y) => String(y.created_at).localeCompare(String(x.created_at))).slice(0, 100);
};

const removeClassAnnouncement: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_id"]);
  const a = id ? await getRow("class_announcements", id) : null;
  if (!a || a["removed_at"] != null) return fail("LBR03", "Announcement not found");
  const school = String(a["institution_id"]);
  const author =
    a["author_user_id"] === ctx.uid && ctx.uid !== null && (await isAccountActive(ctx.uid));
  if (!(author || (await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, school)))) {
    fail("LBR03", "Announcement not found");
  }
  const reason = requireReason(ctx.args["p_reason"]);
  await ref("class_announcements", id).update({
    removed_at: now(),
    removed_by: ctx.uid,
    removed_reason: reason,
  });
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: author ? "teacher" : await adminActorRole(ctx, school),
    institution_id: school,
    action: "announcement.remove",
    entity_type: "class_announcement",
    entity_id: id,
    reason,
  });
  return null;
};

// --- Conversations ---------------------------------------------------------------------------------

type Pair = { learner: string; membership: string; other: string };

const messageContacts: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const uid = ctx.uid;
  const pairs = new Map<string, Pair>();
  const add = (p: Pair) => pairs.set(`${p.learner}|${p.membership}|${p.other}`, p);

  // I teach: parents of my learners, and my learners themselves.
  for (const m of await rows(col("institution_memberships").where("user_id", "==", uid))) {
    for (const ta of await rows(col("teaching_assignments").where("membership_id", "==", m.id))) {
      for (const cm of await currentMembers(ta["class_id"])) {
        const lid = String(cm["learner_id"]);
        for (const link of await rows(col("learner_guardians").where("learner_id", "==", lid))) {
          const g = await getRow("guardians", String(link["guardian_id"]));
          if (g?.["user_id"])
            add({ learner: lid, membership: String(m.id), other: String(g["user_id"]) });
        }
        const l = await getRow("learners", lid);
        if (l?.["user_id"])
          add({ learner: lid, membership: String(m.id), other: String(l["user_id"]) });
      }
    }
  }
  const teachersOf = async (learnerId: string) => {
    const out: string[] = [];
    for (const cm of await rows(
      col("class_memberships").where("learner_id", "==", learnerId).where("ended_on", "==", null),
    )) {
      for (const ta of await rows(
        col("teaching_assignments").where("class_id", "==", cm["class_id"]),
      )) {
        out.push(String(ta["membership_id"]));
      }
    }
    return out;
  };
  // I'm a parent: my children's teachers.
  for (const g of await rows(col("guardians").where("user_id", "==", uid))) {
    for (const link of await rows(col("learner_guardians").where("guardian_id", "==", g.id))) {
      const lid = String(link["learner_id"]);
      for (const mid of await teachersOf(lid)) add({ learner: lid, membership: mid, other: uid });
    }
  }
  // I'm a learner: my teachers.
  for (const l of await rows(col("learners").where("user_id", "==", uid))) {
    for (const mid of await teachersOf(String(l.id)))
      add({ learner: String(l.id), membership: mid, other: uid });
  }

  const out = [];
  for (const p of pairs.values()) {
    const kind = await conversationKind(p.membership, p.other, p.learner);
    if (!kind) continue;
    const l = await getRow("learners", p.learner);
    const m = await getRow("institution_memberships", p.membership);
    const inst = m ? await getRow("institutions", String(m["institution_id"])) : null;
    out.push({
      learner_id: p.learner,
      learner_name: learnerName(l),
      teacher_membership_id: p.membership,
      teacher_name: await personName(m?.["user_id"]),
      other_user_id: p.other,
      other_name: await personName(p.other),
      kind,
      institution_name: inst?.["name"] ?? "",
    });
  }
  return out.sort(
    (a, b) =>
      a.learner_name.localeCompare(b.learner_name) ||
      a.teacher_name.localeCompare(b.teacher_name) ||
      a.other_name.localeCompare(b.other_name),
  );
};

const startConversation: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const membershipId = trimmed(ctx.args["p_teacher_membership_id"]);
  const other = trimmed(ctx.args["p_other_user_id"]);
  const m = membershipId ? await getRow("institution_memberships", membershipId) : null;
  if (!m || !ctx.uid || (ctx.uid !== m["user_id"] && ctx.uid !== other)) {
    return fail("LBRM2", "Messaging isn't allowed here");
  }
  const kind = await conversationKind(membershipId, other, learnerId);
  if (!kind || !(await isAccountActive(ctx.uid)))
    return fail("LBRM2", "Messaging isn't allowed here");
  const id = docId(membershipId, other, learnerId);
  await db().runTransaction(async (tx) => {
    const c = await getRow("conversations", id, tx);
    if (c) tx.update(ref("conversations", id), { kind });
    else {
      tx.create(ref("conversations", id), {
        id,
        institution_id: m["institution_id"],
        learner_id: learnerId,
        teacher_membership_id: membershipId,
        teacher_user_id: m["user_id"],
        other_user_id: other,
        participants: [m["user_id"], other],
        kind,
        created_by: ctx.uid,
        created_at: now(),
        last_message_at: null,
      });
    }
  });
  return id;
};

/** in_conversation(): the conversation, if the caller is one of its two people. */
async function myConversation(ctx: RpcContext, id: string): Promise<Row | null> {
  if (!ctx.uid || !id || !(await isAccountActive(ctx.uid))) return null;
  const c = await getRow("conversations", id);
  if (!c) return null;
  const m = await getRow("institution_memberships", String(c["teacher_membership_id"]));
  return ctx.uid === m?.["user_id"] || ctx.uid === c["other_user_id"] ? c : null;
}

const lastReadOf = async (conversationId: string, uid: string) =>
  (await getRow("conversation_reads", docId(conversationId, uid)))?.["last_read_at"] ?? null;

const myConversations: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const uid = ctx.uid;
  const out = [];
  for (const c of await rows(col("conversations").where("participants", "array-contains", uid))) {
    const m = await getRow("institution_memberships", String(c["teacher_membership_id"]));
    const teacherUid = String(m?.["user_id"] ?? "");
    if (uid !== teacherUid && uid !== c["other_user_id"]) continue;
    const inst = await getRow("institutions", String(c["institution_id"]));
    const l = await getRow("learners", String(c["learner_id"]));
    const last = (
      await rows(
        col("messages").where("conversation_id", "==", c.id).orderBy("created_at", "desc").limit(1),
      )
    )[0];
    const read = await lastReadOf(String(c.id), uid);
    let q = col("messages").where("conversation_id", "==", c.id);
    if (read) q = q.where("created_at", ">", read);
    const unread = (await rows(q)).filter((x) => x["sender_user_id"] !== uid).length;
    out.push({
      id: c.id,
      institution_name: inst?.["name"] ?? "",
      learner_id: c["learner_id"],
      learner_name: learnerName(l),
      kind: c["kind"],
      with_name: await personName(uid === teacherUid ? c["other_user_id"] : teacherUid),
      i_am_teacher: uid === teacherUid,
      last_message_at: iso(c["last_message_at"]),
      last_message: last
        ? last["hidden_at"] == null
          ? String(last["body"]).slice(0, 120)
          : "Message removed by the school"
        : null,
      unread_count: unread,
      can_send:
        (await conversationKind(
          String(c["teacher_membership_id"]),
          String(c["other_user_id"]),
          String(c["learner_id"]),
        )) !== null,
      _sort: iso(c["last_message_at"]) ?? iso(c["created_at"]) ?? "",
    });
  }
  return out.sort((a, b) => b._sort.localeCompare(a._sort)).map(({ _sort, ...rest }) => rest);
};

const conversationMessages: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_conversation_id"]);
  const c = id ? await getRow("conversations", id) : null;
  if (!c) return fail("LBR03", "Conversation not found");
  let admin = false;
  if (!(await myConversation(ctx, id))) {
    const school = String(c["institution_id"]);
    if ((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, school))) {
      admin = true;
      await writeAudit({
        actor_user_id: ctx.uid,
        actor_role: await adminActorRole(ctx, school),
        institution_id: school,
        action: "conversation.view",
        entity_type: "conversation",
        entity_id: id,
      });
    } else return fail("LBR03", "Conversation not found");
  }
  const list = await rows(col("messages").where("conversation_id", "==", id).orderBy("created_at"));
  const names = new Map<string, string>();
  const out = [];
  for (const x of list) {
    const sender = String(x["sender_user_id"]);
    if (!names.has(sender)) names.set(sender, await personName(sender));
    out.push({
      id: x.id,
      sender_name: names.get(sender),
      mine: sender === ctx.uid,
      body: x["hidden_at"] == null || admin ? x["body"] : null,
      created_at: iso(x["created_at"]),
      hidden: x["hidden_at"] != null,
      hidden_reason: x["hidden_reason"] ?? null,
    });
  }
  return out;
};

/** has_contact_details(): emails, links or phone numbers. */
export const hasContactDetails = (text: string) =>
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text) ||
  /(https?:\/\/|www\.)/i.test(text) ||
  /\+?[0-9]{9,}/.test(text.replace(/[\s().-]/g, ""));

const sendMessage: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_conversation_id"]);
  const c = await myConversation(ctx, id);
  if (!c) return fail("LBR03", "Conversation not found");
  const uid = ctx.uid!;
  const body = trimmed(ctx.args["p_body"]);
  if (body.length < 1 || body.length > 2000) fail("LBRM1", "Invalid message", "body");
  const membership = String(c["teacher_membership_id"]);
  if (!(await conversationKind(membership, String(c["other_user_id"]), String(c["learner_id"])))) {
    fail("LBRM2", "Messaging isn't allowed here any more");
  }
  if (c["kind"] === "learner" && hasContactDetails(body)) {
    fail("LBRM3", "No contact details with learners", "body");
  }
  const recent = await col("messages")
    .where("sender_user_id", "==", uid)
    .where("created_at", ">", Timestamp.fromMillis(Date.now() - 10 * MINUTE))
    .count()
    .get();
  if (recent.data().count >= 30) fail("LBRM4", "Too many messages");

  const messageId = newId();
  const batch = db().batch();
  batch.create(ref("messages", messageId), {
    id: messageId,
    conversation_id: id,
    institution_id: c["institution_id"],
    sender_user_id: uid,
    body,
    created_at: now(),
    hidden_at: null,
    hidden_by: null,
    hidden_reason: null,
  });
  batch.update(ref("conversations", id), { last_message_at: now() });
  batch.set(ref("conversation_reads", docId(id, uid)), {
    conversation_id: id,
    user_id: uid,
    last_read_at: now(),
  });
  await batch.commit();

  const m = await getRow("institution_memberships", membership);
  const teacher = String(m?.["user_id"] ?? "");
  const to = uid === teacher ? String(c["other_user_id"]) : teacher;
  const path =
    to === teacher
      ? "/teach/messages"
      : c["kind"] === "learner"
        ? "/learn/messages"
        : "/family/messages";
  await notifyQuietly({
    userId: to,
    category: "messages",
    title: `New message from ${await personName(uid)}`,
    body: body.slice(0, 200),
    link: path,
    entityType: "conversation",
    entityId: id,
    institutionId: String(c["institution_id"]),
  });
  return messageId;
};

const markConversationRead: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_conversation_id"]);
  if (!(await myConversation(ctx, id))) return fail("LBR03", "Conversation not found");
  await ref("conversation_reads", docId(id, ctx.uid!)).set({
    conversation_id: id,
    user_id: ctx.uid,
    last_read_at: now(),
  });
  return null;
};

// --- Reporting and safeguarding ----------------------------------------------------------------------

const reportMessage: RpcHandler = async (ctx) => {
  const messageId = trimmed(ctx.args["p_message_id"]);
  const msg = messageId ? await getRow("messages", messageId) : null;
  const c = msg ? await myConversation(ctx, String(msg["conversation_id"])) : null;
  if (!msg || !c || msg["sender_user_id"] === ctx.uid) return fail("LBR03", "Message not found");
  const reason = requireReason(ctx.args["p_reason"]);
  if (reason.length > 500) fail("LBRM1", "Reason too long", "reason");
  const school = String(c["institution_id"]);
  const id = newId();
  await ref("message_reports", id).create({
    id,
    message_id: messageId,
    conversation_id: c.id,
    institution_id: school,
    reported_by: ctx.uid,
    reason,
    created_at: now(),
    status: "open",
    resolved_by: null,
    resolved_at: null,
    note: null,
  });
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: "self",
    institution_id: school,
    action: "message.report",
    entity_type: "message",
    entity_id: messageId,
    reason,
  });
  for (const admin of await roleRecipients(["school_admin"], school)) {
    await notifyQuietly({
      userId: admin,
      category: "school",
      title: "A message was reported",
      body: "Someone reported a message. Review it under Safeguarding.",
      link: "/school/safeguarding",
      entityType: "message_report",
      entityId: id,
      institutionId: school,
      audience: ["school_admin"],
    });
  }
  return id;
};

const schoolMessageReports: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, school);
  const out = [];
  for (const r of await rows(col("message_reports").where("institution_id", "==", school))) {
    const x = await getRow("messages", String(r["message_id"]));
    const c = await getRow("conversations", String(r["conversation_id"]));
    if (!x || !c) continue;
    const m = await getRow("institution_memberships", String(c["teacher_membership_id"]));
    out.push({
      id: r.id,
      message_id: x.id,
      conversation_id: c.id,
      reason: r["reason"],
      status: r["status"],
      created_at: iso(r["created_at"]),
      reported_by_name: await personName(r["reported_by"]),
      sender_name: await personName(x["sender_user_id"]),
      message_body: x["body"],
      message_hidden: x["hidden_at"] != null,
      learner_name: learnerName(await getRow("learners", String(c["learner_id"]))),
      teacher_name: await personName(m?.["user_id"]),
      other_name: await personName(c["other_user_id"]),
      kind: c["kind"],
      note: r["note"] ?? null,
    });
  }
  return out.sort(
    (a, b) =>
      Number(b.status === "open") - Number(a.status === "open") ||
      String(b.created_at).localeCompare(String(a.created_at)),
  );
};

const resolveMessageReport: RpcHandler = async (ctx) => {
  const r = await getRow("message_reports", trimmed(ctx.args["p_report_id"]));
  const school = String(r?.["institution_id"] ?? "");
  if (!r || !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, school)))) {
    return fail("LBR03", "Report not found");
  }
  const action = str(ctx.args["p_action"]);
  if (action !== "dismiss" && action !== "remove") return fail("LBRM1", "Invalid action", "action");
  const note = requireReason(ctx.args["p_note"]);
  const messageId = String(r["message_id"]);
  const batch = db().batch();
  for (const open of await rows(
    col("message_reports").where("message_id", "==", messageId).where("status", "==", "open"),
  )) {
    batch.update(ref("message_reports", String(open.id)), {
      status: action === "remove" ? "removed" : "dismissed",
      resolved_by: ctx.uid,
      resolved_at: now(),
      note,
    });
  }
  if (action === "remove") {
    const x = await getRow("messages", messageId);
    if (x && x["hidden_at"] == null) {
      batch.update(ref("messages", messageId), {
        hidden_at: now(),
        hidden_by: ctx.uid,
        hidden_reason: note,
      });
    }
  }
  await batch.commit();
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: await adminActorRole(ctx, school),
    institution_id: school,
    action: `message.${action}`,
    entity_type: "message",
    entity_id: messageId,
    after: { report: r.id },
    reason: note,
  });
  return null;
};

export const MESSAGING_HANDLERS: Record<string, RpcHandler> = {
  post_class_announcement: postClassAnnouncement,
  my_class_announcements: myClassAnnouncements,
  remove_class_announcement: removeClassAnnouncement,
  message_contacts: messageContacts,
  start_conversation: startConversation,
  my_conversations: myConversations,
  conversation_messages: conversationMessages,
  send_message: sendMessage,
  mark_conversation_read: markConversationRead,
  report_message: reportMessage,
  school_message_reports: schoolMessageReports,
  resolve_message_report: resolveMessageReport,
};
