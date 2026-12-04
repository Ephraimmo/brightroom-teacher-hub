/**
 * Calls a server operation in the `rpc` Cloud Function
 * (docs/plan/13-firebase-migration.md). Returns `{ data, error }` where
 * `error` has the `code` / `hint` the screens' message helpers expect.
 * An operation that isn't ported yet fails with PGRST202, which the screens
 * show as "isn't switched on yet".
 */
export interface RpcFailure {
  code: string;
  message: string;
  hint: string | null;
  details: string | null;
}

export type RpcResponse<T> = { data: T | null; error: RpcFailure | null };

export async function rpc<T = unknown>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<RpcResponse<T>> {
  const { firebaseRpc } = await import("@/integrations/firebase/rpc");
  return firebaseRpc<T>(name, args);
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
