import { fail } from "./fail.js";
import type { RpcContext } from "./types.js";

/** The caller's uid; refuses anonymous calls (was: auth.uid() IS NULL -> LBR01). */
export function requireUser(ctx: RpcContext): string {
  if (!ctx.uid) fail("42501", "Sign in first");
  return ctx.uid;
}

export function stringArg(ctx: RpcContext, name: string): string {
  const v = ctx.args[name];
  if (typeof v !== "string" || v.length === 0) fail("22023", `Missing ${name}`, name);
  return v;
}
