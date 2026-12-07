import type { FunctionsErrorCode } from "firebase-functions/v2/https";

/**
 * A refusal with the same code and hint the SQL functions raised
 * (e.g. LBR03 = not allowed), so the app's error messages stay the same.
 */
export class RpcFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string | null = null,
    readonly status: FunctionsErrorCode = "failed-precondition",
  ) {
    super(message);
  }
}

export function fail(code: string, message: string, hint: string | null = null): never {
  // Codes are per module (LBR03 is "user not found" in one, "not allowed" in
  // another), so only Postgres's own 42501 maps to a Firebase status.
  const status: FunctionsErrorCode = code === "42501" ? "permission-denied" : "failed-precondition";
  throw new RpcFailure(code, message, hint, status);
}

export const notFound = (): never => fail("LBR04", "Not found");
