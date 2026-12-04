/**
 * Calls a server operation on whichever backend is active
 * (src/config/backend.ts). Both return `{ data, error }` where `error` has the
 * same `code` / `hint` the screens' message helpers expect, so modules move
 * from `db.rpc(...)` to `rpc(...)` without other changes
 * (docs/plan/13-firebase-migration.md).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { usesFirebase } from "@/config/backend";
import { supabase } from "@/integrations/supabase/client";

export interface RpcFailure {
  code: string;
  message: string;
  hint: string | null;
  details: string | null;
}

export type RpcResponse<T> = { data: T | null; error: RpcFailure | null };

// The generated Supabase types don't list functions still in db/pending.
const db = supabase as unknown as SupabaseClient;

export async function rpc<T = unknown>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<RpcResponse<T>> {
  if (usesFirebase()) {
    const { firebaseRpc } = await import("@/integrations/firebase/rpc");
    return firebaseRpc<T>(name, args);
  }
  const { data, error } = await db.rpc(name, args);
  return {
    data: (data as T | null) ?? null,
    error: error
      ? { code: error.code, message: error.message, hint: error.hint, details: error.details }
      : null,
  };
}

/** Like rpc(), but throws the error and returns the data. */
export async function rpcOrThrow<T = unknown>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T | null> {
  const { data, error } = await rpc<T>(name, args);
  if (error) throw error;
  return data;
}
