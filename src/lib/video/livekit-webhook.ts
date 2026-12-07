/**
 * Verifies a LiveKit webhook (tracker P6-09). LiveKit signs each call: the
 * Authorization header is a JWT signed with the project's API secret whose
 * `sha256` claim is the base64 SHA-256 of the request body. Only a call that
 * passes this is trusted, so nobody can fake attendance by posting to the
 * endpoint. Server only.
 */

const encoder = new TextEncoder();

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64(bytes: ArrayBuffer): string {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary);
}

export async function verifyLiveKitWebhook(
  apiKey: string,
  apiSecret: string,
  authorization: string | null,
  body: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!authorization || !apiKey || !apiSecret) return false;
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [header, payload, signature] = parts as [string, string, string];
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(apiSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(signature),
      encoder.encode(`${header}.${payload}`),
    );
    if (!ok) return false;
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as {
      iss?: string;
      exp?: number;
      nbf?: number;
      sha256?: string;
    };
    if (claims.iss !== apiKey) return false;
    const seconds = Math.floor(now.getTime() / 1000);
    // LiveKit always sets an expiry; a token without one could be replayed forever (P10-09).
    if (typeof claims.exp !== "number" || claims.exp < seconds) return false;
    if (typeof claims.nbf === "number" && claims.nbf > seconds + 60) return false;
    const bodyHash = toBase64(await crypto.subtle.digest("SHA-256", encoder.encode(body)));
    return claims.sha256 === bodyHash;
  } catch {
    return false;
  }
}

export interface LiveKitWebhookEvent {
  id?: string;
  event?: string;
  createdAt?: number | string;
  room?: { name?: string };
  participant?: { identity?: string; joinedAt?: number | string };
  /** Sent with egress_started / egress_ended (P6-13). Durations are nanoseconds. */
  egressInfo?: {
    egressId?: string;
    roomName?: string;
    status?: string | number;
    error?: string;
    fileResults?: { size?: number | string; duration?: number | string }[];
    file?: { size?: number | string; duration?: number | string };
  };
}

/** What a finished recording amounts to: size in bytes, length in seconds, or why it failed. */
export function egressOutcome(info: NonNullable<LiveKitWebhookEvent["egressInfo"]>): {
  sizeBytes: number;
  durationSeconds: number;
  failure: string | null;
} {
  const file = info.fileResults?.[0] ?? info.file;
  const sizeBytes = Math.max(0, Math.round(Number(file?.size ?? 0)) || 0);
  const durationSeconds = Math.max(0, Math.round((Number(file?.duration ?? 0) || 0) / 1e9));
  const status = String(info.status ?? "");
  const failed = /FAIL|ABORT|LIMIT/i.test(status) || Boolean(info.error);
  return {
    sizeBytes,
    durationSeconds,
    failure: failed ? (info.error || status || "Recording failed").slice(0, 300) : null,
  };
}

/** The lesson id in a room called "lesson-<uuid>", or null for any other room. */
export function lessonIdFromRoom(room: string | undefined): string | null {
  const m = /^lesson-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
    room ?? "",
  );
  return m ? m[1]!.toLowerCase() : null;
}

/** LiveKit sends seconds since 1970 (as a number or a string); returns an ISO instant. */
export function eventTime(value: number | string | undefined, fallback: Date = new Date()): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback.toISOString();
  return new Date(n < 1e12 ? n * 1000 : n).toISOString();
}
