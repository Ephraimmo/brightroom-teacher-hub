import { createFileRoute } from "@tanstack/react-router";

/**
 * PayFast payment notices (ITN, P9-03). Always answers 200 once the notice is
 * handled, so PayFast doesn't keep resending it; the database ignores repeats.
 */
export const Route = createFileRoute("/api/payments/payfast")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = await request.text();
        if (body.length > 20_000) return new Response("Too large", { status: 413 });
        const { payfast, payfastConfigured } = await import("@/lib/payments/payfast.server");
        if (!payfastConfigured()) return new Response("Not configured", { status: 503 });
        const notice = await payfast.verifyNotice(body, request);
        if (!notice) return new Response("Rejected", { status: 400 });

        const args = {
          p_provider: payfast.name,
          p_payment_id: notice.paymentId,
          p_provider_payment_id: notice.providerPaymentId,
          p_status: notice.status,
          p_amount_cents: notice.amountCents,
          p_fee_cents: notice.feeCents,
          p_subscription_id: notice.subscriptionId,
          p_learner_id: notice.learnerId,
          p_payload: notice.payload,
        };
        const { usesFirebase } = await import("@/config/backend");
        const { data, error } = usesFirebase()
          ? await (
              await import("@/integrations/firebase/billing-server.server")
            ).callBillingServer<string>("record_payment_notice", args)
          : await (
              await import("@/integrations/supabase/client.server")
            ).supabaseAdmin.rpc("record_payment_notice" as never, args as never);
        if (error) return new Response("Retry later", { status: 500 });
        const { logger } = await import("@/lib/logging/logger");
        logger.info("payments.notice", { provider: payfast.name, outcome: String(data) });
        return new Response("OK");
      },
    },
  },
});
