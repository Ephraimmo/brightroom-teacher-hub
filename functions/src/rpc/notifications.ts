/**
 * Notifications: db/pending/P4-07-notifications.sql and the service half of
 * P4-08-notification-delivery.sql (stage F3).
 *
 * Collections:
 *   notifications/{id}                                 one per person per event
 *   notification_preferences/{user_category_channel}  a person's choices
 *   notification_deliveries/{notification_channel}    what happened on each channel
 *   notification_broadcasts/{id}                       notices sent to roles
 * Categories are constants (NOTIFICATION_CATEGORIES), like grade levels.
 *
 * notifyUser() is what other modules call (the old notify_user()). The old
 * database triggers are Firestore triggers in ../notification-functions.ts,
 * so a failed notification never blocks the change that caused it.
 *
 * Sending email / SMS / WhatsApp stays on the app server (Workers, which hold
 * the Resend and Clickatell keys): it claims and records deliveries through
 * the notificationServer function with claimDeliveries / recordDelivery /
 * markDeliveryFromProvider.
 */
import { Timestamp, type QueryDocumentSnapshot, type Transaction } from "firebase-admin/firestore";

import { emailsOf } from "./accounts.js";
import {
  col,
  db,
  docId,
  getRow,
  isAccountActive,
  iso,
  newId,
  now,
  ref,
  requirePlatformAdmin,
  rows,
  str,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { requireSchoolAdmin } from "./school-settings.js";
import type { RpcContext, RpcHandler } from "./types.js";

export const NOTIFICATION_CATEGORIES = [
  {
    code: "account",
    label: "Your account",
    description: "Roles, sign-in security and account changes.",
    mandatory: true,
    default_email: true,
    sort_order: 1,
  },
  {
    code: "school",
    label: "School and staff",
    description: "Invitations to join a school and changes to your staff role.",
    mandatory: false,
    default_email: true,
    sort_order: 2,
  },
  {
    code: "family",
    label: "My children",
    description: "Children linked to your account and parent records to confirm.",
    mandatory: false,
    default_email: true,
    sort_order: 3,
  },
  {
    code: "learning",
    label: "Classes and learning",
    description: "Class placements, and later homework, lessons and results.",
    mandatory: false,
    default_email: false,
    sort_order: 4,
  },
  {
    code: "announcements",
    label: "Notices",
    description: "Notices from your school or from LearnBridge.",
    mandatory: false,
    default_email: true,
    sort_order: 5,
  },
  // P7-05
  {
    code: "messages",
    label: "Messages",
    description: "Messages from teachers, parents and learners.",
    mandatory: false,
    default_email: true,
    sort_order: 6,
  },
  // P9-09
  {
    code: "summaries",
    label: "Weekly summaries and alerts",
    description: "Each child's week at school, missed homework and low marks.",
    mandatory: false,
    default_email: true,
    sort_order: 7,
  },
] as const;
export const CHANNELS = ["in_app", "email", "sms", "whatsapp"] as const;
const EXTERNAL = ["email", "sms", "whatsapp"] as const;
const ROLES = ["platform_admin", "school_admin", "teacher", "parent", "learner"];
const LINK = /^\/[A-Za-z0-9/_.~?=&%#-]*$/;
const MINUTE = 60_000;

export const isSafeLink = (v: string) => v.length <= 300 && LINK.test(v) && !v.startsWith("//");
const categoryOf = (code: string) => NOTIFICATION_CATEGORIES.find((c) => c.code === code);
const prefId = (uid: string, category: string, channel: string) => docId(uid, category, channel);

// --- Who holds a role ------------------------------------------------------------------------

const activeSchool = async (id: unknown, cache: Map<string, boolean>) => {
  const key = String(id);
  if (!cache.has(key)) cache.set(key, (await getRow("institutions", key))?.["status"] === "active");
  return cache.get(key)!;
};

/** holds_role(): direct roles, memberships, claimed parent records, enrolled learner accounts. */
export async function holdsRole(
  uid: string,
  role: string,
  institutionId: string | null,
): Promise<boolean> {
  if (!(await isAccountActive(uid))) return false;
  const schools = new Map<string, boolean>();
  if (!institutionId) {
    if ((await getRow("user_roles", docId(uid, role))) !== null) return true;
  }
  if (role === "school_admin" || role === "teacher") {
    for (const m of await rows(
      col("institution_memberships")
        .where("user_id", "==", uid)
        .where("role", "==", role)
        .where("status", "==", "active"),
    )) {
      if (
        (!institutionId || m["institution_id"] === institutionId) &&
        (await activeSchool(m["institution_id"], schools))
      ) {
        return true;
      }
    }
  }
  if (role === "parent") {
    for (const g of await rows(
      col("guardians").where("user_id", "==", uid).where("status", "==", "active"),
    )) {
      if (
        (!institutionId || g["institution_id"] === institutionId) &&
        (await activeSchool(g["institution_id"], schools))
      ) {
        return true;
      }
    }
  }
  if (role === "learner") {
    for (const l of await rows(col("learners").where("user_id", "==", uid))) {
      for (const e of await rows(
        col("enrolments").where("learner_id", "==", l.id).where("status", "==", "active"),
      )) {
        if (
          (!institutionId || e["institution_id"] === institutionId) &&
          (await activeSchool(e["institution_id"], schools))
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/** can_see_notification() for the signed-in person. */
async function canSee(uid: string, n: Row): Promise<boolean> {
  const audience = (n["audience_roles"] as string[] | null) ?? null;
  if (!audience) return true;
  const school = (n["institution_id"] as string | null) ?? null;
  for (const r of audience) if (await holdsRole(uid, r, school)) return true;
  return false;
}

/** role_recipients(): everyone active holding any of these roles (at this school, or anywhere). */
export async function roleRecipients(
  roles: string[],
  institutionId: string | null,
): Promise<string[]> {
  const out = new Set<string>();
  const schools = new Map<string, boolean>();
  const here = (id: unknown) => !institutionId || id === institutionId;
  if (!institutionId) {
    for (const r of await rows(col("user_roles").where("role", "in", roles)))
      out.add(String(r["user_id"]));
  }
  const staffRoles = roles.filter((r) => r === "school_admin" || r === "teacher");
  if (staffRoles.length > 0) {
    let q = col("institution_memberships")
      .where("role", "in", staffRoles)
      .where("status", "==", "active");
    if (institutionId) q = q.where("institution_id", "==", institutionId);
    for (const m of await rows(q))
      if (await activeSchool(m["institution_id"], schools)) out.add(String(m["user_id"]));
  }
  if (roles.includes("parent")) {
    let q = col("guardians").where("status", "==", "active");
    if (institutionId) q = q.where("institution_id", "==", institutionId);
    for (const g of await rows(q)) {
      if (g["user_id"] && (await activeSchool(g["institution_id"], schools)))
        out.add(String(g["user_id"]));
    }
  }
  if (roles.includes("learner")) {
    let q = col("enrolments").where("status", "==", "active");
    if (institutionId) q = q.where("institution_id", "==", institutionId);
    for (const e of await rows(q)) {
      if (!here(e["institution_id"]) || !(await activeSchool(e["institution_id"], schools)))
        continue;
      const l = await getRow("learners", String(e["learner_id"]));
      if (l?.["user_id"]) out.add(String(l["user_id"]));
    }
  }
  const active = [];
  for (const uid of out) if (await isAccountActive(uid)) active.push(uid);
  return active;
}

// --- notify_user() ------------------------------------------------------------------------------

export interface NotifyInput {
  userId: string;
  category: string;
  title: string;
  body?: string;
  link?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  institutionId?: string | null;
  audience?: string[] | null;
}

/**
 * Creates the notification and one delivery record per channel, applying the
 * person's preferences and contact choices. Returns the id, or null when the
 * account doesn't exist. Not inside the caller's transaction (it reads first).
 */
export async function notifyUser(n: NotifyInput): Promise<string | null> {
  const cat = categoryOf(n.category);
  if (!cat) fail("LBRN4", "Unknown notification category", "category");
  const profile = await getRow("profiles", n.userId);
  if (!profile && !(await getRow("account_states", n.userId))) {
    // No profile: check the account exists at all.
    const emails = await emailsOf([n.userId]);
    if (!emails.has(n.userId)) return null;
  }
  const active = await isAccountActive(n.userId);
  const prefs = new Map(
    (
      await rows(
        col("notification_preferences")
          .where("user_id", "==", n.userId)
          .where("category", "==", n.category),
      )
    ).map((p) => [String(p["channel"]), p["enabled"] === true]),
  );
  const inApp = cat.mandatory || (prefs.get("in_app") ?? true);
  const id = newId();
  const batch = db().batch();
  batch.create(ref("notifications", id), {
    id,
    user_id: n.userId,
    category: n.category,
    title: n.title.trim().slice(0, 160),
    body: (n.body ?? "").slice(0, 1000),
    link_path: n.link && isSafeLink(n.link) ? n.link : null,
    entity_type: n.entityType ?? null,
    entity_id: n.entityId ?? null,
    institution_id: n.institutionId ?? null,
    audience_roles: n.audience ?? null,
    created_at: now(),
    read_at: null,
    archived_at: inApp ? null : now(),
  });
  const delivery = (channel: string, status: string, reason: string | null) =>
    batch.create(ref("notification_deliveries", docId(id, channel)), {
      id: docId(id, channel),
      notification_id: id,
      user_id: n.userId,
      channel,
      status,
      reason,
      attempts: 0,
      next_attempt_at: Timestamp.now(),
      provider: null,
      provider_message_id: null,
      sent_at: null,
      delivered_at: null,
      created_at: now(),
      updated_at: now(),
    });
  delivery("in_app", inApp ? "delivered" : "skipped", inApp ? null : "preference_off");
  for (const channel of EXTERNAL) {
    const wanted = prefs.get(channel) ?? (channel === "email" && cat.default_email);
    const contact = contactAllowed(profile, channel);
    const ok = wanted && active && contact;
    delivery(
      channel,
      ok ? "queued" : "skipped",
      !wanted ? "preference_off" : !active ? "account_inactive" : !contact ? "contact_off" : null,
    );
  }
  await batch.commit();
  return id;
}

function contactAllowed(profile: Row | null, channel: string): boolean {
  const phone = Boolean(profile?.["phone"]);
  if (channel === "email") return profile?.["contact_email"] !== false;
  if (channel === "sms") return profile?.["contact_sms"] === true && phone;
  return profile?.["contact_whatsapp"] === true && phone;
}

/** Never throws: for side effects that must not stop the change that caused them. */
export async function notifyQuietly(n: NotifyInput): Promise<void> {
  try {
    await notifyUser(n);
  } catch (e) {
    console.warn("notification not created", n.category, e);
  }
}

// --- The inbox ------------------------------------------------------------------------------

const requireActive = async (ctx: RpcContext) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) fail("42501", "Sign in first");
  return ctx.uid!;
};

const myNotifications: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const uid = ctx.uid;
  const unreadOnly = ctx.args["p_unread_only"] === true;
  const limit = Math.min(Math.max(Number(ctx.args["p_limit"] ?? 20) || 20, 1), 100);
  const before = str(ctx.args["p_before"]);
  const beforeId = str(ctx.args["p_before_id"]) ?? "ffffffff-ffff-ffff-ffff-ffffffffffff";
  const beforeMs = before ? Date.parse(before) : null;

  let q = col("notifications").where("user_id", "==", uid).where("archived_at", "==", null);
  if (unreadOnly) q = q.where("read_at", "==", null);
  q = q.orderBy("created_at", "desc");
  if (beforeMs !== null && Number.isFinite(beforeMs))
    q = q.where("created_at", "<=", Timestamp.fromMillis(beforeMs));

  const out: Row[] = [];
  const names = new Map<string, string | null>();
  let cursor: QueryDocumentSnapshot | null = null;
  while (out.length < limit) {
    let page = q.limit(limit * 2);
    if (cursor) page = page.startAfter(cursor);
    const snap = await page.get();
    if (snap.empty) break;
    for (const d of snap.docs) {
      const n = { ...d.data(), id: d.id } as Row;
      const at = Date.parse(iso(n["created_at"]) ?? "") || 0;
      if (beforeMs !== null && at === beforeMs && String(n.id) >= beforeId) continue;
      if (!(await canSee(uid, n))) continue;
      const school = (n["institution_id"] as string | null) ?? null;
      if (school && !names.has(school))
        names.set(school, ((await getRow("institutions", school))?.["name"] as string) ?? null);
      out.push({
        id: n.id,
        category: n["category"],
        title: n["title"],
        body: n["body"],
        link_path: n["link_path"] ?? null,
        entity_type: n["entity_type"] ?? null,
        entity_id: n["entity_id"] ?? null,
        institution_id: school,
        institution_name: school ? (names.get(school) ?? null) : null,
        audience_roles: n["audience_roles"] ?? null,
        created_at: iso(n["created_at"]),
        read_at: iso(n["read_at"]),
      });
      if (out.length >= limit) break;
    }
    cursor = snap.docs[snap.docs.length - 1] ?? null;
    if (snap.size < limit * 2) break;
  }
  return out;
};

const myUnreadNotificationCount: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return 0;
  const list = await rows(
    col("notifications")
      .where("user_id", "==", ctx.uid)
      .where("read_at", "==", null)
      .where("archived_at", "==", null),
  );
  let n = 0;
  for (const x of list) if (await canSee(ctx.uid, x)) n++;
  return n;
};

const idsArg = (v: unknown): string[] | null =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;

const markNotificationsRead: RpcHandler = async (ctx) => {
  const uid = await requireActive(ctx);
  const ids = idsArg(ctx.args["p_ids"]);
  const list = (
    await rows(
      col("notifications")
        .where("user_id", "==", uid)
        .where("read_at", "==", null)
        .where("archived_at", "==", null),
    )
  ).filter((n) => !ids || ids.includes(String(n.id)));
  for (let i = 0; i < list.length; i += 400) {
    const batch = db().batch();
    for (const n of list.slice(i, i + 400))
      batch.update(ref("notifications", String(n.id)), { read_at: now() });
    await batch.commit();
  }
  return list.length;
};

const markNotificationUnread: RpcHandler = async (ctx) => {
  const uid = await requireActive(ctx);
  const id = trimmed(ctx.args["p_id"]);
  const n = await getRow("notifications", id);
  if (!n || n["user_id"] !== uid || n["archived_at"] != null)
    fail("LBR03", "Notification not found");
  await ref("notifications", id).update({ read_at: null });
  return null;
};

const archiveNotifications: RpcHandler = async (ctx) => {
  const uid = await requireActive(ctx);
  const ids = idsArg(ctx.args["p_ids"]) ?? [];
  let changed = 0;
  const batch = db().batch();
  for (const id of ids.slice(0, 400)) {
    const n = await getRow("notifications", id);
    if (!n || n["user_id"] !== uid || n["archived_at"] != null) continue;
    batch.update(ref("notifications", id), { archived_at: now(), read_at: n["read_at"] ?? now() });
    changed++;
  }
  if (changed > 0) await batch.commit();
  return changed;
};

// --- Preferences ----------------------------------------------------------------------------

const myNotificationPreferences: RpcHandler = async (ctx) => {
  if (!ctx.uid) return [];
  const mine = new Map(
    (await rows(col("notification_preferences").where("user_id", "==", ctx.uid))).map((p) => [
      `${p["category"]}/${p["channel"]}`,
      p["enabled"] === true,
    ]),
  );
  const out = [];
  for (const c of NOTIFICATION_CATEGORIES) {
    for (const channel of CHANNELS) {
      const enabled =
        channel === "in_app" && c.mandatory
          ? true
          : (mine.get(`${c.code}/${channel}`) ??
            (channel === "in_app" || (channel === "email" && c.default_email)));
      out.push({
        category: c.code,
        label: c.label,
        description: c.description,
        mandatory: c.mandatory,
        channel,
        enabled,
      });
    }
  }
  return out;
};

const setNotificationPreference: RpcHandler = async (ctx) => {
  const uid = await requireActive(ctx);
  const category = trimmed(ctx.args["p_category"]);
  const channel = trimmed(ctx.args["p_channel"]);
  const enabled = ctx.args["p_enabled"] === true;
  const cat = categoryOf(category);
  if (!cat) fail("LBRN4", "Unknown category", "category");
  if (!(CHANNELS as readonly string[]).includes(channel))
    fail("LBRN4", "Unknown channel", "channel");
  if (cat.mandatory && channel === "in_app" && !enabled) {
    fail("LBRN3", "This kind of notification always shows in the app");
  }
  await ref("notification_preferences", prefId(uid, category, channel)).set({
    user_id: uid,
    category,
    channel,
    enabled,
    updated_at: now(),
  });
  return null;
};

// --- Notices to roles -------------------------------------------------------------------------

const sendNotice: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]) || null;
  const roles = [...new Set(idsArg(ctx.args["p_roles"]) ?? [])]
    .filter((r) => ROLES.includes(r))
    .sort();
  const title = trimmed(ctx.args["p_title"]);
  const body = trimmed(ctx.args["p_body"]);
  const link = trimmed(ctx.args["p_link"]) || null;
  let actor: string;
  if (!institutionId) {
    await requirePlatformAdmin(ctx);
    actor = "platform_admin";
  } else {
    actor = await requireSchoolAdmin(ctx, institutionId);
    if (roles.includes("platform_admin")) {
      fail("LBRN1", "Schools can't send notices to platform admins", "audience");
    }
  }
  if (roles.length === 0) fail("LBRN1", "Choose who should get the notice", "audience");
  if (title.length < 3 || title.length > 120) fail("LBRN1", "Invalid title", "title");
  if (body.length < 1 || body.length > 1000) fail("LBRN1", "Invalid message", "body");
  if (link && !isSafeLink(link)) fail("LBRN1", "Links must be a page inside LearnBridge", "link");
  const recent = await rows(
    col("notification_broadcasts")
      .where("sent_by", "==", ctx.uid)
      .where("sent_at", ">", Timestamp.fromMillis(Date.now() - 60 * MINUTE)),
  );
  if (recent.length >= 10) fail("LBRN2", "Too many notices this hour");

  const id = newId();
  await ref("notification_broadcasts", id).create({
    id,
    institution_id: institutionId,
    audience_roles: roles,
    title,
    body,
    link_path: link,
    sent_by: ctx.uid,
    sent_at: now(),
    recipient_count: 0,
  });
  let count = 0;
  for (const uid of await roleRecipients(roles, institutionId)) {
    if (uid === ctx.uid) continue;
    await notifyUser({
      userId: uid,
      category: "announcements",
      title,
      body,
      link,
      entityType: "notice",
      entityId: id,
      institutionId,
      audience: roles,
    });
    count++;
  }
  await ref("notification_broadcasts", id).update({ recipient_count: count });
  await writeAudit({
    actor_user_id: ctx.uid,
    actor_role: actor,
    institution_id: institutionId,
    action: "notice.send",
    entity_type: "notice",
    entity_id: id,
    after: { roles, recipients: count },
  });
  return [{ notice_id: id, recipient_count: count }];
};

const sentNotices: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]) || null;
  if (!institutionId) await requirePlatformAdmin(ctx);
  else await requireSchoolAdmin(ctx, institutionId);
  const list = await rows(
    col("notification_broadcasts")
      .where("institution_id", "==", institutionId)
      .orderBy("sent_at", "desc")
      .limit(100),
  );
  const emails = await emailsOf(list.map((b) => String(b["sent_by"] ?? "")));
  const out = [];
  for (const b of list) {
    const read = await col("notifications")
      .where("entity_type", "==", "notice")
      .where("entity_id", "==", b.id)
      .where("read_at", "!=", null)
      .count()
      .get();
    out.push({
      id: b.id,
      audience_roles: b["audience_roles"],
      title: b["title"],
      body: b["body"],
      link_path: b["link_path"] ?? null,
      sent_at: iso(b["sent_at"]),
      sent_by_email: emails.get(String(b["sent_by"])) ?? null,
      recipient_count: b["recipient_count"],
      read_count: read.data().count,
    });
  }
  return out;
};

const adminDeliverySummary: RpcHandler = async (ctx) => {
  await requirePlatformAdmin(ctx);
  const list = await rows(
    col("notification_deliveries").where(
      "created_at",
      ">=",
      Timestamp.fromMillis(Date.now() - 7 * 24 * 60 * MINUTE),
    ),
  );
  const counts = new Map<string, number>();
  for (const d of list) {
    if (d["channel"] === "in_app") continue;
    const key = `${d["channel"]}\u0000${d["status"]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .map(([key, count]) => {
      const [channel, status] = key.split("\u0000");
      return { channel, status, count };
    })
    .sort((a, b) => a.channel!.localeCompare(b.channel!) || a.status!.localeCompare(b.status!));
};

// --- P4-08: service operations (notificationServer only, never users) ------------------------

/** claim_notification_deliveries(): a batch of due deliveries, re-checked at send time. */
export async function claimDeliveries(limit: number) {
  const max = Math.min(Math.max(limit || 50, 1), 200);
  // A batch that crashed mid-send is picked up again.
  for (const d of await rows(
    col("notification_deliveries")
      .where("status", "==", "sending")
      .where("updated_at", "<", Timestamp.fromMillis(Date.now() - 15 * MINUTE)),
  )) {
    await ref("notification_deliveries", String(d.id)).update({
      status: "queued",
      updated_at: now(),
    });
  }
  const due = await rows(
    col("notification_deliveries")
      .where("status", "==", "queued")
      .where("next_attempt_at", "<=", Timestamp.now())
      .orderBy("next_attempt_at")
      .limit(max),
  );
  const out = [];
  for (const d0 of due) {
    const claimed = await db().runTransaction(async (tx: Transaction) => {
      const d = await getRow("notification_deliveries", String(d0.id), tx);
      if (!d || d["status"] !== "queued") return null;
      const n = await getRow("notifications", String(d["notification_id"]), tx);
      if (!n) return null;
      const uid = String(n["user_id"]);
      const profile = await getRow("profiles", uid, tx);
      const pref = await getRow(
        "notification_preferences",
        prefId(uid, String(n["category"]), String(d["channel"])),
        tx,
      );
      const cat = categoryOf(String(n["category"]));
      const active = await isAccountActive(uid, tx);
      const wanted = pref
        ? pref["enabled"] === true
        : d["channel"] === "email" && Boolean(cat?.default_email);
      const contact = contactAllowed(profile, String(d["channel"]));
      if (!active || !wanted || !contact) {
        tx.update(ref("notification_deliveries", String(d.id)), {
          status: "skipped",
          reason: !active ? "account_inactive" : !wanted ? "preference_off" : "contact_off",
          updated_at: now(),
        });
        return null;
      }
      const attempts = Number(d["attempts"] ?? 0) + 1;
      tx.update(ref("notification_deliveries", String(d.id)), {
        status: "sending",
        attempts,
        updated_at: now(),
      });
      return { d, n, profile, attempts, uid };
    });
    if (!claimed) continue;
    const { d, n, profile, attempts, uid } = claimed;
    const email = (await emailsOf([uid])).get(uid) ?? null;
    out.push({
      delivery_id: d.id,
      channel: d["channel"],
      attempts,
      user_id: uid,
      email,
      phone: profile?.["phone"] ?? null,
      language: profile?.["preferred_language"] ?? "en",
      full_name: String(profile?.["full_name"] ?? "").trim() || null,
      category: n["category"],
      title: n["title"],
      body: n["body"],
      link_path: n["link_path"] ?? null,
    });
  }
  return out;
}

/** record_notification_delivery(): outcome is sent | retry | failed | skipped. */
export async function recordDelivery(a: {
  deliveryId: string;
  outcome: string;
  provider: string | null;
  messageId: string | null;
  reason: string | null;
}) {
  await db().runTransaction(async (tx) => {
    const d = await getRow("notification_deliveries", a.deliveryId, tx);
    if (!d || d["status"] !== "sending") return; // already handled
    const attempts = Number(d["attempts"] ?? 0);
    const retry = a.outcome === "retry" && attempts < 5;
    tx.update(ref("notification_deliveries", a.deliveryId), {
      status:
        a.outcome === "sent"
          ? "sent"
          : a.outcome === "skipped"
            ? "skipped"
            : retry
              ? "queued"
              : "failed",
      next_attempt_at: retry
        ? Timestamp.fromMillis(Date.now() + 4 ** (attempts - 1) * MINUTE)
        : d["next_attempt_at"],
      provider: a.provider ?? d["provider"] ?? null,
      provider_message_id: a.messageId ?? d["provider_message_id"] ?? null,
      sent_at: a.outcome === "sent" ? now() : (d["sent_at"] ?? null),
      reason: a.reason ? a.reason.slice(0, 300) : null,
      updated_at: now(),
    });
  });
  return null;
}

/** mark_delivery_from_provider(): event is delivered | bounced | complained. */
export async function markDeliveryFromProvider(provider: string, messageId: string, event: string) {
  const found = await rows(
    col("notification_deliveries")
      .where("provider", "==", provider)
      .where("provider_message_id", "==", messageId)
      .where("status", "in", ["sent", "delivered"])
      .limit(1),
  );
  const d = found[0];
  if (!d) return false;
  const delivered = event === "delivered";
  await ref("notification_deliveries", String(d.id)).update({
    status: delivered ? "delivered" : "failed",
    delivered_at: delivered ? now() : (d["delivered_at"] ?? null),
    reason: delivered ? (d["reason"] ?? null) : event,
    updated_at: now(),
  });
  // A complaint (marked as spam) stops email to that person until they turn it back on.
  if (event === "complained" && d["channel"] === "email" && d["user_id"]) {
    await ref("profiles", String(d["user_id"])).set({ contact_email: false }, { merge: true });
  }
  return true;
}

export const NOTIFICATION_HANDLERS: Record<string, RpcHandler> = {
  my_notifications: myNotifications,
  my_unread_notification_count: myUnreadNotificationCount,
  mark_notifications_read: markNotificationsRead,
  mark_notification_unread: markNotificationUnread,
  archive_notifications: archiveNotifications,
  my_notification_preferences: myNotificationPreferences,
  set_notification_preference: setNotificationPreference,
  send_notice: sendNotice,
  sent_notices: sentNotices,
  admin_delivery_summary: adminDeliverySummary,
};
