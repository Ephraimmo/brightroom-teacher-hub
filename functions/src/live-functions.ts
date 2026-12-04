/**
 * Live lesson operations outside the rpc function (stage F5).
 *
 * liveServer: HTTPS endpoint for the app's own server (Workers), which
 * receives LiveKit's signed webhooks. These operations were granted to
 * service_role only, so no signed-in user can call them through `rpc`:
 *   record_lesson_presence, close_lesson_presence, record_egress_event
 * Shared secret LIVE_SERVER_KEY (header x-live-key, at least 32 characters):
 * `firebase functions:secrets:set LIVE_SERVER_KEY` and the same value in the
 * Workers secrets. Same shape as notificationServer: {name, args} in,
 * {result} or {error:{code,message,hint}} out.
 *
 * purgeRecordings: daily; marks recordings past their 90 days as deleted.
 * The files themselves live in the S3-compatible recordings bucket, outside
 * Firebase, so remove them there with a bucket lifecycle rule of 95 days
 * (docs/plan/12-video-provider.md).
 *
 * Not tested (developed only).
 */
import { timingSafeEqual } from "node:crypto";

import { defineSecret } from "firebase-functions/params";
import { onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";

import { RpcFailure } from "./rpc/fail.js";
import {
  closeLessonPresence,
  purgeExpiredRecordings,
  recordEgressEvent,
  recordLessonPresence,
} from "./rpc/live-room.js";

const LIVE_SERVER_KEY = defineSecret("LIVE_SERVER_KEY");

function keyMatches(given: string | undefined): boolean {
  const expected = LIVE_SERVER_KEY.value();
  if (!given || !expected || expected.length < 32) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const text = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);

export const liveServer = onRequest(
  { secrets: [LIVE_SERVER_KEY], cors: false, maxInstances: 5 },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method not allowed");
      return;
    }
    if (!keyMatches(req.get("x-live-key"))) {
      res.status(401).send("Unauthorized");
      return;
    }
    const { name, args } = (req.body ?? {}) as { name?: unknown; args?: Record<string, unknown> };
    const a = args ?? {};
    try {
      if (name === "record_lesson_presence") {
        await recordLessonPresence({
          eventId: text(a["p_event_id"]) ?? "",
          lessonId: text(a["p_lesson_id"]) ?? "",
          userId: text(a["p_user_id"]) ?? "",
          event: text(a["p_event"]) ?? "",
          at: text(a["p_at"]) ?? new Date().toISOString(),
        });
        res.json({ result: null });
        return;
      }
      if (name === "close_lesson_presence") {
        res.json({
          result: await closeLessonPresence(
            text(a["p_lesson_id"]) ?? "",
            text(a["p_at"]) ?? new Date().toISOString(),
          ),
        });
        return;
      }
      if (name === "record_egress_event") {
        await recordEgressEvent({
          egressId: text(a["p_egress_id"]) ?? "",
          event: text(a["p_event"]) ?? "",
          durationSeconds: Number(a["p_duration_seconds"] ?? 0) || 0,
          sizeBytes: Number(a["p_size_bytes"] ?? 0) || 0,
          failure: text(a["p_failure"]),
        });
        res.json({ result: null });
        return;
      }
      res.status(404).json({ error: { code: "PGRST202", message: "No such operation" } });
    } catch (e) {
      if (e instanceof RpcFailure) {
        res.status(409).json({ error: { code: e.code, message: e.message, hint: e.hint } });
        return;
      }
      console.error("liveServer failed", e);
      res.status(500).json({ error: { code: "500", message: "Failed" } });
    }
  },
);

export const purgeRecordings = onSchedule(
  { schedule: "every day 03:00", timeZone: "Africa/Johannesburg" },
  async () => {
    const files = await purgeExpiredRecordings();
    console.log(`purgeRecordings: ${files.length} recordings past retention marked deleted`);
  },
);
