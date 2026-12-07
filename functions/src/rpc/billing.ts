/**
 * Billing (stage F8 of docs/plan/13-firebase-migration.md): plans, one
 * subscription per learner, payments, and a parent pausing and restoring one
 * child's access. Ports of db/pending/P9-01-plans.sql, P9-02-subscriptions.sql,
 * P9-03-payments.sql, P9-07-learner-suspension.sql and
 * P9-08-learner-reactivation.sql, with the same names, arguments and error codes.
 *
 * Collections (same names and columns as the tables):
 *   plans/{id}
 *   subscriptions/{id}
 *   subscription_events/{increasing number}   append-only billing history
 *   payments/{id}                             + notices / last_outcome summary fields
 *   payment_notices/{increasing number}
 *   learner_suspensions/{id}
 *   counters/receipt_number_seq
 *
 * Server-only operations (activate_subscription_period, record_payment_notice,
 * expire_lapsed_subscriptions) are NOT in BILLING_HANDLERS: signed-in users
 * can't call them. They run from ../billing-functions.ts.
 *
 * Not tested (developed only).
 */
import { Timestamp, type Transaction } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  bool,
  col,
  db,
  getRow,
  int,
  isAccountActive,
  isPlatformAdmin,
  iso,
  millis,
  newId,
  now,
  ref,
  requirePlatformAdmin,
  requireReason,
  rows,
  str,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { notifyQuietly as notify, roleRecipients } from "./notifications.js";
import { myGuardianIds } from "./guardians.js";
import { enrolmentsOf, isLinkedParent, learnerRow } from "./learners.js";
import { isGradeCode, requireSchoolAdmin } from "./school-settings.js";
// can_view_learner() as P3-10 left it (admins, parents, current teachers): the SQL called the latest one.
import { canViewLearner } from "./teaching.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Increasing numeric id, like audit_log's, for the append-only tables. */
const seqId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);

const learnerName = (l: Row | null) =>
  l ? trimmed(l["preferred_name"]) || String(l["first_name"] ?? "") : "";

const byText = (a: unknown, b: unknown) => String(a ?? "").localeCompare(String(b ?? ""));

/** Postgres's interval arithmetic: adding months clamps to the month's last day. */
function addMonthsTo(d: Date, n: number): Date {
  const out = new Date(d.getTime());
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + n);
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last));
  return out;
}

// --- Who may act for a learner -----------------------------------------------------------

/** Schools the learner is actively enrolled at. */
async function activeSchoolsOf(learnerId: string, tx?: Transaction): Promise<string[]> {
  const list = await enrolmentsOf(learnerId, tx);
  return [
    ...new Set(
      list.filter((e) => e["status"] === "active").map((e) => String(e["institution_id"])),
    ),
  ];
}

/** can_manage_subscription(): a linked parent, an admin of an active enrolment's school, or a platform admin. */
export async function canManageSubscription(
  ctx: RpcContext,
  learnerId: string | null,
  tx?: Transaction,
): Promise<boolean> {
  if (!ctx.uid || !learnerId || !(await isAccountActive(ctx.uid, tx))) return false;
  if (await isLinkedParent(ctx, learnerId, tx)) return true;
  if (await isPlatformAdmin(ctx)) return true;
  for (const school of await activeSchoolsOf(learnerId, tx)) {
    if (await isSchoolAdmin(ctx, school, tx)) return true;
  }
  return false;
}

/** is_verified_parent(): a linked parent whose email is confirmed. */
async function isVerifiedParent(ctx: RpcContext, learnerId: string): Promise<boolean> {
  return Boolean(ctx.token?.email_verified) && (await isLinkedParent(ctx, learnerId));
}

async function isTheLearner(ctx: RpcContext, learnerId: string): Promise<boolean> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  const l = await learnerRow(learnerId);
  return Boolean(l && l["user_id"] === ctx.uid);
}

// --- Notifications ---------------------------------------------------------------------

/** notify_user() (F3, ./notifications.ts) with SQL-style arguments; never blocks the change. */
async function notifyQuietly(
  userId: string | null | undefined,
  category: string,
  title: string,
  body: string,
  link: string,
  entityType: string,
  entityId: string,
  institutionId: string | null = null,
  audience: string[] | null = null,
): Promise<void> {
  if (!userId) return;
  await notify({
    userId,
    category,
    title,
    body,
    link,
    entityType,
    entityId,
    institutionId,
    audience,
  });
}

/** notify_suspension_change(): the learner (if they sign in) and their schools' admins. */
async function notifySuspensionChange(learnerId: string, title: string, body: string) {
  try {
    const l = await learnerRow(learnerId);
    if (!l) return;
    await notifyQuietly(str(l["user_id"]), "learning", title, body, "/learn", "learner", learnerId);
    const name = `${learnerName(l)} ${String(l["last_name"] ?? "")}`.trim();
    for (const school of await activeSchoolsOf(learnerId)) {
      for (const admin of await roleRecipients(["school_admin"], school)) {
        await notifyQuietly(
          admin,
          "school",
          `${title}: ${name}`,
          body,
          `/school/learners/${learnerId}`,
          "learner",
          learnerId,
          school,
          ["school_admin"],
        );
      }
    }
  } catch (e) {
    console.warn("suspension notification not created", e);
  }
}

// --- P9-01: plans ----------------------------------------------------------------------

const INTERVALS = ["monthly", "term", "annual", "custom"];
const BOOLEAN_FEATURES = ["live_lessons", "recordings", "assessments", "downloads"];

/** valid_plan_features(): known keys only, the right type for each. */
export function validPlanFeatures(features: unknown): boolean {
  if (!features || typeof features !== "object" || Array.isArray(features)) return false;
  for (const [key, value] of Object.entries(features)) {
    if (BOOLEAN_FEATURES.includes(key)) {
      if (typeof value !== "boolean") return false;
    } else if (key === "ai_questions_month") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 99_999) {
        return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

/** Plans in one scope: the platform's (institution null) or one school's. */
const plansInScope = (institutionId: string | null, tx?: Transaction) =>
  rows(col("plans").where("institution_id", "==", institutionId), tx);

const planOut = (p: Row) => ({
  id: p.id,
  institution_id: p["institution_id"] ?? null,
  name: p["name"],
  description: p["description"] ?? null,
  billing_interval: p["billing_interval"],
  duration_days: p["duration_days"] ?? null,
  price_cents: p["price_cents"],
  currency: p["currency"] ?? "ZAR",
  grade_codes: p["grade_codes"] ?? null,
  features: p["features"] ?? {},
  is_active: p["is_active"] !== false,
});

const platformFirst = (a: Row, b: Row) =>
  Number(a["institution_id"] !== null) - Number(b["institution_id"] !== null);

const savePlan: RpcHandler = async (ctx) => {
  const a = ctx.args;
  const institutionId = str(a["p_institution_id"]);
  const planId = str(a["p_plan_id"]);
  const actor = institutionId
    ? await requireSchoolAdmin(ctx, institutionId)
    : (await requirePlatformAdmin(ctx), "platform_admin");

  const name = trimmed(a["p_name"]);
  const description = trimmed(a["p_description"]) || null;
  const interval = str(a["p_billing_interval"]);
  const durationDays =
    a["p_duration_days"] === null || a["p_duration_days"] === undefined
      ? null
      : int(a["p_duration_days"]);
  const priceCents = int(a["p_price_cents"]);
  const gradeList = Array.isArray(a["p_grade_codes"]) ? (a["p_grade_codes"] as unknown[]) : [];
  const grades = gradeList.length === 0 ? null : [...new Set(gradeList.map(String))].sort();
  const features = (a["p_features"] ?? {}) as Record<string, unknown>;
  const isActive = bool(a["p_is_active"], true);

  if (name.length < 2 || name.length > 80) fail("LBRB1", "Invalid name", "name");
  if (description && description.length > 300) fail("LBRB1", "Description too long", "description");
  if (!interval || !INTERVALS.includes(interval)) fail("LBRB1", "Invalid interval", "interval");
  const durationGiven = a["p_duration_days"] !== null && a["p_duration_days"] !== undefined;
  if (
    (interval === "custom") !== durationGiven ||
    (durationGiven && (durationDays === null || durationDays < 1 || durationDays > 731))
  ) {
    fail("LBRB1", "Invalid duration", "duration");
  }
  if (priceCents === null || priceCents < 0 || priceCents > 10_000_000) {
    fail("LBRB1", "Invalid price", "price");
  }
  if (grades && grades.some((g) => !isGradeCode(g))) fail("LBRB1", "Unknown grade", "grades");
  if (!validPlanFeatures(features)) fail("LBRB1", "Invalid entitlements", "features");

  const id = planId ?? newId();
  await db().runTransaction(async (tx) => {
    const before = planId ? await getRow("plans", planId, tx) : null;
    if (planId && (!before || (before["institution_id"] ?? null) !== institutionId)) {
      fail("LBR03", "Plan not found");
    }
    // One name per scope (the unique index plans_name_scope_idx).
    const scope = await plansInScope(institutionId, tx);
    if (
      scope.some((p) => p.id !== planId && trimmed(p["name"]).toLowerCase() === name.toLowerCase())
    ) {
      fail("LBRB2", "A plan with this name exists", "name");
    }
    const fields = {
      name,
      description,
      billing_interval: interval,
      duration_days: durationDays,
      price_cents: priceCents,
      grade_codes: grades,
      features,
      is_active: isActive,
      updated_at: now(),
    };
    if (before) {
      tx.update(ref("plans", id), fields);
    } else {
      tx.create(ref("plans", id), {
        ...fields,
        institution_id: institutionId,
        currency: "ZAR",
        created_by: ctx.uid,
        created_at: now(),
      });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: before ? "plan.update" : "plan.create",
        entity_type: "plan",
        entity_id: id,
        before: before
          ? {
              name: before["name"],
              price_cents: before["price_cents"],
              interval: before["billing_interval"],
              grades: before["grade_codes"] ?? null,
              features: before["features"] ?? {},
              is_active: before["is_active"],
            }
          : null,
        after: { name, price_cents: priceCents, interval, grades, features, is_active: isActive },
      },
      tx,
    );
  });
  return id;
};

const listPlans: RpcHandler = async (ctx) => {
  const institutionId = str(ctx.args["p_institution_id"]);
  if (institutionId) await requireSchoolAdmin(ctx, institutionId);
  else await requirePlatformAdmin(ctx);
  const list = await plansInScope(institutionId);
  if (institutionId) {
    list.push(...(await plansInScope(null)).filter((p) => p["is_active"] !== false));
  }
  return list
    .sort(
      (a, b) =>
        platformFirst(a, b) ||
        Number(a["is_active"] === false) - Number(b["is_active"] === false) ||
        Number(a["price_cents"]) - Number(b["price_cents"]) ||
        byText(a["name"], b["name"]),
    )
    .map(planOut);
};

/** Active plans open to this learner: platform plans, and packages of schools they're enrolled at, for their grade. */
async function openPlansFor(learnerId: string): Promise<Row[]> {
  const learner = await learnerRow(learnerId);
  const grade = str(learner?.["grade_code"]);
  const schools = await activeSchoolsOf(learnerId);
  const active = await rows(col("plans").where("is_active", "==", true));
  return active.filter((p) => {
    const grades = p["grade_codes"] as string[] | null | undefined;
    if (grades && !(grade && grades.includes(grade))) return false;
    const school = str(p["institution_id"]);
    return !school || schools.includes(school);
  });
}

const plansForLearner: RpcHandler = async (ctx) => {
  const learnerId = str(ctx.args["p_learner_id"]);
  if (!learnerId || !(await canViewLearner(ctx, learnerId))) fail("LBR03", "Learner not found");
  const list = await openPlansFor(learnerId);
  const names = new Map<string, string>();
  for (const p of list) {
    const school = str(p["institution_id"]);
    if (school && !names.has(school)) {
      names.set(school, String((await getRow("institutions", school))?.["name"] ?? ""));
    }
  }
  return list
    .sort(
      (a, b) =>
        platformFirst(a, b) ||
        Number(a["price_cents"]) - Number(b["price_cents"]) ||
        byText(a["name"], b["name"]),
    )
    .map((p) => {
      const { grade_codes: _g, is_active: _a, ...rest } = planOut(p);
      const school = str(p["institution_id"]);
      return { ...rest, institution_name: school ? (names.get(school) ?? null) : null };
    });
};

// --- P9-02: subscriptions ----------------------------------------------------------------

const LIVE = ["pending_payment", "active", "suspended"];

/** log_subscription_event(): append to the billing history (inside the caller's transaction). */
function logSubscriptionEvent(
  tx: Transaction,
  sub: Row,
  event: string,
  from: string | null,
  actor: string | null,
  note: string | null = null,
) {
  tx.create(ref("subscription_events", String(seqId())), {
    subscription_id: sub.id,
    learner_id: sub["learner_id"],
    occurred_at: now(),
    event,
    from_status: from,
    to_status: sub["status"],
    period_start: sub["current_period_start"] ?? null,
    period_end: sub["current_period_end"] ?? null,
    actor_user_id: actor,
    note,
  });
}

const startSubscription: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const learnerId = str(ctx.args["p_learner_id"]);
  const planId = str(ctx.args["p_plan_id"]);
  if (!learnerId || !(await canManageSubscription(ctx, learnerId))) {
    fail("LBR03", "Learner not found");
  }
  const plan = planId ? await getRow("plans", planId) : null;
  if (!plan || !(await openPlansFor(learnerId)).some((p) => p.id === plan.id)) {
    fail("LBRS3", "That plan isn't open to this learner");
  }
  const id = newId();
  await db().runTransaction(async (tx) => {
    // At most one live subscription per learner per plan (subscriptions_one_live_idx).
    const existing = await rows(
      col("subscriptions").where("learner_id", "==", learnerId).where("plan_id", "==", plan.id),
      tx,
    );
    if (existing.some((s) => LIVE.includes(String(s["status"])))) {
      fail("LBRS2", "Already subscribed");
    }
    const sub = {
      id,
      learner_id: learnerId,
      plan_id: plan.id,
      institution_id: plan["institution_id"] ?? null,
      payer_user_id: uid,
      status: "pending_payment",
      current_period_start: null,
      current_period_end: null,
      auto_renew: false,
      cancelled_at: null,
      created_at: now(),
      updated_at: now(),
    };
    const { id: _id, ...fields } = sub;
    tx.create(ref("subscriptions", id), fields);
    logSubscriptionEvent(tx, sub, "started", null, uid);
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        action: "subscription.start",
        entity_type: "subscription",
        entity_id: id,
        after: { learner_id: learnerId, plan_id: plan.id },
      },
      tx,
    );
  });
  return id;
};

const cancelSubscription: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const subId = str(ctx.args["p_subscription_id"]);
  const sub = subId ? await getRow("subscriptions", subId) : null;
  if (!sub || !(await canManageSubscription(ctx, str(sub["learner_id"])))) {
    fail("LBR03", "Subscription not found");
  }
  await db().runTransaction(async (tx) => {
    const current = await getRow("subscriptions", sub.id!, tx);
    if (!current) fail("LBR03", "Subscription not found");
    if (current["status"] === "cancelled") fail("LBRS5", "Already cancelled");
    const reason = requireReason(ctx.args["p_reason"]);
    const from = String(current["status"]);
    tx.update(ref("subscriptions", current.id!), {
      status: "cancelled",
      cancelled_at: now(),
      auto_renew: false,
      updated_at: now(),
    });
    logSubscriptionEvent(tx, { ...current, status: "cancelled" }, "cancelled", from, uid, reason);
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        action: "subscription.cancel",
        entity_type: "subscription",
        entity_id: current.id!,
        before: { status: from },
        reason,
      },
      tx,
    );
  });
  return null;
};

/** Is the subscription active right now (status and period)? */
function isCurrent(s: Row, at = Date.now()): boolean {
  if (s["status"] !== "active") return false;
  const start = millis(s["current_period_start"]);
  const end = millis(s["current_period_end"]);
  return (start === null || start <= at) && (end === null || end > at);
}

/** learner_is_subscribed(): server-side check for other modules (F5, F7). */
export async function learnerIsSubscribed(learnerId: string): Promise<boolean> {
  const list = await rows(col("subscriptions").where("learner_id", "==", learnerId));
  return list.some((s) => isCurrent(s));
}

/** learner_entitlements(): every current plan's features combined; AI allowances add up. */
export async function learnerEntitlements(learnerId: string) {
  const list = (await rows(col("subscriptions").where("learner_id", "==", learnerId))).filter((s) =>
    isCurrent(s),
  );
  const out = {
    live_lessons: false,
    recordings: false,
    assessments: false,
    downloads: false,
    ai_questions_month: 0,
  };
  for (const s of list) {
    const plan = await getRow("plans", str(s["plan_id"]));
    const f = (plan?.["features"] ?? {}) as Record<string, unknown>;
    for (const key of BOOLEAN_FEATURES) {
      if (f[key] === true) out[key as keyof Omit<typeof out, "ai_questions_month">] = true;
    }
    if (typeof f["ai_questions_month"] === "number")
      out.ai_questions_month += f["ai_questions_month"];
  }
  return out;
}

const learnerHasFeature: RpcHandler = async (ctx) => {
  const learnerId = str(ctx.args["p_learner_id"]);
  const feature = str(ctx.args["p_feature"]);
  if (!learnerId || !feature || !BOOLEAN_FEATURES.includes(feature)) return false;
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  if (!(await canViewLearner(ctx, learnerId)) && !(await isTheLearner(ctx, learnerId)))
    return false;
  const ents = (await learnerEntitlements(learnerId)) as Record<string, unknown>;
  return ents[feature] === true;
};

async function schoolNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const id of new Set(ids.filter((x): x is string => Boolean(x)))) {
    out.set(id, String((await getRow("institutions", id))?.["name"] ?? ""));
  }
  return out;
}

async function plansById(ids: unknown[]): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (const id of new Set(ids.map(String))) {
    const p = await getRow("plans", id);
    if (p) out.set(id, p);
  }
  return out;
}

const learnerSubscriptions: RpcHandler = async (ctx) => {
  const learnerId = str(ctx.args["p_learner_id"]);
  if (!learnerId || !(await canManageSubscription(ctx, learnerId))) {
    fail("LBR03", "Learner not found");
  }
  const subs = await rows(col("subscriptions").where("learner_id", "==", learnerId));
  const plans = await plansById(subs.map((s) => s["plan_id"]));
  const schools = await schoolNames(subs.map((s) => str(s["institution_id"])));
  const ended = (s: Row) => Number(["cancelled", "expired"].includes(String(s["status"])));
  return subs
    .filter((s) => plans.has(String(s["plan_id"])))
    .sort(
      (a, b) =>
        ended(a) - ended(b) || (millis(b["created_at"]) ?? 0) - (millis(a["created_at"]) ?? 0),
    )
    .map((s) => {
      const p = plans.get(String(s["plan_id"]))!;
      const school = str(s["institution_id"]);
      return {
        id: s.id,
        plan_id: p.id,
        plan_name: p["name"],
        price_cents: p["price_cents"],
        billing_interval: p["billing_interval"],
        duration_days: p["duration_days"] ?? null,
        status: s["status"],
        current_period_start: iso(s["current_period_start"]),
        current_period_end: iso(s["current_period_end"]),
        auto_renew: Boolean(s["auto_renew"]),
        payer_is_me: s["payer_user_id"] === ctx.uid,
        created_at: iso(s["created_at"]),
        institution_name: school ? (schools.get(school) ?? null) : null,
      };
    });
};

const subscriptionHistory: RpcHandler = async (ctx) => {
  const learnerId = str(ctx.args["p_learner_id"]);
  if (!learnerId || !(await canManageSubscription(ctx, learnerId))) {
    fail("LBR03", "Learner not found");
  }
  const events = await rows(col("subscription_events").where("learner_id", "==", learnerId));
  const subs = new Map<string, Row>();
  for (const id of new Set(events.map((e) => String(e["subscription_id"])))) {
    const s = await getRow("subscriptions", id);
    if (s) subs.set(id, s);
  }
  const plans = await plansById([...subs.values()].map((s) => s["plan_id"]));
  return events
    .filter((e) => plans.has(String(subs.get(String(e["subscription_id"]))?.["plan_id"])))
    .sort(
      (a, b) =>
        (millis(b["occurred_at"]) ?? 0) - (millis(a["occurred_at"]) ?? 0) ||
        Number(b.id) - Number(a.id),
    )
    .slice(0, 100)
    .map((e) => ({
      occurred_at: iso(e["occurred_at"]),
      plan_name: plans.get(String(subs.get(String(e["subscription_id"]))!["plan_id"]))!["name"],
      event: e["event"],
      from_status: e["from_status"] ?? null,
      to_status: e["to_status"],
      period_start: iso(e["period_start"]),
      period_end: iso(e["period_end"]),
      note: e["note"] ?? null,
    }));
};

// --- Server-only subscription changes (P9-02) ----------------------------------------------

/**
 * activate_subscription_period(): a verified payment activates exactly the
 * subscription it names, and only if the learner matches. Server only.
 * Reads happen before this is called; it only writes.
 */
function activatePeriodInTx(
  tx: Transaction,
  sub: Row,
  learnerId: string | null,
  start: Timestamp,
  end: Timestamp,
) {
  if (sub["learner_id"] !== learnerId) fail("LBRS4", "The payment's learner does not match");
  if (end.toMillis() <= start.toMillis()) fail("LBRS4", "Invalid period");
  if (!["pending_payment", "active", "expired"].includes(String(sub["status"]))) {
    fail("LBRS5", "That subscription can't take a payment");
  }
  const from = String(sub["status"]);
  tx.update(ref("subscriptions", sub.id!), {
    status: "active",
    current_period_start: start,
    current_period_end: end,
    updated_at: now(),
  });
  logSubscriptionEvent(
    tx,
    { ...sub, status: "active", current_period_start: start, current_period_end: end },
    "payment_verified",
    from,
    null,
  );
}

export async function activateSubscriptionPeriod(
  subscriptionId: string,
  learnerId: string | null,
  start: Date,
  end: Date,
): Promise<void> {
  await db().runTransaction(async (tx) => {
    const sub = await getRow("subscriptions", subscriptionId, tx);
    if (!sub) fail("LBR03", "Subscription not found");
    activatePeriodInTx(tx, sub, learnerId, Timestamp.fromDate(start), Timestamp.fromDate(end));
  });
}

/** Subscriptions with one status (filtered in memory, so no composite index is needed). */
const subscriptionsWithStatus = (status: string) =>
  rows(col("subscriptions").where("status", "==", status));

/** expire_lapsed_subscriptions(): for the daily job. Returns how many expired. */
export async function expireLapsedSubscriptions(): Promise<number> {
  const due = (await subscriptionsWithStatus("active")).filter((s) => {
    const end = millis(s["current_period_end"]);
    return end !== null && end <= Date.now();
  });
  let count = 0;
  for (const candidate of due) {
    const done = await db().runTransaction(async (tx) => {
      const s = await getRow("subscriptions", candidate.id!, tx);
      const end = millis(s?.["current_period_end"]);
      if (!s || s["status"] !== "active" || end === null || end > Date.now()) return false;
      tx.update(ref("subscriptions", s.id!), { status: "expired", updated_at: now() });
      logSubscriptionEvent(tx, { ...s, status: "expired" }, "expired", "active", null);
      return true;
    });
    if (done) count += 1;
  }
  return count;
}

// --- P9-05: the daily billing job -----------------------------------------------------------

const zaDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-ZA", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Africa/Johannesburg",
  });

/**
 * run_billing_day(): expires lapsed subscriptions, then reminds payers 7 days
 * and 1 day before a period ends, on expiry, and 3 days after an unpaid start.
 * Each reminder goes once per subscription and period (subscription_reminders,
 * keyed subscription_kind_periodEndMillis; 0 for "no period"). Server only.
 */
export async function runBillingDay(): Promise<{ expired: number; reminders: number }> {
  const expired = await expireLapsedSubscriptions();
  const at = Date.now();
  const due = [
    ...(await subscriptionsWithStatus("active")).filter((s) => {
      const end = millis(s["current_period_end"]);
      return end !== null && end >= at && end <= at + 7 * DAY;
    }),
    ...(await subscriptionsWithStatus("expired")).filter(
      (s) => (millis(s["current_period_end"]) ?? 0) > at - 2 * DAY,
    ),
    ...(await subscriptionsWithStatus("pending_payment")).filter((s) => {
      const created = millis(s["created_at"]) ?? at;
      return created < at - 3 * DAY && created > at - 30 * DAY;
    }),
  ];

  let reminders = 0;
  for (const s of due) {
    const end = millis(s["current_period_end"]);
    const kind =
      s["status"] === "expired"
        ? "expired"
        : s["status"] === "pending_payment"
          ? "unpaid_3d"
          : end !== null && end <= at + DAY
            ? "ends_1d"
            : "ends_7d";
    const reminder = ref("subscription_reminders", `${s.id}_${kind}_${end ?? 0}`);
    try {
      await reminder.create({
        subscription_id: s.id,
        kind,
        period_end: end === null ? Timestamp.fromMillis(0) : Timestamp.fromMillis(end),
        sent_at: now(),
      });
    } catch {
      continue; // already reminded for this period
    }
    const plan = await getRow("plans", str(s["plan_id"]));
    const name = learnerName(await learnerRow(String(s["learner_id"])));
    const planName = String(plan?.["name"] ?? "subscription");
    const title =
      kind === "expired"
        ? `${name}'s ${planName} has ended`
        : kind === "unpaid_3d"
          ? `${name}'s ${planName} is waiting for payment`
          : `${name}'s ${planName} ends soon`;
    const body =
      kind === "expired"
        ? `Renew it to keep ${name}'s access.`
        : kind === "unpaid_3d"
          ? `Pay to switch it on for ${name}.`
          : `It ends on ${zaDate(end ?? at)}. Renew to keep ${name}'s access.`;
    await notifyQuietly(
      str(s["payer_user_id"]),
      "family",
      title,
      body,
      "/family/payments",
      "subscription",
      s.id!,
      str(s["institution_id"]),
    );
    reminders += 1;
  }
  return { expired, reminders };
}

// --- P9-03: payments ---------------------------------------------------------------------

/** plan_period_end(): the end of a paid period that starts at `start`. */
export function planPeriodEnd(plan: Row, start: Date): Date {
  switch (plan["billing_interval"]) {
    case "monthly":
      return addMonthsTo(start, 1);
    case "term":
      return addMonthsTo(start, 3);
    case "annual":
      return addMonthsTo(start, 12);
    default:
      return new Date(start.getTime() + (int(plan["duration_days"]) ?? 30) * DAY);
  }
}

const createSubscriptionPayment: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const subId = str(ctx.args["p_subscription_id"]);
  const sub = subId ? await getRow("subscriptions", subId) : null;
  if (!sub || !(await canManageSubscription(ctx, str(sub["learner_id"])))) {
    fail("LBR03", "Subscription not found");
  }
  const learner = await learnerRow(String(sub["learner_id"]));
  const name = learnerName(learner);
  return db().runTransaction(async (tx) => {
    const current = await getRow("subscriptions", sub.id!, tx);
    if (!current || !["pending_payment", "active", "expired"].includes(String(current["status"]))) {
      fail("LBRP5", "This subscription can't be paid for now");
    }
    const plan = await getRow("plans", String(current["plan_id"]), tx);
    // PayFast's minimum is R5; free plans don't go through payment.
    if (!plan || Number(plan["price_cents"]) < 500) fail("LBRP5", "This plan has no payment");

    // Reuse a recent unpaid attempt for the same subscription.
    const recent = (await rows(col("payments").where("subscription_id", "==", current.id), tx))
      .filter(
        (p) =>
          p["status"] === "pending" &&
          (millis(p["created_at"]) ?? 0) > Date.now() - HOUR &&
          Number(p["amount_cents"]) === Number(plan["price_cents"]),
      )
      .sort((a, b) => (millis(b["created_at"]) ?? 0) - (millis(a["created_at"]) ?? 0))[0];
    const payment = recent ?? {
      id: newId(),
      amount_cents: Number(plan["price_cents"]),
      item_name: `${String(plan["name"])} for ${name}`.slice(0, 100),
      learner_id: current["learner_id"],
      subscription_id: current.id,
    };
    if (!recent) {
      tx.create(ref("payments", payment.id!), {
        subscription_id: current.id,
        learner_id: current["learner_id"],
        plan_id: plan.id,
        institution_id: current["institution_id"] ?? null,
        payer_user_id: uid,
        amount_cents: payment["amount_cents"],
        currency: "ZAR",
        item_name: payment["item_name"],
        provider: "payfast",
        status: "pending",
        provider_payment_id: null,
        provider_fee_cents: null,
        period_start: null,
        period_end: null,
        receipt_number: null,
        notices: 0,
        last_outcome: null,
        created_at: Timestamp.now(),
        completed_at: null,
        updated_at: now(),
      });
    }
    return [
      {
        payment_id: payment.id,
        amount_cents: payment["amount_cents"],
        item_name: payment["item_name"],
        learner_id: payment["learner_id"],
        subscription_id: payment["subscription_id"],
      },
    ];
  });
};

export interface PaymentNotice {
  provider: string;
  paymentId: string | null;
  providerPaymentId: string | null;
  /** The provider's status mapped to 'complete', 'failed' or 'cancelled'. */
  status: string;
  amountCents: number | null;
  feeCents: number | null;
  subscriptionId: string | null;
  learnerId: string | null;
  payload: Record<string, unknown> | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * record_payment_notice(): applies a notice the server has already verified
 * with the provider. Checks amount, subscription and learner against OUR
 * record and activates exactly that subscription. Repeats change nothing.
 * Returns 'activated', 'already_done', 'mismatch', 'failed', 'cancelled' or
 * 'unknown_payment'. Server only.
 */
export async function recordPaymentNotice(n: PaymentNotice): Promise<string> {
  const paymentId = n.paymentId && UUID.test(n.paymentId) ? n.paymentId : null;
  let notifyPayer: {
    uid: string;
    item: string;
    end: Date;
    id: string;
    school: string | null;
  } | null = null;

  const outcome = await db().runTransaction(async (tx) => {
    notifyPayer = null;
    // All reads first (Firestore transactions read before they write).
    const pay = paymentId ? await getRow("payments", paymentId, tx) : null;
    const sub = pay ? await getRow("subscriptions", String(pay["subscription_id"]), tx) : null;
    const plan = pay ? await getRow("plans", String(pay["plan_id"]), tx) : null;
    const counter = ref("counters", "receipt_number_seq");
    const counterSnap = pay ? await tx.get(counter) : null;

    let result: string;
    if (!pay) {
      result = "unknown_payment";
    } else if (pay["status"] === "complete") {
      result = "already_done";
    } else if (n.status !== "complete") {
      result = n.status === "cancelled" ? "cancelled" : "failed";
      if (pay["status"] === "pending") {
        tx.update(ref("payments", pay.id!), {
          status: result,
          provider_payment_id: n.providerPaymentId ?? pay["provider_payment_id"] ?? null,
          updated_at: now(),
        });
      }
    } else if (
      n.amountCents !== Number(pay["amount_cents"]) ||
      n.subscriptionId !== pay["subscription_id"] ||
      n.learnerId !== pay["learner_id"]
    ) {
      // Never activate anything on a notice that doesn't match our record.
      result = "mismatch";
      tx.update(ref("payments", pay.id!), {
        status: "mismatch",
        provider_payment_id: n.providerPaymentId,
        updated_at: now(),
      });
    } else {
      if (!sub || !plan) fail("LBR03", "Subscription not found");
      const at = Date.now();
      const currentEnd = millis(sub["current_period_end"]);
      // A renewal paid early starts when the current period ends.
      const early = sub["status"] === "active" && currentEnd !== null && currentEnd > at;
      const start = new Date(early ? (currentEnd as number) : at);
      const end = planPeriodEnd(plan, start);
      const next = Number(counterSnap?.get("value") ?? 0) + 1;
      tx.set(counter, { value: next });
      const year = new Date(at + 2 * HOUR).toISOString().slice(0, 4);
      // Activation is checked before any payment write, so a refusal leaves both unchanged.
      const periodStart = early
        ? ((sub["current_period_start"] as Timestamp | null) ?? Timestamp.fromDate(start))
        : Timestamp.fromDate(start);
      activatePeriodInTx(tx, sub, str(pay["learner_id"]), periodStart, Timestamp.fromDate(end));
      tx.update(ref("payments", pay.id!), {
        status: "complete",
        provider_payment_id: n.providerPaymentId,
        provider_fee_cents: n.feeCents,
        period_start: Timestamp.fromDate(start),
        period_end: Timestamp.fromDate(end),
        completed_at: now(),
        updated_at: now(),
        receipt_number: `LB-${year}-${String(next).padStart(6, "0")}`,
      });
      result = "activated";
      notifyPayer = {
        uid: String(pay["payer_user_id"]),
        item: String(pay["item_name"]),
        end,
        id: pay.id!,
        school: str(pay["institution_id"]),
      };
    }

    const payload = { ...(n.payload ?? {}) };
    delete payload["signature"];
    delete payload["passphrase"];
    tx.create(ref("payment_notices", String(seqId())), {
      payment_id: pay?.id ?? null,
      provider: n.provider,
      provider_status: n.status,
      amount_cents: n.amountCents,
      outcome: result,
      payload,
      received_at: now(),
    });
    if (pay) {
      // Summary for reconciliation (no per-row count queries).
      tx.update(ref("payments", pay.id!), {
        notices: Number(pay["notices"] ?? 0) + 1,
        last_outcome: result,
      });
    }
    return result;
  });

  const told = notifyPayer as {
    uid: string;
    item: string;
    end: Date;
    id: string;
    school: string | null;
  } | null;
  if (told) {
    const until = zaDate(told.end.getTime());
    await notifyQuietly(
      told.uid,
      "family",
      "Payment received",
      `Thank you. ${told.item} is paid until ${until}.`,
      "/family/payments",
      "payment",
      told.id,
      told.school,
    );
  }
  return outcome;
}

/** Learners whose parent this user is (claimed, active guardian records). */
async function myChildIds(uid: string): Promise<string[]> {
  const out = new Set<string>();
  for (const g of await myGuardianIds(uid)) {
    for (const link of await rows(col("learner_guardians").where("guardian_id", "==", g))) {
      out.add(String(link["learner_id"]));
    }
  }
  return [...out];
}

const myPayments: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  if (!(await isAccountActive(uid))) return [];
  const found = new Map<string, Row>();
  for (const p of await rows(col("payments").where("payer_user_id", "==", uid))) {
    found.set(p.id!, p);
  }
  const children = await myChildIds(uid);
  for (let i = 0; i < children.length; i += 30) {
    const chunk = children.slice(i, i + 30);
    for (const p of await rows(col("payments").where("learner_id", "in", chunk))) {
      found.set(p.id!, p);
    }
  }
  // Unfinished attempts disappear after an hour.
  const list = [...found.values()]
    .filter((p) => p["status"] !== "pending" || (millis(p["created_at"]) ?? 0) > Date.now() - HOUR)
    .sort((a, b) => (millis(b["created_at"]) ?? 0) - (millis(a["created_at"]) ?? 0))
    .slice(0, 200);
  const learners = new Map<string, Row | null>();
  for (const id of new Set(list.map((p) => String(p["learner_id"])))) {
    learners.set(id, await learnerRow(id));
  }
  return list
    .filter((p) => learners.get(String(p["learner_id"])))
    .map((p) => {
      const l = learners.get(String(p["learner_id"]))!;
      return {
        id: p.id,
        subscription_id: p["subscription_id"],
        learner_id: p["learner_id"],
        learner_name: `${learnerName(l)} ${String(l["last_name"] ?? "")}`,
        item_name: p["item_name"],
        amount_cents: p["amount_cents"],
        status: p["status"],
        receipt_number: p["receipt_number"] ?? null,
        period_start: iso(p["period_start"]),
        period_end: iso(p["period_end"]),
        created_at: iso(p["created_at"]),
        completed_at: iso(p["completed_at"]),
      };
    });
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const adminPaymentReconciliation: RpcHandler = async (ctx) => {
  await requirePlatformAdmin(ctx);
  const today = new Date().toISOString().slice(0, 10);
  const fromArg = str(ctx.args["p_from"]);
  const toArg = str(ctx.args["p_to"]);
  const from =
    fromArg && DATE.test(fromArg)
      ? Date.parse(`${fromArg}T00:00:00Z`)
      : Date.parse(`${today}T00:00:00Z`) - 30 * DAY;
  const to =
    (toArg && DATE.test(toArg)
      ? Date.parse(`${toArg}T00:00:00Z`)
      : Date.parse(`${today}T00:00:00Z`)) + DAY;
  if (Number.isNaN(from) || Number.isNaN(to)) fail("22007", "Invalid date");
  const list = await rows(
    col("payments")
      .where("created_at", ">=", Timestamp.fromMillis(from))
      .where("created_at", "<", Timestamp.fromMillis(to)),
  );
  return list
    .sort(
      (a, b) =>
        Number(b["status"] === "mismatch") - Number(a["status"] === "mismatch") ||
        (millis(b["created_at"]) ?? 0) - (millis(a["created_at"]) ?? 0),
    )
    .slice(0, 1000)
    .map((p) => ({
      id: p.id,
      created_at: iso(p["created_at"]),
      status: p["status"],
      amount_cents: p["amount_cents"],
      provider_fee_cents: p["provider_fee_cents"] ?? null,
      provider_payment_id: p["provider_payment_id"] ?? null,
      receipt_number: p["receipt_number"] ?? null,
      item_name: p["item_name"],
      notices: Number(p["notices"] ?? 0),
      last_outcome: p["last_outcome"] ?? null,
    }));
};

// --- P9-07 and P9-08: a parent pauses and restores one child's access ------------------------

const openSuspensions = async (learnerId: string, tx?: Transaction) =>
  (await rows(col("learner_suspensions").where("learner_id", "==", learnerId), tx)).filter(
    (s) => s["lifted_at"] === null || s["lifted_at"] === undefined,
  );

/** learner_may_learn(): no open suspension and an active subscription. Server-side, for other modules. */
export async function learnerMayLearn(learnerId: string): Promise<boolean> {
  const open = (await openSuspensions(learnerId)).filter(
    (s) => (millis(s["starts_at"]) ?? 0) <= Date.now(),
  );
  return open.length === 0 && (await learnerIsSubscribed(learnerId));
}

/** The learning-access view (src/domain/learner-access.ts). */
async function accessOf(learnerId: string) {
  const by = [
    ...new Set(
      (await openSuspensions(learnerId))
        .filter((s) => (millis(s["starts_at"]) ?? 0) <= Date.now())
        .map((s) => String(s["source"])),
    ),
  ].sort();
  const subscribed = await learnerIsSubscribed(learnerId);
  return {
    scope: by.length === 0 && subscribed ? "full" : "none",
    subscribed,
    suspended: by.length > 0,
    suspended_by: by,
  };
}

const learnerAccess: RpcHandler = async (ctx) => {
  const learnerId = str(ctx.args["p_learner_id"]);
  if (
    !learnerId ||
    !((await canManageSubscription(ctx, learnerId)) || (await isTheLearner(ctx, learnerId)))
  ) {
    fail("LBR03", "Learner not found");
  }
  return [await accessOf(learnerId)];
};

const suspendMyChild: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const learnerId = str(ctx.args["p_learner_id"]);
  if (!learnerId || !(await isVerifiedParent(ctx, learnerId))) fail("LBR03", "Learner not found");
  const reason = requireReason(ctx.args["p_reason"]);
  if (reason.length > 500) fail("LBR02", "Reason too long");
  const id = newId();
  await db().runTransaction(async (tx) => {
    // One open suspension per learner per party.
    if ((await openSuspensions(learnerId, tx)).some((s) => s["source"] === "guardian")) {
      fail("LBRU1", "Already suspended");
    }
    tx.create(ref("learner_suspensions", id), {
      learner_id: learnerId,
      source: "guardian",
      institution_id: null,
      imposed_by: uid,
      reason,
      starts_at: now(),
      lifted_at: null,
      lifted_by: null,
      lift_note: null,
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        action: "learner.suspend",
        entity_type: "learner",
        entity_id: learnerId,
        after: { source: "guardian", suspension: id },
        reason,
      },
      tx,
    );
  });
  await notifySuspensionChange(
    learnerId,
    "Learning access paused",
    "A parent paused learning access. Records and work are kept, and a parent can restore access.",
  );
  return id;
};

const reactivateMyChild: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const learnerId = str(ctx.args["p_learner_id"]);
  if (!learnerId || !(await isVerifiedParent(ctx, learnerId))) fail("LBR03", "Learner not found");
  const note = trimmed(ctx.args["p_note"]).slice(0, 500) || null;
  await db().runTransaction(async (tx) => {
    const open = (await openSuspensions(learnerId, tx)).find((s) => s["source"] === "guardian");
    if (!open) fail("LBRU2", "Nothing to lift");
    tx.update(ref("learner_suspensions", open.id!), {
      lifted_at: now(),
      lifted_by: uid,
      lift_note: note,
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "self",
        action: "learner.reactivate",
        entity_type: "learner",
        entity_id: learnerId,
        after: { source: "guardian", suspension: open.id },
        reason: note,
      },
      tx,
    );
  });
  await notifySuspensionChange(
    learnerId,
    "Learning access restored",
    "A parent restored learning access, if nothing else is holding it back.",
  );
  return [await accessOf(learnerId)];
};

const learnerSuspensionHistory: RpcHandler = async (ctx) => {
  const learnerId = str(ctx.args["p_learner_id"]);
  if (!learnerId || !(await canManageSubscription(ctx, learnerId))) {
    fail("LBR03", "Learner not found");
  }
  const verified = await isVerifiedParent(ctx, learnerId);
  const list = await rows(col("learner_suspensions").where("learner_id", "==", learnerId));
  return list
    .sort((a, b) => (millis(b["starts_at"]) ?? 0) - (millis(a["starts_at"]) ?? 0))
    .slice(0, 50)
    .map((s) => {
      const guardian = s["source"] === "guardian";
      return {
        id: s.id,
        source: s["source"],
        // A school's or the platform's suspension shows without its reason.
        mine: s["imposed_by"] === ctx.uid || (guardian && verified),
        reason: guardian ? s["reason"] : null,
        starts_at: iso(s["starts_at"]),
        lifted_at: iso(s["lifted_at"]),
        lift_note: guardian ? (s["lift_note"] ?? null) : null,
        open: s["lifted_at"] === null || s["lifted_at"] === undefined,
      };
    });
};

/** What signed-in users may call. Server-only operations are in ../billing-functions.ts. */
export const BILLING_HANDLERS: Record<string, RpcHandler> = {
  // P9-01
  save_plan: savePlan,
  list_plans: listPlans,
  plans_for_learner: plansForLearner,
  // P9-02
  start_subscription: startSubscription,
  cancel_subscription: cancelSubscription,
  learner_has_feature: learnerHasFeature,
  learner_subscriptions: learnerSubscriptions,
  subscription_history: subscriptionHistory,
  // P9-03
  create_subscription_payment: createSubscriptionPayment,
  my_payments: myPayments,
  admin_payment_reconciliation: adminPaymentReconciliation,
  // P9-07, P9-08
  learner_access: learnerAccess,
  suspend_my_child: suspendMyChild,
  reactivate_my_child: reactivateMyChild,
  learner_suspension_history: learnerSuspensionHistory,
};
