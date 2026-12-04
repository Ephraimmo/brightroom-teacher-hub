import { createFileRoute } from "@tanstack/react-router";

/**
 * LiveKit's join and leave reports (P6-09). Only calls signed with the project's
 * API secret are accepted. Attendance is recorded from these, not from the
 * learner's browser, and repeated or overlapping events never add time twice.
 */
export const Route = createFileRoute("/api/webhooks/livekit")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apiKey = process.env["LIVEKIT_API_KEY"]?.trim() ?? "";
        const apiSecret = process.env["LIVEKIT_API_SECRET"]?.trim() ?? "";
        if (!apiKey || !apiSecret) return new Response("Not configured", { status: 503 });
        const body = await request.text();
        if (body.length > 100_000) return new Response("Too large", { status: 413 });
        const { verifyLiveKitWebhook, lessonIdFromRoom, eventTime } =
          await import("@/lib/video/livekit-webhook");
        if (
          !(await verifyLiveKitWebhook(
            apiKey,
            apiSecret,
            request.headers.get("authorization"),
            body,
          ))
        ) {
          return new Response("Unauthorized", { status: 401 });
        }
        let payload: import("@/lib/video/livekit-webhook").LiveKitWebhookEvent;
        try {
          payload = JSON.parse(body) as typeof payload;
        } catch {
          return new Response("Bad request", { status: 400 });
        }
        if (payload.event === "egress_ended" && payload.egressInfo?.egressId) {
          const { egressOutcome } = await import("@/lib/video/livekit-webhook");
          const out = egressOutcome(payload.egressInfo);
          const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
          const call = admin.rpc.bind(admin) as unknown as (
            name: string,
            args: Record<string, unknown>,
          ) => PromiseLike<{ error: unknown }>;
          const done = await call("record_egress_event", {
            p_egress_id: payload.egressInfo.egressId,
            p_event: "ended",
            p_duration_seconds: out.durationSeconds,
            p_size_bytes: out.sizeBytes,
            p_failure: out.failure,
          });
          return done.error ? new Response("Retry later", { status: 500 }) : new Response("OK");
        }
        const lessonId = lessonIdFromRoom(payload.room?.name);
        if (!lessonId) return new Response("Ignored", { status: 200 });
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const at = eventTime(payload.createdAt);
        const rpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as (
          name: string,
          args: Record<string, unknown>,
        ) => PromiseLike<{ error: unknown }>;
        let result: { error: unknown } = { error: null };
        if (payload.event === "participant_joined" || payload.event === "participant_left") {
          if (!payload.participant?.identity) return new Response("Ignored", { status: 200 });
          result = await rpc("record_lesson_presence", {
            p_event_id: payload.id ?? `${payload.event}-${payload.participant.identity}-${at}`,
            p_lesson_id: lessonId,
            p_user_id: payload.participant.identity,
            p_event: payload.event === "participant_joined" ? "joined" : "left",
            p_at: at,
          });
        } else if (payload.event === "room_finished") {
          result = await rpc("close_lesson_presence", { p_lesson_id: lessonId, p_at: at });
        } else {
          return new Response("Ignored", { status: 200 });
        }
        return result.error ? new Response("Retry later", { status: 500 }) : new Response("OK");
      },
    },
  },
});
