/**
 * Sign-in, sign-up, password reset, sign-out and two-step sign-in, with
 * Firebase Authentication (docs/plan/13-firebase-migration.md). Screens use
 * only this module. The Firebase SDK is loaded on first use.
 */
import type { MfaState } from "@/domain/mfa";

export interface AuthUser {
  id: string;
  email: string | null;
}

export type AuthChange = "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED";

export type SignInResult =
  | { ok: true }
  /** invalid: wrong email/password; unconfirmed: email not confirmed yet; mfa: go to /auth/mfa; unavailable: this copy of the app has no sign-in service configured. */
  | { ok: false; reason: "invalid" | "unconfirmed" | "rate-limited" | "mfa" | "unavailable" };

export interface MfaFactor {
  id: string;
  friendlyName: string;
  createdAt: string;
}

export interface MfaInfo extends MfaState {
  factors: MfaFactor[];
}

export interface Enrolment {
  factorId: string;
  /** An image URL (data: URL) of the QR code. */
  qrCode: string;
  secret: string;
}

const fb = () => import("@/integrations/firebase/auth");

// --- Session ------------------------------------------------------------------

export async function getUser(): Promise<AuthUser | null> {
  return (await fb()).getUser();
}

/** The bearer token for server functions, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  return (await fb()).accessToken();
}

/** Calls back on sign-in, sign-out and profile updates. Returns an unsubscribe. */
export function onAuthChange(cb: (change: AuthChange, user: AuthUser | null) => void): () => void {
  let stop: (() => void) | null = null;
  let cancelled = false;
  void fb().then((m) => {
    if (!cancelled) stop = m.onAuthChange(cb);
  });
  return () => {
    cancelled = true;
    stop?.();
  };
}

// --- Password sign-in, sign-up, reset -------------------------------------------

export async function signInWithPassword(email: string, password: string): Promise<SignInResult> {
  return (await fb()).signInWithPassword(email, password);
}

/** True if the account was created (a confirmation email is on its way). */
export async function signUp(email: string, password: string, fullName: string): Promise<boolean> {
  return (await fb()).signUp(email, password, fullName);
}

/** Google sign-in. Returns false if it didn't start or was cancelled. */
export async function signInWithGoogle(): Promise<boolean> {
  return (await fb()).signInWithGoogle();
}

export async function sendPasswordReset(email: string): Promise<boolean> {
  return (await fb()).sendPasswordReset(email);
}

/** Did the person arrive from a valid reset link? */
export async function recoveryValid(): Promise<boolean> {
  return (await fb()).recoveryValid();
}

export async function completePasswordReset(password: string): Promise<boolean> {
  return (await fb()).completePasswordReset(password);
}

/** Firebase sessions are always per browser, so `local` changes nothing. */
export async function signOut(_options: { local?: boolean } = {}): Promise<boolean> {
  return (await fb()).signOut();
}

// --- Two-step sign-in -------------------------------------------------------------

export async function loadMfa(): Promise<MfaInfo> {
  return (await fb()).loadMfa();
}

export async function startEnrolment(friendlyName: string): Promise<Enrolment> {
  return (await fb()).startEnrolment(friendlyName);
}

export async function verifyEnrolment(factorId: string, code: string): Promise<void> {
  return (await fb()).verifyEnrolment(factorId, code);
}

export async function cancelEnrolment(factorId: string): Promise<void> {
  return (await fb()).cancelEnrolment(factorId);
}

export async function unenroll(factorId: string): Promise<void> {
  return (await fb()).unenroll(factorId);
}

/**
 * Step up a signed-in session. With Firebase the code is checked at sign-in
 * (completeMfaSignIn), so this only confirms the session.
 */
export async function verifyMfa(_factorId: string, _code: string): Promise<void> {
  return (await fb()).verifyMfa();
}

/** A sign-in waiting for its code, with the person's authenticators. */
export async function pendingMfaSignIn(): Promise<{ factors: MfaFactor[] } | null> {
  return (await fb()).pendingMfaSignIn();
}

export async function completeMfaSignIn(factorId: string, code: string): Promise<void> {
  return (await fb()).completeMfaSignIn(factorId, code);
}
