/**
 * Per-learner subscription calls (P9-02, db/pending/P9-02-subscriptions.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import type { BillingInterval } from "@/domain/plans";
import type { LearnerSubscriptionStatus } from "@/domain/learner-subscriptions";
import type {
  LearnerSubscriptionView,
  SubscriptionEventType,
  SubscriptionHistoryEntry,
} from "@/domain/subscriptions";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P9-02): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown) =>
  v === null || v === undefined ? null : new Date(String(v)).toISOString();

/** One learner's subscriptions, newest live ones first. */
export async function listLearnerSubscriptions(
  learnerId: string,
): Promise<LearnerSubscriptionView[]> {
  if (isDemo()) return demo.listLearnerSubscriptions(learnerId);
  const { data, error } = await db.rpc("learner_subscriptions", { p_learner_id: learnerId });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    planId: String(r["plan_id"]),
    planName: String(r["plan_name"]),
    priceCents: Number(r["price_cents"]),
    interval: String(r["billing_interval"]) as BillingInterval,
    durationDays:
      r["duration_days"] === null || r["duration_days"] === undefined
        ? null
        : Number(r["duration_days"]),
    status: String(r["status"]) as LearnerSubscriptionStatus,
    periodStart: iso(r["current_period_start"]),
    periodEnd: iso(r["current_period_end"]),
    autoRenew: Boolean(r["auto_renew"]),
    payerIsMe: Boolean(r["payer_is_me"]),
    createdAt: String(r["created_at"]),
    institutionName: str(r["institution_name"]),
  }));
}

/** Start a subscription for this one learner. It waits for payment. Returns its id. */
export async function startSubscription(learnerId: string, planId: string): Promise<string> {
  if (isDemo()) return demo.startSubscription(learnerId, planId);
  const { data, error } = await db.rpc("start_subscription", {
    p_learner_id: learnerId,
    p_plan_id: planId,
  });
  if (error) throw error;
  return String(data);
}

export async function cancelSubscription(subscriptionId: string, reason: string): Promise<void> {
  if (isDemo()) return demo.cancelSubscription(subscriptionId, reason);
  const { error } = await db.rpc("cancel_subscription", {
    p_subscription_id: subscriptionId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

/** The learner's billing history: every change to their subscriptions. */
export async function subscriptionHistory(learnerId: string): Promise<SubscriptionHistoryEntry[]> {
  if (isDemo()) return demo.subscriptionHistory(learnerId);
  const { data, error } = await db.rpc("subscription_history", { p_learner_id: learnerId });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Row[] | null) ?? []).map((r) => ({
    occurredAt: String(r["occurred_at"]),
    planName: String(r["plan_name"]),
    event: String(r["event"]) as SubscriptionEventType,
    fromStatus: str(r["from_status"]),
    toStatus: String(r["to_status"]),
    periodStart: iso(r["period_start"]),
    periodEnd: iso(r["period_end"]),
    note: str(r["note"]),
  }));
}
