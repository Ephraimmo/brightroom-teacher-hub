/**
 * Starts a payment for one learner's subscription (P9-03). Runs on the server:
 * the database (as the signed-in person) decides whether they may pay and how
 * much; the server signs the PayFast checkout with the merchant secrets.
 *
 * Two versions with the same input and result: startCheckout signs in with
 * Supabase, startCheckoutFirebase with Firebase and the `rpc` Cloud Function
 * (stage F8 of docs/plan/13-firebase-migration.md). payments.ts picks one.
 */
import { createServerFn } from "@tanstack/react-start";

import type { Checkout } from "@/domain/payments";
import {
  attachFirebaseAuth,
  requireFirebaseAuth,
  serverRpc,
} from "@/integrations/firebase/auth-middleware";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { withSafeErrors } from "@/lib/safe-error";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validate(input: unknown) {
  const id = (input as { subscriptionId?: unknown } | null)?.subscriptionId;
  if (typeof id !== "string" || !UUID.test(id)) {
    throw Object.assign(new Error("Subscription not found"), { code: "LBR03" });
  }
  return { subscriptionId: id };
}

/** Signs the PayFast checkout for the payment create_subscription_payment returned. */
async function signCheckout(
  row: Record<string, unknown> | undefined,
  payer: { email: string | null; name: string | null },
): Promise<Checkout> {
  if (!row) throw Object.assign(new Error("Subscription not found"), { code: "LBR03" });
  const { payfast } = await import("./payfast.server");
  const base = (process.env["APP_URL"] ?? "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(base)) {
    throw Object.assign(new Error("APP_URL missing"), { code: "PAYMENTS_OFF" });
  }
  const paymentId = String(row["payment_id"]);
  return payfast.checkout({
    paymentId,
    subscriptionId: String(row["subscription_id"]),
    learnerId: String(row["learner_id"]),
    amountCents: Number(row["amount_cents"]),
    itemName: String(row["item_name"]),
    payerEmail: payer.email,
    payerName: payer.name,
    returnUrl: `${base}/family/payments?paid=${paymentId}`,
    cancelUrl: `${base}/family/payments?cancelled=${paymentId}`,
    notifyUrl: `${base}/api/payments/payfast`,
  });
}

export const startCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validate)
  .handler(({ data, context }) =>
    withSafeErrors("payments.checkout", async (): Promise<Checkout> => {
      const { data: rows, error } = await context.supabase.rpc(
        "create_subscription_payment" as never,
        { p_subscription_id: data.subscriptionId } as never,
      );
      if (error) throw error;
      const { data: who } = await context.supabase.auth.getUser();
      const meta = (who.user?.user_metadata ?? {}) as { full_name?: string };
      return signCheckout((rows as unknown as Record<string, unknown>[] | null)?.[0], {
        email: who.user?.email ?? null,
        name: meta.full_name ?? null,
      });
    }),
  );

export const startCheckoutFirebase = createServerFn({ method: "POST" })
  .middleware([attachFirebaseAuth, requireFirebaseAuth])
  .inputValidator(validate)
  .handler(({ data, context }) =>
    withSafeErrors("payments.checkout", async (): Promise<Checkout> => {
      const { data: rows, error } = await serverRpc<Record<string, unknown>[]>(
        context.idToken,
        "create_subscription_payment",
        { p_subscription_id: data.subscriptionId },
      );
      if (error) throw error;
      const claims = context.claims as { email?: string; name?: unknown };
      return signCheckout(rows?.[0], {
        email: claims.email ?? null,
        name: typeof claims.name === "string" ? claims.name : null,
      });
    }),
  );
