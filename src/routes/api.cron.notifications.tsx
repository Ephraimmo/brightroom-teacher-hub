import { createFileRoute } from "@tanstack/react-router";

/**
 * Scheduled job (P4-08): sends queued notification emails, SMS and WhatsApp
 * messages. Call with POST and "Authorization: Bearer <CRON_SECRET>", e.g.
 * every 2 minutes from Cloud Scheduler (docs/notifications.md).
 */
export const Route = createFileRoute("/api/cron/notifications")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/lib/cron-auth.server");
        const refused = await authenticateCronRequest(request);
        if (refused) return refused;
        const { dispatchNotifications } = await import("@/lib/notification-dispatch.server");
        try {
          const report = await dispatchNotifications();
          return Response.json(report);
        } catch {
          return new Response("Dispatch failed", { status: 500 });
        }
      },
    },
  },
});
