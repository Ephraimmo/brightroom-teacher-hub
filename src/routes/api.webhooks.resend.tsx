import { createFileRoute } from "@tanstack/react-router";

const EVENTS: Record<string, "delivered" | "bounced" | "complained"> = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
};

/**
 * Resend delivery reports (P4-08). Only signed requests are accepted
 * (RESEND_WEBHOOK_SECRET). A complaint stops email to that person.
 */
export const Route = createFileRoute("/api/webhooks/resend")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["RESEND_WEBHOOK_SECRET"]?.trim();
        if (!secret) return new Response("Not configured", { status: 503 });
        const body = await request.text();
        if (body.length > 100_000) return new Response("Too large", { status: 413 });
        const { verifySvixSignature } = await import("@/lib/webhook-signature.server");
        if (!(await verifySvixSignature(secret, request.headers, body))) {
          return new Response("Unauthorized", { status: 401 });
        }
        let payload: { type?: string; data?: { email_id?: string } };
        try {
          payload = JSON.parse(body) as typeof payload;
        } catch {
          return new Response("Bad request", { status: 400 });
        }
        const event = payload.type ? EVENTS[payload.type] : undefined;
        const messageId = payload.data?.email_id;
        if (!event || !messageId) return new Response("Ignored", { status: 200 });
        const args = { p_provider: "resend", p_message_id: messageId, p_event: event };
        const { usesFirebase } = await import("@/config/backend");
        if (usesFirebase()) {
          const { callNotificationServer } =
            await import("@/integrations/firebase/notification-server.server");
          const res = await callNotificationServer("mark_delivery_from_provider", args);
          return res.error ? new Response("Retry later", { status: 500 }) : new Response("OK");
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error } = await supabaseAdmin.rpc(
          "mark_delivery_from_provider" as never,
          {
            p_provider: "resend",
            p_message_id: messageId,
            p_event: event,
          } as never,
        );
        return error ? new Response("Retry later", { status: 500 }) : new Response("OK");
      },
    },
  },
});
