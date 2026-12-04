/**
 * Lesson recording server functions (tracker P6-13). The database decides who
 * may record or watch (the F5 handlers in functions/src/rpc); only after it agrees
 * does the server talk to LiveKit or sign a download link, so a browser can't
 * skip a check. Keys and storage secrets stay on the server.
 */
import { createServerFn } from "@tanstack/react-start";

import { requireFirebaseAuth, serverRpc } from "@/integrations/firebase/auth-middleware";
import { withSafeErrors } from "@/lib/safe-error";

function refusal(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

// Firestore document ids and Firebase uids (old Supabase uuids still match).
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface LessonInput {
  lessonId: string;
}
export interface RecordingInput {
  recordingId: string;
}

export function validateLessonInput(input: unknown): LessonInput {
  const v = (input ?? {}) as Partial<LessonInput>;
  if (typeof v.lessonId !== "string" || !ID.test(v.lessonId))
    throw refusal("LBR03", "Lesson not found");
  return { lessonId: v.lessonId };
}

export function validateRecordingInput(input: unknown): RecordingInput {
  const v = (input ?? {}) as Partial<RecordingInput>;
  if (typeof v.recordingId !== "string" || !ID.test(v.recordingId))
    throw refusal("LBRR4", "Recording not available");
  return { recordingId: v.recordingId };
}

async function setup() {
  const url = process.env["LIVEKIT_URL"] ?? "";
  const apiKey = process.env["LIVEKIT_API_KEY"] ?? "";
  const apiSecret = process.env["LIVEKIT_API_SECRET"] ?? "";
  const env = { url, apiKey, apiSecret };
  const { recordingStorageFromEnv } = await import("@/lib/video/livekit-egress");
  return {
    env,
    complete: Boolean(url && apiKey && apiSecret),
    storage: recordingStorageFromEnv(process.env),
  };
}

type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

/** The lesson's host starts recording. Everyone in the room then sees the banner. */
export const startLessonRecording = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(validateLessonInput)
  .handler(({ data, context }) =>
    withSafeErrors("recording.start", async (): Promise<{ recordingId: string }> => {
      const rpc: Rpc = (name, args) => serverRpc(context.idToken, name, args);
      const s = await setup();
      if (!s.complete) throw refusal("LBRV1", "Live video isn't configured");
      if (!s.storage) throw refusal("LBRV2", "Recording storage isn't configured");

      const begun = await rpc("begin_lesson_recording", { p_lesson_id: data.lessonId });
      if (begun.error) throw begun.error;
      const row = (
        begun.data as { recording_id: string; file_path: string; room_name: string }[] | null
      )?.[0];
      if (!row) throw refusal("LBRR2", "Not possible now");

      const { startRoomRecording } = await import("@/lib/video/livekit-egress");
      try {
        const egressId = await startRoomRecording(s.env, s.storage, row.room_name, row.file_path);
        const attached = await rpc("attach_recording_egress", {
          p_recording_id: row.recording_id,
          p_egress_id: egressId,
          p_failure: null,
        });
        if (attached.error) throw attached.error;
      } catch (e) {
        // Don't leave the banner on when nothing is being recorded.
        await rpc("attach_recording_egress", {
          p_recording_id: row.recording_id,
          p_egress_id: null,
          p_failure: "LiveKit could not start the recording",
        });
        throw e;
      }
      return { recordingId: row.recording_id };
    }),
  );

/** The host stops recording. LiveKit finishes the file and reports back by webhook. */
export const stopLessonRecording = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(validateLessonInput)
  .handler(({ data, context }) =>
    withSafeErrors("recording.stop", async (): Promise<{ stopped: boolean }> => {
      const rpc: Rpc = (name, args) => serverRpc(context.idToken, name, args);
      const ended = await rpc("end_lesson_recording", { p_lesson_id: data.lessonId });
      if (ended.error) throw ended.error;
      const row = (ended.data as { recording_id: string; egress_id: string | null }[] | null)?.[0];
      const s = await setup();
      if (!row?.egress_id || !s.complete) return { stopped: false };
      try {
        const { stopRoomRecording } = await import("@/lib/video/livekit-egress");
        await stopRoomRecording(s.env, row.egress_id);
        return { stopped: true };
      } catch {
        // The database says it has ended; LiveKit also stops when the room closes.
        return { stopped: false };
      }
    }),
  );

/** A link to watch one recording, valid for ten minutes, after the database agrees. */
export const getRecordingLink = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(validateRecordingInput)
  .handler(({ data, context }) =>
    withSafeErrors("recording.link", async (): Promise<{ url: string; expiresAt: string }> => {
      const rpc: Rpc = (name, args) => serverRpc(context.idToken, name, args);
      const played = await rpc("recording_to_play", { p_recording_id: data.recordingId });
      if (played.error) throw played.error;
      const path = String(played.data ?? "");
      const s = await setup();
      if (!path || !s.storage) throw refusal("LBRV2", "Recording storage isn't configured");
      const { presignDownload } = await import("@/lib/video/s3-presign");
      const seconds = 600;
      return {
        url: await presignDownload(s.storage, path, seconds),
        expiresAt: new Date(Date.now() + seconds * 1000).toISOString(),
      };
    }),
  );
