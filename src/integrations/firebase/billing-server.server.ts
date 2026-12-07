/**
 * Server only (Cloudflare Workers): calls the `billingServer` Cloud Function
 * for billing operations no signed-in user may run: recording a verified
 * PayFast notice and the daily billing job (stage F8 of
 * docs/plan/13-firebase-migration.md; functions/src/billing-functions.ts).
 *
 * Secret: BILLING_SERVER_KEY (at least 32 characters), the same value as the
 * Cloud Functions secret of that name.
 */
import type { RpcFailure, RpcResponse } from "@/lib/rpc";

// Same region as src/integrations/firebase/client.ts (kept here so server code
// doesn't load the browser SDK).
const REGION = "africa-south1";

const projectId = () =>
  (import.meta.env["VITE_FIREBASE_PROJECT_ID"] as string | undefined) ??
  process.env["VITE_FIREBASE_PROJECT_ID"] ??
  "";

export async function callBillingServer<T = unknown>(
  name: "record_payment_notice" | "run_billing_day",
  args: Record<string, unknown> = {},
): Promise<RpcResponse<T>> {
  const key = process.env["BILLING_SERVER_KEY"]?.trim();
  const project = projectId();
  if (!key || !project) {
    return {
      data: null,
      error: {
        code: "BILLING_OFF",
        message: "Billing server isn't configured",
        hint: null,
        details: null,
      },
    };
  }
  const res = await fetch(`https://${REGION}-${project}.cloudfunctions.net/billingServer`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-billing-key": key },
    body: JSON.stringify({ name, args }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!res) {
    return {
      data: null,
      error: { code: "503", message: "Billing server unreachable", hint: null, details: null },
    };
  }
  const body = (await res.json().catch(() => ({}))) as {
    result?: T;
    error?: { code?: string; message?: string; hint?: string | null };
  };
  if (res.ok && !body.error) return { data: (body.result ?? null) as T | null, error: null };
  const error: RpcFailure = {
    code: body.error?.code ?? String(res.status),
    message: body.error?.message ?? "Billing server failed",
    hint: body.error?.hint ?? null,
    details: null,
  };
  return { data: null, error };
}
