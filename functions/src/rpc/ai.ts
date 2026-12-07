/**
 * AI policy, allowances and request log (tracker P10-01).
 *
 * The model call itself happens on the web server (src/lib/ai/), where the
 * provider key lives; it never reaches the browser or this function. Before
 * every call the server asks `ai_begin` as the signed-in person, which checks:
 *   1. the platform switch, the feature and the person's role (platform admin);
 *   2. the school's own switch, features and roles (school admin);
 *   3. for learners: a current plan with an AI allowance, and no test or exam
 *      in progress (AI is off while a learner is sitting one);
 *   4. the monthly allowance (the plan's ai_questions_month for learners, the
 *      platform's staff limit for staff) and the daily limit.
 * It records the request (metadata only: never the question or the answer)
 * and counts it. `ai_finish` records the outcome; a request that failed or was
 * answered by the safety rules instead of the model is given back.
 *
 * Collections:
 *   ai_settings/platform            enabled, features{}, roles{}, staff_month_limit, daily_limit
 *   ai_school_settings/{school}     enabled, features{}, roles{}
 *   ai_usage/{uid_yyyy-mm}          count (this month)
 *   ai_usage_days/{uid_yyyy-mm-dd}  count (today, Johannesburg time)
 *   ai_requests/{id}                user_id, institution_id, feature, audience, month, status,
 *                                   reason, outcome, flags[], input_chars, output_chars, tokens,
 *                                   provider, model, created_at, finished_at
 *
 * AI is OFF until a platform admin switches it on. Not tested (developed only).
 */
import type { Transaction } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  col,
  db,
  docId,
  getRow,
  int,
  isAccountActive,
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
import { learnerEntitlements } from "./billing.js";
import { tutorBlock, type TutorBlock } from "./ai-tutor.js";
import { activeEnrolment } from "./learners.js";
import { adminActorRole, hasInstitutionRole, isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

export const AI_FEATURES = ["tutor", "quiz", "assistant"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
export const AI_AUDIENCES = ["learner", "teacher", "school_admin"] as const;
export type AiAudience = (typeof AI_AUDIENCES)[number];

/** Who each feature is for: the tutor (P10-02) for learners, the rest for staff. */
const FEATURE_AUDIENCES: Record<AiFeature, readonly AiAudience[]> = {
  tutor: ["learner"],
  quiz: ["teacher", "school_admin"],
  assistant: ["teacher", "school_admin"],
};

const OUTCOMES = [
  "answered",
  "output_blocked",
  "safety_redirect",
  "provider_failed",
  "provider_off",
] as const;
/** Outcomes that give the request back to the person's allowance. */
const REFUNDED = new Set(["safety_redirect", "provider_failed", "provider_off"]);

const isFeature = (v: unknown): v is AiFeature =>
  typeof v === "string" && (AI_FEATURES as readonly string[]).includes(v);
const isAudience = (v: unknown): v is AiAudience =>
  typeof v === "string" && (AI_AUDIENCES as readonly string[]).includes(v);

interface PlatformSettings {
  enabled: boolean;
  features: Record<AiFeature, boolean>;
  roles: Record<AiAudience, boolean>;
  staff_month_limit: number;
  daily_limit: number;
}

interface SchoolSettings {
  enabled: boolean;
  features: Record<AiFeature, boolean>;
  roles: Record<AiAudience, boolean>;
}

const allOn = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, true])) as Record<K, boolean>;

/** Off until a platform admin switches it on. */
const PLATFORM_DEFAULTS: PlatformSettings = {
  enabled: false,
  features: allOn(AI_FEATURES),
  roles: allOn(AI_AUDIENCES),
  staff_month_limit: 300,
  daily_limit: 40,
};

/** A school follows the platform until its admin changes something. */
const SCHOOL_DEFAULTS: SchoolSettings = {
  enabled: true,
  features: allOn(AI_FEATURES),
  roles: allOn(AI_AUDIENCES),
};

function switches<K extends string>(
  keys: readonly K[],
  saved: unknown,
  fallback: Record<K, boolean>,
) {
  const s = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  return Object.fromEntries(
    keys.map((k) => [k, typeof s[k] === "boolean" ? s[k] : fallback[k]]),
  ) as Record<K, boolean>;
}

async function platformSettings(tx?: Transaction): Promise<PlatformSettings> {
  const r = await getRow("ai_settings", "platform", tx);
  const d = PLATFORM_DEFAULTS;
  return {
    enabled: typeof r?.["enabled"] === "boolean" ? r["enabled"] : d.enabled,
    features: switches(AI_FEATURES, r?.["features"], d.features),
    roles: switches(AI_AUDIENCES, r?.["roles"], d.roles),
    staff_month_limit: int(r?.["staff_month_limit"]) ?? d.staff_month_limit,
    daily_limit: int(r?.["daily_limit"]) ?? d.daily_limit,
  };
}

async function schoolSettings(school: string, tx?: Transaction): Promise<SchoolSettings> {
  const r = await getRow("ai_school_settings", school, tx);
  const d = SCHOOL_DEFAULTS;
  return {
    enabled: typeof r?.["enabled"] === "boolean" ? r["enabled"] : d.enabled,
    features: switches(AI_FEATURES, r?.["features"], d.features),
    roles: switches(AI_AUDIENCES, r?.["roles"], d.roles),
  };
}

/** Johannesburg (UTC+2, no daylight saving) month and day. */
function periods(ms = Date.now()) {
  const day = new Date(ms + 2 * 3600_000).toISOString().slice(0, 10);
  return { month: day.slice(0, 7), day };
}

/** Age band for the safety instructions, from a grade code such as "G09" or "GR". */
export function ageBand(grade: string | null): "foundation" | "intermediate" | "senior" | "fet" {
  const n = grade && /R$/i.test(grade) ? 0 : Number((grade ?? "").replace(/\D/g, "") || 12);
  if (n <= 3) return "foundation";
  if (n <= 6) return "intermediate";
  if (n <= 9) return "senior";
  return "fet";
}

/** A learner with a test or exam open: AI is off until it's handed in. */
async function sittingInProgress(learnerId: string): Promise<boolean> {
  const open = await rows(
    col("assessment_attempts")
      .where("learner_id", "==", learnerId)
      .where("submitted_at", "==", null),
  );
  const t = Date.now();
  return open.some((a) => {
    const deadline = a["deadline_at"] as { toMillis?: () => number } | null;
    return !deadline?.toMillis || deadline.toMillis() > t;
  });
}

export type AiRefusal =
  | "signed_out"
  | "not_member"
  | "off"
  | "feature_off"
  | "role_off"
  | "school_off"
  | "no_allowance"
  | "exam"
  | "month_limit"
  | "day_limit"
  | TutorBlock;

interface Evaluation {
  allowed: boolean;
  reason: AiRefusal | null;
  learnerId: string | null;
  grade: string | null;
  monthLimit: number;
  dailyLimit: number;
}

/** Everything except the counts: may this person use this feature here at all? */
async function evaluate(
  ctx: RpcContext,
  feature: AiFeature,
  school: string,
  audience: AiAudience,
  subject: string | null = null,
): Promise<Evaluation> {
  const no = (reason: AiRefusal): Evaluation => ({
    allowed: false,
    reason,
    learnerId: null,
    grade: null,
    monthLimit: 0,
    dailyLimit: 0,
  });
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return no("signed_out");
  if (!FEATURE_AUDIENCES[feature].includes(audience)) return no("role_off");

  let learnerId: string | null = null;
  let grade: string | null = null;
  if (audience === "learner") {
    const mine = await rows(col("learners").where("user_id", "==", ctx.uid).limit(1));
    const l = mine[0];
    const enrolment = l ? await activeEnrolment(l.id!, school) : null;
    if (!l || !enrolment) return no("not_member");
    learnerId = l.id!;
    grade = str(enrolment["grade_code"]) ?? str(l["grade_code"]);
  } else if (audience === "teacher") {
    if (!(await hasInstitutionRole(ctx, school, ["teacher", "school_admin"]))) {
      return no("not_member");
    }
  } else if (!(await isSchoolAdmin(ctx, school))) {
    return no("not_member");
  }

  const p = await platformSettings();
  if (!p.enabled) return no("off");
  if (!p.features[feature]) return no("feature_off");
  if (!p.roles[audience]) return no("role_off");
  const s = await schoolSettings(school);
  if (!s.enabled || !s.features[feature] || !s.roles[audience]) return no("school_off");

  let monthLimit = p.staff_month_limit;
  if (learnerId) {
    monthLimit = (await learnerEntitlements(learnerId)).ai_questions_month;
    if (monthLimit <= 0) return no("no_allowance");
    if (await sittingInProgress(learnerId)) return no("exam");
    // P10-02: a parent or the class's teacher may have switched the tutor off.
    if (feature === "tutor") {
      const block = await tutorBlock(learnerId, school, subject);
      if (block) return no(block);
    }
  }
  return {
    allowed: true,
    reason: null,
    learnerId,
    grade,
    monthLimit,
    dailyLimit: p.daily_limit,
  };
}

const usageRef = (uid: string, month: string) => ref("ai_usage", docId(uid, month));
const dayRef = (uid: string, day: string) => ref("ai_usage_days", docId(uid, day));
const countOf = (r: Row | null) => Number(r?.["count"] ?? 0);

function args(ctx: RpcContext) {
  const feature = ctx.args["p_feature"];
  const audience = ctx.args["p_audience"];
  const school = trimmed(ctx.args["p_institution_id"]);
  if (!isFeature(feature)) fail("LBRA1", "Unknown AI feature", "feature");
  if (!isAudience(audience)) fail("LBRA1", "Unknown audience", "audience");
  if (!school) fail("LBRA1", "Choose a school", "institution_id");
  const subject = trimmed(ctx.args["p_subject"]) || null;
  return { feature, audience, school, subject };
}

// --- Handlers ------------------------------------------------------------------------------------

/** my_ai_access(p_feature, p_institution_id, p_audience): for showing or hiding AI help. */
const myAiAccess: RpcHandler = async (ctx) => {
  const { feature, audience, school, subject } = args(ctx);
  const e = await evaluate(ctx, feature, school, audience, subject);
  if (!e.allowed || !ctx.uid) {
    return { allowed: false, reason: e.reason, month_limit: 0, month_used: 0 };
  }
  const { month, day } = periods();
  const used = countOf(await getRow("ai_usage", docId(ctx.uid, month)));
  const today = countOf(await getRow("ai_usage_days", docId(ctx.uid, day)));
  const reason: AiRefusal | null =
    used >= e.monthLimit ? "month_limit" : today >= e.dailyLimit ? "day_limit" : null;
  return { allowed: reason === null, reason, month_limit: e.monthLimit, month_used: used };
};

/**
 * ai_begin(p_feature, p_institution_id, p_audience): called by the web server
 * just before a model call. Counts the request, or says why it can't be made.
 */
const aiBegin: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const { feature, audience, school, subject } = args(ctx);
  const e = await evaluate(ctx, feature, school, audience, subject);
  const { month, day } = periods();
  const base = {
    user_id: uid,
    institution_id: school,
    feature,
    audience,
    month,
    outcome: null,
    flags: [],
    input_chars: 0,
    output_chars: 0,
    tokens: null,
    provider: null,
    model: null,
    created_at: now(),
    finished_at: null,
  };
  if (!e.allowed) {
    await ref("ai_requests", newId()).create({ ...base, status: "refused", reason: e.reason });
    return { allowed: false, reason: e.reason };
  }
  const id = newId();
  const result = await db().runTransaction(async (tx) => {
    const used = countOf(await getRow("ai_usage", docId(uid, month), tx));
    const today = countOf(await getRow("ai_usage_days", docId(uid, day), tx));
    const reason: AiRefusal | null =
      used >= e.monthLimit ? "month_limit" : today >= e.dailyLimit ? "day_limit" : null;
    if (reason) {
      tx.create(ref("ai_requests", id), { ...base, status: "refused", reason });
      return { allowed: false, reason };
    }
    tx.set(usageRef(uid, month), { user_id: uid, month, count: used + 1, updated_at: now() });
    tx.set(dayRef(uid, day), { user_id: uid, day, count: today + 1, updated_at: now() });
    tx.create(ref("ai_requests", id), { ...base, status: "started", reason: null });
    return {
      allowed: true,
      reason: null,
      request_id: id,
      audience,
      age_band: audience === "learner" ? ageBand(e.grade) : "adult",
      grade_code: e.grade,
      month_limit: e.monthLimit,
      month_remaining: e.monthLimit - used - 1,
    };
  });
  return result;
};

/** ai_finish(p_request_id, p_outcome, p_flags, p_input_chars, p_output_chars, p_tokens, p_provider, p_model) */
const aiFinish: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const a = ctx.args;
  const id = str(a["p_request_id"]);
  const outcome = String(a["p_outcome"] ?? "");
  if (!(OUTCOMES as readonly string[]).includes(outcome))
    fail("LBRA1", "Unknown outcome", "outcome");
  const flags = Array.isArray(a["p_flags"])
    ? (a["p_flags"] as unknown[])
        .map(String)
        .filter((f) => /^[a-z_]{1,40}$/.test(f))
        .slice(0, 10)
    : [];
  const clamp = (v: unknown, max: number) => Math.min(Math.max(int(v) ?? 0, 0), max);
  await db().runTransaction(async (tx) => {
    const r = id ? await getRow("ai_requests", id, tx) : null;
    if (!r || r["user_id"] !== uid) fail("LBR03", "Request not found");
    if (r["status"] !== "started") return;
    const month = String(r["month"]);
    const refund = REFUNDED.has(outcome);
    const usage = refund ? await getRow("ai_usage", docId(uid, month), tx) : null;
    if (refund && usage) {
      tx.update(usageRef(uid, month), {
        count: Math.max(countOf(usage) - 1, 0),
        updated_at: now(),
      });
    }
    tx.update(ref("ai_requests", id!), {
      status: "finished",
      outcome,
      flags,
      input_chars: clamp(a["p_input_chars"], 100_000),
      output_chars: clamp(a["p_output_chars"], 100_000),
      tokens:
        a["p_tokens"] === null || a["p_tokens"] === undefined
          ? null
          : clamp(a["p_tokens"], 10_000_000),
      provider: (str(a["p_provider"]) ?? "").slice(0, 40) || null,
      model: (str(a["p_model"]) ?? "").slice(0, 80) || null,
      finished_at: now(),
    });
  });
  return null;
};

function settingsOut(s: PlatformSettings | SchoolSettings) {
  return { ...s };
}

/** ai_settings(): platform admins. */
const aiSettings: RpcHandler = async (ctx) => {
  await requirePlatformAdmin(ctx);
  return settingsOut(await platformSettings());
};

function readSwitches<K extends string>(keys: readonly K[], v: unknown, field: string) {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail("LBRA1", "Invalid switches", field);
  const o = v as Record<string, unknown>;
  if (!keys.every((k) => typeof o[k] === "boolean")) fail("LBRA1", "Invalid switches", field);
  return Object.fromEntries(keys.map((k) => [k, o[k] as boolean])) as Record<K, boolean>;
}

/** set_ai_settings(p_enabled, p_features, p_roles, p_staff_month_limit, p_daily_limit) */
const setAiSettings: RpcHandler = async (ctx) => {
  const uid = await requirePlatformAdmin(ctx);
  const a = ctx.args;
  if (typeof a["p_enabled"] !== "boolean") fail("LBRA1", "Invalid switch", "enabled");
  const staff = int(a["p_staff_month_limit"]);
  const daily = int(a["p_daily_limit"]);
  if (staff === null || staff < 0 || staff > 100_000)
    fail("LBRA1", "Invalid limit", "staff_month_limit");
  if (daily === null || daily < 1 || daily > 1000) fail("LBRA1", "Invalid limit", "daily_limit");
  const next: PlatformSettings = {
    enabled: a["p_enabled"],
    features: readSwitches(AI_FEATURES, a["p_features"], "features"),
    roles: readSwitches(AI_AUDIENCES, a["p_roles"], "roles"),
    staff_month_limit: staff,
    daily_limit: daily,
  };
  await db().runTransaction(async (tx) => {
    const before = await platformSettings(tx);
    tx.set(ref("ai_settings", "platform"), { ...next, updated_by: uid, updated_at: now() });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: "platform_admin",
        action: "ai.settings",
        entity_type: "ai_settings",
        entity_id: "platform",
        before: { ...before },
        after: { ...next },
      },
      tx,
    );
  });
  return null;
};

/** school_ai_settings(p_institution_id): the school's switches and the platform's, read-only. */
const schoolAiSettings: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  await adminActorRole(ctx, school);
  const p = await platformSettings();
  return {
    school: settingsOut(await schoolSettings(school)),
    platform: { enabled: p.enabled, features: p.features, roles: p.roles },
  };
};

/** set_school_ai_settings(p_institution_id, p_enabled, p_features, p_roles) */
const setSchoolAiSettings: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const a = ctx.args;
  const school = trimmed(a["p_institution_id"]);
  const role = await adminActorRole(ctx, school);
  if (typeof a["p_enabled"] !== "boolean") fail("LBRA1", "Invalid switch", "enabled");
  const next: SchoolSettings = {
    enabled: a["p_enabled"],
    features: readSwitches(AI_FEATURES, a["p_features"], "features"),
    roles: readSwitches(AI_AUDIENCES, a["p_roles"], "roles"),
  };
  await db().runTransaction(async (tx) => {
    const before = await schoolSettings(school, tx);
    tx.set(ref("ai_school_settings", school), {
      ...next,
      institution_id: school,
      updated_by: uid,
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: uid,
        actor_role: role,
        institution_id: school,
        action: "ai.school_settings",
        entity_type: "institution",
        entity_id: school,
        before: { ...before },
        after: { ...next },
      },
      tx,
    );
  });
  return null;
};

/**
 * ai_usage_summary(p_institution_id | null): this month's requests in numbers
 * (never their content). A school's admins see their school; platform admins
 * see a school or everything.
 */
const aiUsageSummary: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]) || null;
  if (school) await adminActorRole(ctx, school);
  else await requirePlatformAdmin(ctx);
  const { month } = periods();
  let q = col("ai_requests").where("month", "==", month);
  if (school) q = q.where("institution_id", "==", school);
  const list = await rows(q);
  const count = (pick: (r: Row) => string | null) => {
    const out: Record<string, number> = {};
    for (const r of list) {
      const k = pick(r);
      if (k) out[k] = (out[k] ?? 0) + 1;
    }
    return out;
  };
  const answered = list.filter((r) => r["outcome"] === "answered");
  return {
    month,
    requests: list.filter((r) => r["status"] !== "refused").length,
    answered: answered.length,
    people: new Set(list.map((r) => r["user_id"])).size,
    by_feature: count((r) => (r["status"] === "refused" ? null : String(r["feature"]))),
    by_audience: count((r) => (r["status"] === "refused" ? null : String(r["audience"]))),
    by_outcome: count((r) => str(r["outcome"])),
    refused: count((r) => (r["status"] === "refused" ? String(r["reason"]) : null)),
    flagged: count((r) =>
      Array.isArray(r["flags"]) && r["flags"].length ? String(r["flags"][0]) : null,
    ),
    tokens: answered.reduce((s, r) => s + Number(r["tokens"] ?? 0), 0),
    updated_at: new Date().toISOString(),
  };
};

export const AI_HANDLERS: Record<string, RpcHandler> = {
  my_ai_access: myAiAccess,
  ai_begin: aiBegin,
  ai_finish: aiFinish,
  ai_settings: aiSettings,
  set_ai_settings: setAiSettings,
  school_ai_settings: schoolAiSettings,
  set_school_ai_settings: setSchoolAiSettings,
  ai_usage_summary: aiUsageSummary,
};
