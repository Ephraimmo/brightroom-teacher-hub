import type { DecodedIdToken } from "firebase-admin/auth";

export interface RpcContext {
  /** The signed-in user, or null for anonymous calls. */
  uid: string | null;
  token: DecodedIdToken | null;
  /** The same named arguments the Postgres function took (p_learner_id, ...). */
  args: Record<string, unknown>;
}

export type RpcHandler = (ctx: RpcContext) => Promise<unknown>;
