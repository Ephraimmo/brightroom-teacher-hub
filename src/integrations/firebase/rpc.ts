/**
 * Calls a server operation by name on Firebase, returning the same
 * `{ data, error }` shape as `supabase.rpc()`.
 *
 * Every database function in db/pending/*.sql becomes a handler with the
 * same name inside the single callable Cloud Function `rpc`
 * (functions/src/rpc). Handlers throw HttpsError with
 * `details: { code, hint }` carrying the original SQLSTATE-style codes
 * (LBR03, LBRI1, ...), so the existing `*Error()` message helpers keep working.
 */
import { httpsCallable } from "firebase/functions";

import { cloudFunctions } from "./client";

export interface RpcError {
  code: string;
  message: string;
  hint: string | null;
  details: string | null;
}

export type RpcResult<T> = { data: T; error: null } | { data: null; error: RpcError };

/** Firebase's status for "no such handler", mapped to PostgREST's "function not found". */
const NOT_FOUND = "functions/not-found";

export async function firebaseRpc<T = unknown>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<RpcResult<T>> {
  try {
    const call = httpsCallable<{ name: string; args: Record<string, unknown> }, T>(
      cloudFunctions(),
      "rpc",
    );
    const res = await call({ name, args });
    return { data: res.data, error: null };
  } catch (e) {
    return { data: null, error: toRpcError(e) };
  }
}

export function toRpcError(e: unknown): RpcError {
  const err = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
  const details = (
    err["details"] && typeof err["details"] === "object" ? err["details"] : {}
  ) as Record<string, unknown>;
  const fbCode = String(err["code"] ?? "");
  const code =
    typeof details["code"] === "string"
      ? details["code"]
      : fbCode === NOT_FOUND
        ? "PGRST202"
        : fbCode === "functions/unauthenticated" || fbCode === "functions/permission-denied"
          ? "42501"
          : fbCode || "unknown";
  return {
    code,
    message: String(err["message"] ?? "Request failed"),
    hint: typeof details["hint"] === "string" ? details["hint"] : null,
    details: typeof details["details"] === "string" ? details["details"] : null,
  };
}
