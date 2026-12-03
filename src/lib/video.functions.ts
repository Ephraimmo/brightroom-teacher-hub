/**
 * Live video server functions (tracker P6-01). They run on the server, where
 * LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET live. The browser only
 * ever gets the answer, never the secret.
 */
import { createServerFn } from "@tanstack/react-start";

import { grantsFor, type VideoSetupStatus } from "@/domain/video";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { withSafeErrors } from "@/lib/safe-error";

function refusal(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function liveKitEnv() {
  const url = process.env["LIVEKIT_URL"] ?? "";
  const apiKey = process.env["LIVEKIT_API_KEY"] ?? "";
  const apiSecret = process.env["LIVEKIT_API_SECRET"] ?? "";
  return { url, apiKey, apiSecret, complete: Boolean(url && apiKey && apiSecret) };
}

export interface RunSetupCheckInput {
  /** Create and delete a throw-away room to prove the keys work. */
  runRoomTest: boolean;
}

export function validateSetupCheckInput(input: unknown): RunSetupCheckInput {
  const value = (input ?? {}) as Partial<RunSetupCheckInput>;
  return { runRoomTest: value.runRoomTest === true };
}

/** Platform admins only: are the secrets set, and (optionally) do they work? */
export const checkVideoSetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateSetupCheckInput)
  .handler(({ data, context }) =>
    withSafeErrors("video.setup_check", async (): Promise<VideoSetupStatus> => {
      const { data: isAdmin, error } = await context.supabase.rpc("is_platform_admin" as never);
      if (error) throw error;
      if (isAdmin !== true) throw refusal("42501", "Only platform administrators can do this");

      const env = liveKitEnv();
      const status: VideoSetupStatus = {
        provider: "livekit",
        hasUrl: Boolean(env.url),
        hasKey: Boolean(env.apiKey),
        hasSecret: Boolean(env.apiSecret),
        roomTest: null,
      };
      if (!data.runRoomTest || !env.complete) return status;

      const { createRoom, deleteRoom } = await import("@/lib/video/livekit-admin");
      const room = `setup-check-${crypto.randomUUID().slice(0, 8)}`;
      try {
        await createRoom(env, room);
        await deleteRoom(env, room);
        status.roomTest = {
          ok: true,
          message: "A test room was created and removed. Live video is ready.",
        };
      } catch {
        status.roomTest = {
          ok: false,
          message:
            "LiveKit didn't accept the keys. Check LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.",
        };
      }
      return status;
    }),
  );

export interface TestTokenResult {
  url: string;
  room: string;
  identity: string;
  token: string;
  expiresAt: string;
}

/** Platform admins only: a short-lived host token for a private test room. */
export const createTestRoomToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) =>
    withSafeErrors("video.test_token", async (): Promise<TestTokenResult> => {
      const { data: isAdmin, error } = await context.supabase.rpc("is_platform_admin" as never);
      if (error) throw error;
      if (isAdmin !== true) throw refusal("42501", "Only platform administrators can do this");
      const env = liveKitEnv();
      if (!env.complete) throw refusal("LBRV1", "Live video isn't configured");

      const { mintAccessToken } = await import("@/lib/video/livekit-token");
      const room = `test-${context.userId.slice(0, 8)}`;
      const ttl = 15 * 60;
      const token = await mintAccessToken({
        apiKey: env.apiKey,
        apiSecret: env.apiSecret,
        identity: context.userId,
        name: "Test host",
        grants: grantsFor("host", room),
        ttlSeconds: ttl,
      });
      return {
        url: env.url,
        room,
        identity: context.userId,
        token,
        expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      };
    }),
  );

export interface CreateLessonTokenInput {
  lessonId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateLessonTokenInput(input: unknown): CreateLessonTokenInput {
  const value = (input ?? {}) as Partial<CreateLessonTokenInput>;
  if (typeof value.lessonId !== "string" || !UUID.test(value.lessonId)) {
    throw refusal("LBR03", "Lesson not found");
  }
  return { lessonId: value.lessonId };
}

export interface LessonTokenResult {
  url: string;
  room: string;
  token: string;
  expiresAt: string;
}

/**
 * A LiveKit token for one live lesson (P6-03). The database says whether this
 * person has been admitted and as what; a waiting learner gets nothing. Hosts
 * may publish and administer; learners listen until a host grants speaking.
 */
export const createLessonToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateLessonTokenInput)
  .handler(({ data, context }) =>
    withSafeErrors("video.lesson_token", async (): Promise<LessonTokenResult> => {
      const { data: rows, error } = await context.supabase.rpc(
        "live_lesson_join_status" as never,
        {
          p_lesson_id: data.lessonId,
        } as never,
      );
      if (error) throw error;
      const status = (
        rows as unknown as { status: string; role: string; room_name: string }[] | null
      )?.[0];
      if (!status || status.status !== "admitted")
        throw refusal("LBRJ2", "You haven't been let in");
      const env = liveKitEnv();
      if (!env.complete) throw refusal("LBRV1", "Live video isn't configured");

      const { data: profile } = await context.supabase
        .from("profiles")
        .select("full_name")
        .eq("id", context.userId)
        .maybeSingle();
      const { mintAccessToken } = await import("@/lib/video/livekit-token");
      const ttl = 3 * 60 * 60;
      const token = await mintAccessToken({
        apiKey: env.apiKey,
        apiSecret: env.apiSecret,
        identity: context.userId,
        name: profile?.full_name || "LearnBridge user",
        grants: grantsFor(status.role === "host" ? "host" : "participant", status.room_name),
        ttlSeconds: ttl,
      });
      return {
        url: env.url,
        room: status.room_name,
        token,
        expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      };
    }),
  );
