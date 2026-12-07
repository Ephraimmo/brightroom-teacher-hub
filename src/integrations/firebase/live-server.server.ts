/**
 * Server only (Cloudflare Workers): sends LiveKit's webhook events to the
 * `liveServer` Cloud Function, which records attendance and recording
 * outcomes. Those operations were granted to service_role only, so no
 * signed-in user may call them through `rpc`.
 *
 * The `liveServer` function itself is part of stage F5 of
 * docs/plan/13-firebase-migration.md (live lessons). Until it is deployed,
 * calls fail and the webhook answers "Retry later".
 *
 * Secret: LIVE_SERVER_KEY (at least 32 characters), the same value as the
 * Cloud Functions secret of that name (header x-live-key).
 */
import type { RpcFailure, RpcResponse } from "@/lib/rpc";

// Same region as src/integrations/firebase/client.ts (kept here so server code
// doesn't load the browser SDK).
const REGION = "africa-south1";

const projectId = () =>
  (import.meta.env["VITE_FIREBASE_PROJECT_ID"] as string | undefined) ??
  process.env["VITE_FIREBASE_PROJECT_ID"] ??
  "";

export type LiveServerOp =
  "record_lesson_presence" | "close_lesson_presence" | "record_egress_event";

export async function callLiveServer<T = unknown>(
  name: LiveServerOp,
  args: Record<string, unknown> = {},
): Promise<RpcResponse<T>> {
  const key = process.env["LIVE_SERVER_KEY"]?.trim();
  const project = projectId();
  const failure = (code: string, message: string): RpcResponse<T> => ({
    data: null,
    error: { code, message, hint: null, details: null },
  });
  if (!key || !project) return failure("LIVE_OFF", "Live lesson server isn't configured");
  const res = await fetch(`https://${REGION}-${project}.cloudfunctions.net/liveServer`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-live-key": key },
    body: JSON.stringify({ name, args }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!res) return failure("503", "Live lesson server unreachable");
  const body = (await res.json().catch(() => ({}))) as {
    result?: T;
    error?: { code?: string; message?: string; hint?: string | null };
  };
  if (res.ok && !body.error) return { data: (body.result ?? null) as T | null, error: null };
  const error: RpcFailure = {
    code: body.error?.code ?? String(res.status),
    message: body.error?.message ?? "Live lesson server failed",
    hint: body.error?.hint ?? null,
    details: null,
  };
  return { data: null, error };
}
