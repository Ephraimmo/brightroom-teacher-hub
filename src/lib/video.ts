/**
 * Live video calls from the browser (P6-01). Everything that needs a secret
 * runs in src/lib/video.functions.ts on the server.
 */
import { isDemo } from "@/demo/demo-session";
import type { VideoSetupStatus } from "@/domain/video";

export async function runVideoSetupCheck(runRoomTest: boolean): Promise<VideoSetupStatus> {
  if (isDemo()) {
    return {
      provider: "demo",
      hasUrl: true,
      hasKey: true,
      hasSecret: true,
      roomTest: runRoomTest
        ? {
            ok: true,
            message: "Demo mode: a simulated provider answered. No real room was created.",
          }
        : null,
    };
  }
  const { checkVideoSetup } = await import("@/lib/video.functions");
  return checkVideoSetup({ data: { runRoomTest } });
}

/** Messages for the setup screen's errors. */
export function videoError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRV1":
      return "Live video isn't configured yet. Add LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET in Lovable (Project settings, Secrets).";
    case "42501":
      return "Only platform administrators can check live video.";
    default:
      return "The check didn't work. Please try again.";
  }
}
