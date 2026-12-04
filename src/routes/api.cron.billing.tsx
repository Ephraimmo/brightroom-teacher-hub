import { createFileRoute } from "@tanstack/react-router";

/**
 * Daily billing job (P9-05): expires lapsed subscriptions and sends renewal and
 * payment reminders. POST with "Authorization: Bearer <LOVABLE_CRON_SECRET>",
 * once a day (e.g. 06:00 South African time).
 */
export const Route = createFileRoute("/api/cron/billing")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const refused = await authenticateCronRequest(request);
        if (refused) return refused;
        // On Firebase the job also runs by itself (billingDay, 06:00); this
        // route stays for running it by hand.
        const { usesFirebase } = await import("@/config/backend");
        const { data, error } = usesFirebase()
          ? await (
              await import("@/integrations/firebase/billing-server.server")
            ).callBillingServer("run_billing_day")
          : await (
              await import("@/integrations/supabase/client.server")
            ).supabaseAdmin.rpc("run_billing_day" as never);
        if (error) return new Response("Billing day failed", { status: 500 });
        return Response.json(data);
      },
    },
  },
});
