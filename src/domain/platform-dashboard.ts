/**
 * The platform (super administrator) dashboard (tracker P4-01). The numbers
 * come from admin_platform_summary() (db/pending/P4-01-platform-dashboard.sql),
 * which only platform admins can call. This file holds the pure rules: what
 * needs attention, how healthy a service is, and how to word counts.
 */
import type { StatusTone } from "@/components/design/status-pill";
import type { InstitutionStatus, InstitutionType } from "./schools";

export interface PlatformSchoolRow {
  id: string;
  name: string;
  type: InstitutionType;
  status: InstitutionStatus;
  province: string | null;
  createdAt: string;
  staff: number;
  learners: number;
  classes: number;
}

export interface PlatformSummary {
  generatedAt: string;
  accounts: {
    total: number;
    active: number;
    suspended: number;
    deactivated: number;
    newLast30Days: number;
    /** Active accounts that hold no role that works (waiting for access). */
    withoutRole: number;
  };
  /** Active accounts holding each role (one person can hold several). */
  roles: {
    platform_admin: number;
    school_admin: number;
    teacher: number;
    parent: number;
    learner: number;
  };
  security: { privileged: number; privilegedWithoutMfa: number };
  schools: {
    total: number;
    pending: number;
    active: number;
    suspended: number;
    closed: number;
    newLast30Days: number;
  };
  invitations: { open: number; expiringSoon: number };
  learners: { total: number; enrolled: number; withLogin: number; withoutParent: number };
  classes: number;
  activity: { last24Hours: number; last7Days: number; lastChangeAt: string | null };
  institutions: PlatformSchoolRow[];
}

/** "1 school", "3 schools". */
export function countOf(n: number, singular: string, plural = `${singular}s`): string {
  return `${n.toLocaleString("en-ZA")} ${n === 1 ? singular : plural}`;
}

/** Share of `part` in `whole` as a whole percentage, or null when there's nothing to share. */
export function percentOf(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((Math.min(part, whole) / whole) * 100);
}

export interface AttentionItem {
  id: string;
  tone: Extract<StatusTone, "warning" | "danger" | "info">;
  text: string;
  /** The page where it can be dealt with. */
  to: string;
  action: string;
}

/**
 * What a platform admin should look at first, most urgent first. Empty when
 * nothing needs doing.
 */
export function attentionItems(s: PlatformSummary): AttentionItem[] {
  const items: AttentionItem[] = [];
  const missingMfa = s.security.privilegedWithoutMfa;
  if (missingMfa > 0) {
    items.push({
      id: "mfa",
      tone: "danger",
      text: `${countOf(missingMfa, "administrator")} ${missingMfa === 1 ? "hasn't" : "haven't"} set up two-step sign-in, so their admin tools stay locked.`,
      to: "/admin/people",
      action: "Open People",
    });
  }
  if (s.schools.pending > 0) {
    items.push({
      id: "pending-schools",
      tone: "warning",
      text: `${countOf(s.schools.pending, "school")} ${s.schools.pending === 1 ? "is" : "are"} waiting for approval.`,
      to: "/admin/institutions",
      action: "Open Schools",
    });
  }
  if (s.invitations.expiringSoon > 0) {
    items.push({
      id: "expiring-invitations",
      tone: "warning",
      text: `${countOf(s.invitations.expiringSoon, "invitation")} to join a school ${s.invitations.expiringSoon === 1 ? "expires" : "expire"} within 3 days.`,
      to: "/admin/institutions",
      action: "Open Schools",
    });
  }
  if (s.accounts.withoutRole > 0) {
    items.push({
      id: "without-role",
      tone: "info",
      text: `${countOf(s.accounts.withoutRole, "account")} ${s.accounts.withoutRole === 1 ? "has" : "have"} signed up but can't use any area yet.`,
      to: "/admin/people",
      action: "Open People",
    });
  }
  if (s.learners.withoutParent > 0) {
    items.push({
      id: "learners-without-parent",
      tone: "info",
      text: `${countOf(s.learners.withoutParent, "learner")} ${s.learners.withoutParent === 1 ? "has" : "have"} no parent or guardian linked.`,
      to: "/admin/institutions",
      action: "Open Schools",
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Service health

export type HealthState = "ok" | "slow" | "down" | "setup" | "demo" | "not-set-up";

export interface HealthCheck {
  id: string;
  label: string;
  state: HealthState;
  /** Round trip in milliseconds, when it was measured. */
  latencyMs: number | null;
  detail: string;
}

/** Slower than this (ms) and a service counts as slow. */
export const SLOW_AFTER_MS = 1500;

/** How a measured round trip reads: under SLOW_AFTER_MS is fine. */
export function healthFromLatency(latencyMs: number): Extract<HealthState, "ok" | "slow"> {
  return latencyMs < SLOW_AFTER_MS ? "ok" : "slow";
}

export const HEALTH_LABELS: Record<HealthState, string> = {
  ok: "Working",
  slow: "Slow",
  down: "Not responding",
  setup: "Update needed",
  demo: "Demo",
  "not-set-up": "Not set up yet",
};

export const HEALTH_TONES: Record<HealthState, StatusTone> = {
  ok: "success",
  slow: "warning",
  down: "danger",
  setup: "warning",
  demo: "info",
  "not-set-up": "neutral",
};

/**
 * Services that later tracker tasks connect. Listed so an admin can see what
 * isn't running yet, instead of assuming it is.
 */
export const UPCOMING_SERVICES: readonly HealthCheck[] = [
  {
    id: "messaging",
    label: "Email and SMS",
    state: "not-set-up",
    latencyMs: null,
    detail: "Notifications by email and SMS come with tracker task P4-08.",
  },
  {
    id: "video",
    label: "Live video classes",
    state: "not-set-up",
    latencyMs: null,
    detail: "A video provider is chosen and connected in tracker task P6-01.",
  },
  {
    id: "payments",
    label: "Payments",
    state: "not-set-up",
    latencyMs: null,
    detail: "The payment gateway (sandbox first) comes with tracker task P9-03.",
  },
];

// ---------------------------------------------------------------------------
// Turning the database's JSON into the shape above

type Json = Record<string, unknown>;

const num = (o: Json | undefined, key: string): number => Number(o?.[key] ?? 0) || 0;
const obj = (o: Json, key: string): Json => (o[key] as Json | undefined) ?? {};

export function parsePlatformSummary(raw: unknown): PlatformSummary {
  const o = (raw ?? {}) as Json;
  const accounts = obj(o, "accounts");
  const roles = obj(o, "roles");
  const security = obj(o, "security");
  const schools = obj(o, "schools");
  const invitations = obj(o, "invitations");
  const learners = obj(o, "learners");
  const activity = obj(o, "activity");
  const rows = Array.isArray(o["institutions"]) ? (o["institutions"] as Json[]) : [];
  return {
    generatedAt: String(o["generated_at"] ?? new Date().toISOString()),
    accounts: {
      total: num(accounts, "total"),
      active: num(accounts, "active"),
      suspended: num(accounts, "suspended"),
      deactivated: num(accounts, "deactivated"),
      newLast30Days: num(accounts, "new_last_30_days"),
      withoutRole: num(accounts, "without_role"),
    },
    roles: {
      platform_admin: num(roles, "platform_admin"),
      school_admin: num(roles, "school_admin"),
      teacher: num(roles, "teacher"),
      parent: num(roles, "parent"),
      learner: num(roles, "learner"),
    },
    security: {
      privileged: num(security, "privileged"),
      privilegedWithoutMfa: num(security, "privileged_without_mfa"),
    },
    schools: {
      total: num(schools, "total"),
      pending: num(schools, "pending"),
      active: num(schools, "active"),
      suspended: num(schools, "suspended"),
      closed: num(schools, "closed"),
      newLast30Days: num(schools, "new_last_30_days"),
    },
    invitations: {
      open: num(invitations, "open"),
      expiringSoon: num(invitations, "expiring_soon"),
    },
    learners: {
      total: num(learners, "total"),
      enrolled: num(learners, "enrolled"),
      withLogin: num(learners, "with_login"),
      withoutParent: num(learners, "without_parent"),
    },
    classes: Number(o["classes"] ?? 0) || 0,
    activity: {
      last24Hours: num(activity, "last_24_hours"),
      last7Days: num(activity, "last_7_days"),
      lastChangeAt: (activity["last_change_at"] as string | null | undefined) ?? null,
    },
    institutions: rows.map((r) => ({
      id: String(r["id"]),
      name: String(r["name"] ?? ""),
      type: r["type"] as InstitutionType,
      status: r["status"] as InstitutionStatus,
      province: (r["province"] as string | null | undefined) ?? null,
      createdAt: String(r["created_at"] ?? ""),
      staff: num(r, "staff"),
      learners: num(r, "learners"),
      classes: num(r, "classes"),
    })),
  };
}
