/**
 * Server only (Cloudflare Workers): calls the `notificationServer` Cloud
 * Function to claim and record email / SMS / WhatsApp deliveries (stage F3 of
 * docs/plan/13-firebase-migration.md; functions/src/notification-functions.ts).
 * The sending itself stays here, where the Resend and Clickatell keys are.
 *
 * Secret: NOTIFY_SERVER_KEY (at least 32 characters), the same value as the
 * Cloud Functions secret of that name.
 */
import type { RpcFailure, RpcResponse } from "@/lib/rpc";

// Same region as src/integrations/firebase/client.ts (kept here so server code
// doesn't load the browser SDK).
const REGION = "africa-south1";

const projectId = () =>
  (import.meta.env["VITE_FIREBASE_PROJECT_ID"] as string | undefined) ??
  process.env["VITE_FIREBASE_PROJECT_ID"] ??
  "";

export type NotificationServerOp =
  "claim_notification_deliveries" | "record_notification_delivery" | "mark_delivery_from_provider";

export async function callNotificationServer<T = unknown>(
  name: NotificationServerOp,
  args: Record<string, unknown> = {},
): Promise<RpcResponse<T>> {
  const key = process.env["NOTIFY_SERVER_KEY"]?.trim();
  const project = projectId();
  const failure = (code: string, message: string): RpcResponse<T> => ({
    data: null,
    error: { code, message, hint: null, details: null },
  });
  if (!key || !project) return failure("NOTIFY_OFF", "Notification server isn't configured");
  const res = await fetch(`https://${REGION}-${project}.cloudfunctions.net/notificationServer`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-notify-key": key },
    body: JSON.stringify({ name, args }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!res) return failure("503", "Notification server unreachable");
  const body = (await res.json().catch(() => ({}))) as {
    result?: T;
    error?: { code?: string; message?: string; hint?: string | null };
  };
  if (res.ok && !body.error) return { data: (body.result ?? null) as T | null, error: null };
  const error: RpcFailure = {
    code: body.error?.code ?? String(res.status),
    message: body.error?.message ?? "Notification server failed",
    hint: body.error?.hint ?? null,
    details: null,
  };
  return { data: null, error };
}
