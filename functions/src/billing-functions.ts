/**
 * Billing operations no signed-in user may call (stage F8 of
 * docs/plan/13-firebase-migration.md). They replace the SQL functions that
 * were granted to service_role only.
 *
 * - billingServer: HTTPS endpoint for the app's own server (Cloudflare
 *   Workers). PayFast's notice (ITN) carries no Firebase user, so the Workers
 *   route verifies it with PayFast first and then sends it here with the
 *   shared secret BILLING_SERVER_KEY (header x-billing-key). Set the same value
 *   with `firebase functions:secrets:set BILLING_SERVER_KEY` and in the Workers
 *   secrets.
 * - billingDay: the daily job (P9-05) at 06:00 South African time. It replaces
 *   POST /api/cron/billing.
 *
 * Not tested (developed only).
 */
import { timingSafeEqual } from "node:crypto";

import { defineSecret } from "firebase-functions/params";
import { onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";

import { recordPaymentNotice, runBillingDay } from "./rpc/billing.js";
import { RpcFailure } from "./rpc/fail.js";

const BILLING_SERVER_KEY = defineSecret("BILLING_SERVER_KEY");

function keyMatches(given: string | undefined): boolean {
  const expected = BILLING_SERVER_KEY.value();
  if (!given || !expected || expected.length < 32) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const text = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const billingServer = onRequest(
  { secrets: [BILLING_SERVER_KEY], cors: false, maxInstances: 5 },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method not allowed");
      return;
    }
    if (!keyMatches(req.get("x-billing-key"))) {
      res.status(401).send("Unauthorized");
      return;
    }
    const { name, args } = (req.body ?? {}) as { name?: unknown; args?: Record<string, unknown> };
    const a = args ?? {};
    try {
      if (name === "record_payment_notice") {
        const outcome = await recordPaymentNotice({
          provider: text(a["p_provider"]) ?? "payfast",
          paymentId: text(a["p_payment_id"]),
          providerPaymentId: text(a["p_provider_payment_id"]),
          status: text(a["p_status"]) ?? "failed",
          amountCents: num(a["p_amount_cents"]),
          feeCents: num(a["p_fee_cents"]),
          subscriptionId: text(a["p_subscription_id"]),
          learnerId: text(a["p_learner_id"]),
          payload:
            a["p_payload"] && typeof a["p_payload"] === "object"
              ? (a["p_payload"] as Record<string, unknown>)
              : null,
        });
        res.json({ result: outcome });
        return;
      }
      if (name === "run_billing_day") {
        res.json({ result: await runBillingDay() });
        return;
      }
      res.status(404).json({ error: { code: "PGRST202", message: "No such operation" } });
    } catch (e) {
      if (e instanceof RpcFailure) {
        res.status(409).json({ error: { code: e.code, message: e.message, hint: e.hint } });
        return;
      }
      console.error("billingServer failed", e);
      res.status(500).json({ error: { code: "500", message: "Failed" } });
    }
  },
);

export const billingDay = onSchedule(
  { schedule: "0 6 * * *", timeZone: "Africa/Johannesburg", retryCount: 1 },
  async () => {
    const result = await runBillingDay();
    console.info("billing day", result);
  },
);
