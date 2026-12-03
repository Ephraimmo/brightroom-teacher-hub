/**
 * LiveKit access tokens (tracker P6-01). A token is a short JWT signed with the
 * project's API secret that says who may join which room and what they may do.
 * Server only: the secret never reaches the browser. Uses Web Crypto, so it
 * runs on the Cloudflare Worker without extra packages.
 */
import { clampTokenSeconds, type RoomGrants } from "@/domain/video";

export interface TokenRequest {
  apiKey: string;
  apiSecret: string;
  /** A stable id for the person, e.g. their user id. */
  identity: string;
  /** Shown to others in the room. */
  name: string;
  grants: RoomGrants;
  ttlSeconds?: number;
  now?: Date;
}

const encoder = new TextEncoder();

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const encodeJson = (value: unknown) => base64Url(encoder.encode(JSON.stringify(value)));

/** LiveKit's claim names for our provider-independent grants. */
export function videoClaim(grants: RoomGrants): Record<string, unknown> {
  return {
    room: grants.room,
    roomJoin: grants.canJoin,
    canPublish: grants.canPublish,
    canSubscribe: grants.canSubscribe,
    canPublishData: grants.canPublishData,
    roomAdmin: grants.isAdmin,
  };
}

async function sign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data))));
}

/** Signs a JWT with the given claims (HS256). */
export async function signJwt(claims: Record<string, unknown>, apiSecret: string): Promise<string> {
  const unsigned = `${encodeJson({ alg: "HS256", typ: "JWT" })}.${encodeJson(claims)}`;
  return `${unsigned}.${await sign(apiSecret, unsigned)}`;
}

export async function mintAccessToken(request: TokenRequest): Promise<string> {
  if (!request.apiKey || !request.apiSecret) throw new Error("Live video isn't configured.");
  if (!request.identity || request.identity.length > 128)
    throw new Error("A person's id is needed.");
  const now = Math.floor((request.now ?? new Date()).getTime() / 1000);
  return signJwt(
    {
      iss: request.apiKey,
      sub: request.identity,
      name: request.name.slice(0, 80),
      nbf: now - 10,
      exp: now + clampTokenSeconds(request.ttlSeconds),
      video: videoClaim(request.grants),
    },
    request.apiSecret,
  );
}

/** A short-lived token for the server's own calls to LiveKit's admin API. */
export async function mintServerToken(
  apiKey: string,
  apiSecret: string,
  video: Record<string, unknown>,
  now: Date = new Date(),
): Promise<string> {
  const seconds = Math.floor(now.getTime() / 1000);
  return signJwt(
    { iss: apiKey, sub: "learnbridge-server", nbf: seconds - 10, exp: seconds + 60, video },
    apiSecret,
  );
}
