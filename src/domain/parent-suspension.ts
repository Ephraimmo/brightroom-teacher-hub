/**
 * How a parent's pause and restore of one child's access shows on screen
 * (tracker P9-07 and P9-08). The rules themselves are in learner-suspensions.ts
 * and learner-access.ts; the database applies the same ones
 * (db/pending/P9-07-learner-suspension.sql, P9-08-learner-reactivation.sql).
 */
import type { SuspensionSource } from "./learner-suspensions";

/** A learner's access today. */
export interface LearnerAccessView {
  scope: "full" | "assessment_in_progress_only" | "none";
  subscribed: boolean;
  suspended: boolean;
  /** Who holds an open suspension. */
  suspendedBy: SuspensionSource[];
}

export interface SuspensionHistoryEntry {
  id: string;
  source: SuspensionSource;
  /** The parent's own side; the reason is only shown for these. */
  mine: boolean;
  reason: string | null;
  startsAt: string;
  liftedAt: string | null;
  liftNote: string | null;
  open: boolean;
}

export const SOURCE_LABELS: Record<SuspensionSource, string> = {
  guardian: "a parent",
  institution: "the school",
  platform: "LearnBridge",
};

/** Why access is or isn't available, in plain words. */
export function accessSummary(a: LearnerAccessView): {
  tone: "success" | "warning" | "danger";
  text: string;
} {
  if (a.scope === "full") return { tone: "success", text: "Learning access is on." };
  const parts: string[] = [];
  if (a.suspendedBy.length > 0) {
    parts.push(`paused by ${a.suspendedBy.map((s) => SOURCE_LABELS[s]).join(" and ")}`);
  }
  if (!a.subscribed) parts.push("there's no active subscription");
  return {
    tone: a.suspended ? "warning" : "danger",
    text: `Learning access is off: ${parts.join(", and ")}.`,
  };
}

/** After a parent restores access: what's still in the way, if anything. */
export function restoreOutcome(a: LearnerAccessView): string {
  if (a.scope === "full") return "Access is back on. Nothing was lost or recreated.";
  const others = a.suspendedBy.filter((s) => s !== "guardian");
  const parts: string[] = [];
  if (others.length > 0)
    parts.push(
      `${others.map((s) => SOURCE_LABELS[s]).join(" and ")} still ${others.length > 1 ? "have" : "has"} access paused, which a parent can't lift`,
    );
  if (!a.subscribed)
    parts.push("the child has no active subscription, so choose or pay for a plan");
  return `Your pause is lifted, but access stays off because ${parts.join(", and ")}.`;
}

const SETUP_MISSING =
  "Pausing access isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function suspensionError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRU1":
      return "This child's access is already paused by a parent.";
    case "LBRU2":
      return "There's no pause from a parent to lift.";
    case "LBR02":
      return "Give a reason (3 to 500 characters).";
    case "LBR03":
      return "That child couldn't be found on your account. Your email address must be confirmed and linked to the child.";
    case "42501":
      return "You don't have permission to do that.";
    case "PGRST202":
    case "42P01":
      return SETUP_MISSING;
    default:
      return "That didn't work. Please try again.";
  }
}
