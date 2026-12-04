/**
 * Firebase sign-in for TanStack Start server functions on Cloudflare Workers
 * (stage F1 of docs/plan/13-firebase-migration.md).
 *
 * firebase-admin doesn't run on Workers, so ID tokens are verified with jose
 * against Google's published keys, the documented way to verify them
 * without the Admin SDK. Server code that needs data calls the `rpc` Cloud
 * Function as the user with serverRpc().
 */
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

import { usesFirebase } from "@/config/backend";
import { FIREBASE_REGION } from "@/integrations/firebase/client";
import { toRpcError, type RpcResult } from "@/integrations/firebase/rpc";

const projectId = () => (import.meta.env["VITE_FIREBASE_PROJECT_ID"] as string | undefined) ?? "";

const GOOGLE_KEYS = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
);

export interface FirebaseClaims extends JWTPayload {
  sub: string;
  email?: string;
  email_verified?: boolean;
  firebase?: { sign_in_provider?: string; sign_in_second_factor?: string };
}

/** Checks signature, issuer, audience and expiry. Throws if anything is off. */
export async function verifyIdToken(token: string): Promise<FirebaseClaims> {
  const id = projectId();
  if (!id) throw new Error("Firebase isn't configured (VITE_FIREBASE_PROJECT_ID)");
  const { payload } = await jwtVerify(token, GOOGLE_KEYS, {
    issuer: `https://securetoken.google.com/${id}`,
    audience: id,
    algorithms: ["RS256"],
  });
  if (!payload.sub) throw new Error("Unauthorized: no user in token");
  return payload as FirebaseClaims;
}

/** Browser side: sends the Firebase ID token with every server function call. */
export const attachFirebaseAuth = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    if (!usesFirebase()) return next();
    const { accessToken } = await import("@/lib/auth-client");
    const token = await accessToken().catch(() => null);
    return next({ headers: token ? { Authorization: `Bearer ${token}` } : {} });
  },
);

/** Server side: refuses calls without a valid Firebase ID token. */
export const requireFirebaseAuth = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const header = getRequest()?.headers.get("authorization") ?? "";
    if (!header.startsWith("Bearer ")) throw new Error("Unauthorized: no bearer token");
    const idToken = header.slice("Bearer ".length).trim();
    let claims: FirebaseClaims;
    try {
      claims = await verifyIdToken(idToken);
    } catch {
      throw new Error("Unauthorized: invalid token");
    }
    return next({ context: { userId: claims.sub, claims, idToken } });
  },
);

/** Calls the `rpc` Cloud Function as the signed-in user (callable protocol over HTTPS). */
export async function serverRpc<T = unknown>(
  idToken: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<RpcResult<T>> {
  const res = await fetch(`https://${FIREBASE_REGION}-${projectId()}.cloudfunctions.net/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ data: { name, args } }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    result?: T;
    error?: { status?: string; message?: string; details?: unknown };
  };
  if (res.ok && !body.error) return { data: body.result as T, error: null };
  const status = String(body.error?.status ?? "INTERNAL")
    .toLowerCase()
    .replace(/_/g, "-");
  return {
    data: null,
    error: toRpcError({
      code: `functions/${status}`,
      message: body.error?.message,
      details: body.error?.details,
    }),
  };
}
