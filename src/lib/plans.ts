/**
 * Subscription plan calls (P9-01, db/pending/P9-01-plans.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import {
  featuresOf,
  parsePriceCents,
  type BillingInterval,
  type Features,
  type Plan,
  type PlanForm,
} from "@/domain/plans";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P9-01): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

type Row = Record<string, unknown>;

function toPlan(r: Row): Plan {
  return {
    id: String(r["id"]),
    institutionId:
      r["institution_id"] === null || r["institution_id"] === undefined
        ? null
        : String(r["institution_id"]),
    name: String(r["name"]),
    description:
      r["description"] === null || r["description"] === undefined ? null : String(r["description"]),
    interval: String(r["billing_interval"]) as BillingInterval,
    durationDays:
      r["duration_days"] === null || r["duration_days"] === undefined
        ? null
        : Number(r["duration_days"]),
    priceCents: Number(r["price_cents"]),
    gradeCodes: (r["grade_codes"] as string[] | null) ?? null,
    features: ((r["features"] as Features | null) ?? {}) as Features,
    isActive: r["is_active"] === undefined ? true : Boolean(r["is_active"]),
  };
}

/** Platform plans (institutionId null, platform admins) or a school's view (its packages plus the platform's active plans). */
export async function listPlans(institutionId: string | null): Promise<Plan[]> {
  if (isDemo()) return demo.listPlans(institutionId);
  const { data, error } = await db.rpc("list_plans", { p_institution_id: institutionId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map(toPlan);
}

/** Add (planId null) or change a plan. Returns its id. */
export async function savePlan(
  institutionId: string | null,
  planId: string | null,
  form: PlanForm,
): Promise<string> {
  if (isDemo()) return demo.savePlan(institutionId, planId, form);
  const { data, error } = await db.rpc("save_plan", {
    p_institution_id: institutionId,
    p_plan_id: planId,
    p_name: form.name.trim(),
    p_description: form.description.trim() || null,
    p_billing_interval: form.interval,
    p_duration_days: form.interval === "custom" ? Number(form.durationDays) : null,
    p_price_cents: parsePriceCents(form.price),
    p_grade_codes: form.gradeCodes.length > 0 ? form.gradeCodes : null,
    p_features: featuresOf(form),
    p_is_active: form.isActive,
  });
  if (error) throw error;
  return String(data);
}

/** The plans a learner can be signed up for (their parents and school see these in P9-02). */
export async function plansForLearner(learnerId: string): Promise<Plan[]> {
  if (isDemo()) return demo.plansForLearner(learnerId);
  const { data, error } = await db.rpc("plans_for_learner", { p_learner_id: learnerId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map(toPlan);
}
