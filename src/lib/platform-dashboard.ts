/**
 * Platform dashboard data (P4-01, db/pending/P4-01-platform-dashboard.sql).
 * The database checks the caller is a platform admin on an MFA-verified
 * session; this file only fetches and times the calls.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  healthFromLatency,
  parsePlatformSummary,
  type HealthCheck,
  type PlatformSummary,
} from "@/domain/platform-dashboard";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P4-01): use `supabase` directly once the types include it.
const db = supabase as unknown as SupabaseClient;

const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

export interface LoadedSummary {
  summary: PlatformSummary;
  /** How long the database took to answer, in milliseconds. */
  databaseMs: number | null;
}

export async function loadPlatformSummary(): Promise<LoadedSummary> {
  if (isDemo()) return { summary: await demo.platformSummary(), databaseMs: null };
  const started = now();
  const { data, error } = await db.rpc("admin_platform_summary");
  if (error) throw error;
  return { summary: parsePlatformSummary(data), databaseMs: Math.round(now() - started) };
}

/**
 * Checks the sign-in service with a real round trip (it confirms the
 * signed-in session with the server).
 */
export async function checkSignInService(): Promise<HealthCheck> {
  const label = "Sign-in service";
  if (isDemo()) {
    return {
      id: "auth",
      label,
      state: "demo",
      latencyMs: null,
      detail: "Demo mode doesn't contact the server.",
    };
  }
  const started = now();
  try {
    const { error } = await supabase.auth.getUser();
    const latencyMs = Math.round(now() - started);
    if (error) {
      return { id: "auth", label, state: "down", latencyMs, detail: "It answered with an error." };
    }
    const state = healthFromLatency(latencyMs);
    return {
      id: "auth",
      label,
      state,
      latencyMs,
      detail: state === "ok" ? "Signing in and sessions work." : "Answering, but slowly.",
    };
  } catch {
    return {
      id: "auth",
      label,
      state: "down",
      latencyMs: null,
      detail: "It couldn't be reached from this browser.",
    };
  }
}
