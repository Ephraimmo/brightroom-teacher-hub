/**
 * Starts a payment for one learner's subscription (P9-03). Runs on the server:
 * the database (as the signed-in person) decides whether they may pay and how
 * much; the server signs the PayFast checkout with the merchant secrets.
 */
import { createServerFn } from "@tanstack/react-start";

import type { Checkout } from "@/domain/payments";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { withSafeErrors } from "@/lib/safe-error";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const startCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const id = (input as { subscriptionId?: unknown } | null)?.subscriptionId;
    if (typeof id !== "string" || !UUID.test(id)) {
      throw Object.assign(new Error("Subscription not found"), { code: "LBR03" });
    }
    return { subscriptionId: id };
  })
  .handler(({ data, context }) =>
    withSafeErrors("payments.checkout", async (): Promise<Checkout> => {
      const { payfast } = await import("./payfast.server");
      const { data: rows, error } = await context.supabase.rpc(
        "create_subscription_payment" as never,
        { p_subscription_id: data.subscriptionId } as never,
      );
      if (error) throw error;
      const row = (rows as unknown as Record<string, unknown>[] | null)?.[0];
      if (!row) throw Object.assign(new Error("Subscription not found"), { code: "LBR03" });

      const base = (process.env["APP_URL"] ?? "").replace(/\/+$/, "");
      if (!/^https:\/\//.test(base)) {
        throw Object.assign(new Error("APP_URL missing"), { code: "PAYMENTS_OFF" });
      }
      const { data: who } = await context.supabase.auth.getUser();
      const meta = (who.user?.user_metadata ?? {}) as { full_name?: string };
      const paymentId = String(row["payment_id"]);
      return payfast.checkout({
        paymentId,
        subscriptionId: String(row["subscription_id"]),
        learnerId: String(row["learner_id"]),
        amountCents: Number(row["amount_cents"]),
        itemName: String(row["item_name"]),
        payerEmail: who.user?.email ?? null,
        payerName: meta.full_name ?? null,
        returnUrl: `${base}/family/payments?paid=${paymentId}`,
        cancelUrl: `${base}/family/payments?cancelled=${paymentId}`,
        notifyUrl: `${base}/api/payments/payfast`,
      });
    }),
  );
