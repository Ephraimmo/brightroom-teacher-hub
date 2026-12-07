import { createFileRoute } from "@tanstack/react-router";

/**
 * Daily billing job (P9-05): expires lapsed subscriptions and sends renewal and
 * payment reminders. The billingDay Cloud Function runs it every day at 06:00;
 * this route is for running it by hand: POST with "Authorization: Bearer <CRON_SECRET>".
 */
export const Route = createFileRoute("/api/cron/billing")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/lib/cron-auth.server");
        const refused = await authenticateCronRequest(request);
        if (refused) return refused;
        const { callBillingServer } = await import("@/integrations/firebase/billing-server.server");
        const { data, error } = await callBillingServer("run_billing_day");
        if (error) return new Response("Billing day failed", { status: 500 });
        return Response.json(data);
      },
    },
  },
});
