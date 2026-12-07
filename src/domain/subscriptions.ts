/**
 * How a learner's subscriptions show on screen (tracker P9-02). The status
 * rules themselves are in subscription-lifecycle.ts; the database applies the
 * same ones (db/pending/P9-02-subscriptions.sql).
 */
import type { LearnerSubscriptionStatus } from "./learner-subscriptions";
import type { BillingInterval } from "./plans";

export type SubscriptionEventType =
  "started" | "payment_verified" | "expired" | "suspended" | "resumed" | "cancelled";

export interface LearnerSubscriptionView {
  id: string;
  planId: string;
  planName: string;
  priceCents: number;
  interval: BillingInterval;
  durationDays: number | null;
  status: LearnerSubscriptionStatus;
  periodStart: string | null;
  periodEnd: string | null;
  autoRenew: boolean;
  /** The signed-in person started it. */
  payerIsMe: boolean;
  createdAt: string;
  /** The school whose package it is; null for platform plans. */
  institutionName: string | null;
}

export interface SubscriptionHistoryEntry {
  occurredAt: string;
  planName: string;
  event: SubscriptionEventType;
  fromStatus: string | null;
  toStatus: string;
  periodStart: string | null;
  periodEnd: string | null;
  note: string | null;
}

export const STATUS_LABELS: Record<LearnerSubscriptionStatus, string> = {
  active: "Active",
  pending_payment: "Waiting for payment",
  expired: "Expired",
  suspended: "Suspended",
  cancelled: "Cancelled",
};

export type StatusTone = "success" | "warning" | "danger" | "neutral" | "info";

export const STATUS_TONES: Record<LearnerSubscriptionStatus, StatusTone> = {
  active: "success",
  pending_payment: "warning",
  expired: "danger",
  suspended: "warning",
  cancelled: "neutral",
};

export const EVENT_LABELS: Record<SubscriptionEventType, string> = {
  started: "Subscription started",
  payment_verified: "Payment received",
  expired: "Period ended",
  suspended: "Suspended",
  resumed: "Resumed",
  cancelled: "Cancelled",
};

/** A live subscription can't be started again on the same plan. */
export const isLive = (status: LearnerSubscriptionStatus): boolean =>
  status === "pending_payment" || status === "active" || status === "suspended";

/** "5 Mar 2026" for a timestamp, in South African time. */
export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Johannesburg",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

/** "Paid until 5 Mar 2026", "Waiting for the first payment" and so on. */
export function periodText(
  s: Pick<LearnerSubscriptionView, "status" | "periodStart" | "periodEnd">,
): string {
  if (s.status === "pending_payment") return "Waiting for the first payment";
  if (!s.periodEnd) return "";
  if (s.status === "active") return `Paid until ${formatDate(s.periodEnd)}`;
  if (s.status === "expired") return `Ended ${formatDate(s.periodEnd)}`;
  if (s.status === "suspended") return `Paid until ${formatDate(s.periodEnd)}, on hold`;
  return "";
}

const SETUP_MISSING =
  "Subscriptions aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function subscriptionError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRS2":
      return "This child already has a subscription on that plan.";
    case "LBRS3":
      return "That plan isn't open to this child (their grade, their school, or it's switched off).";
    case "LBRS5":
      return "That subscription can't be changed any more.";
    case "LBR02":
      return "Give a reason (at least 3 characters).";
    case "LBR03":
      return "That couldn't be found.";
    case "42501":
      return "You don't have permission to do that.";
    case "PGRST202":
    case "42P01":
      return SETUP_MISSING;
    default:
      return "That didn't work. Please try again.";
  }
}
