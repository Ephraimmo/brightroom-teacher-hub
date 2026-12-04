/**
 * Sign-in, sign-up, password reset, sign-out and two-step sign-in for the
 * active backend (src/config/backend.ts). Screens use only this module, so
 * the move to Firebase (docs/plan/13-firebase-migration.md, stage F1) doesn't
 * change them. Firebase code is loaded only when it's switched on.
 */
import { usesFirebase } from "@/config/backend";
import type { AssuranceLevel, MfaState } from "@/domain/mfa";
import { supabase } from "@/integrations/supabase/client";

export interface AuthUser {
  id: string;
  email: string | null;
}

export type AuthChange = "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED";

export type SignInResult =
  | { ok: true }
  /** invalid: wrong email/password; unconfirmed: email not confirmed yet; mfa: go to /auth/mfa. */
  | { ok: false; reason: "invalid" | "unconfirmed" | "rate-limited" | "mfa" };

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

const level = (value: unknown): AssuranceLevel | null =>
  value === "aal1" || value === "aal2" ? value : null;

// --- Session ------------------------------------------------------------------

export async function getUser(): Promise<AuthUser | null> {
  if (usesFirebase()) return (await fb()).getUser();
  const { data, error } = await supabase.auth.getUser();
  return error || !data.user ? null : { id: data.user.id, email: data.user.email ?? null };
}

/** The bearer token for server functions, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  if (usesFirebase()) return (await fb()).accessToken();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Calls back on sign-in, sign-out and profile updates. Returns an unsubscribe. */
export function onAuthChange(cb: (change: AuthChange, user: AuthUser | null) => void): () => void {
  if (usesFirebase()) {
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
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((event, session) => {
    if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
    const u = session?.user;
    cb(event, u ? { id: u.id, email: u.email ?? null } : null);
  });
  return () => subscription.unsubscribe();
}

// --- Password sign-in, sign-up, reset -------------------------------------------

export async function signInWithPassword(email: string, password: string): Promise<SignInResult> {
  if (usesFirebase()) return (await fb()).signInWithPassword(email, password);
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) return { ok: true };
  if (error.code === "email_not_confirmed") return { ok: false, reason: "unconfirmed" };
  if (error.status === 429) return { ok: false, reason: "rate-limited" };
  return { ok: false, reason: "invalid" };
}

/** True if the account was created (a confirmation email is on its way). */
export async function signUp(email: string, password: string, fullName: string): Promise<boolean> {
  if (usesFirebase()) return (await fb()).signUp(email, password, fullName);
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName }, emailRedirectTo: window.location.origin },
  });
  return !error;
}

/** Google sign-in on Firebase. Returns false if it didn't start or was cancelled. */
export async function signInWithGoogle(): Promise<boolean> {
  return (await fb()).signInWithGoogle();
}

export async function sendPasswordReset(email: string): Promise<boolean> {
  if (usesFirebase()) return (await fb()).sendPasswordReset(email);
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  return !error;
}

/** Did the person arrive from a valid reset link? */
export async function recoveryValid(): Promise<boolean> {
  if (usesFirebase()) return (await fb()).recoveryValid();
  const recoveryType =
    new URLSearchParams(window.location.hash.replace(/^#/, "")).get("type") === "recovery";
  if (!recoveryType) return false;
  const { data, error } = await supabase.auth.getUser();
  return !error && Boolean(data.user);
}

export async function completePasswordReset(password: string): Promise<boolean> {
  if (usesFirebase()) return (await fb()).completePasswordReset(password);
  const { error } = await supabase.auth.updateUser({ password });
  return !error;
}

/** `local`: only this browser (Supabase); Firebase sessions are always per browser. */
export async function signOut(options: { local?: boolean } = {}): Promise<boolean> {
  if (usesFirebase()) return (await fb()).signOut();
  const { error } = await supabase.auth.signOut(options.local ? { scope: "local" } : undefined);
  return !error;
}

// --- Two-step sign-in -------------------------------------------------------------

export async function loadMfa(): Promise<MfaInfo> {
  if (usesFirebase()) return (await fb()).loadMfa();
  const [aal, factors] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  if (aal.error) throw aal.error;
  if (factors.error) throw factors.error;
  const verified = factors.data.totp.map((f) => ({
    id: f.id,
    friendlyName: f.friendly_name ?? "Authenticator app",
    createdAt: f.created_at,
  }));
  return {
    currentLevel: level(aal.data.currentLevel),
    nextLevel: level(aal.data.nextLevel),
    verifiedFactors: verified.length,
    factors: verified,
  };
}

export async function startEnrolment(friendlyName: string): Promise<Enrolment> {
  if (usesFirebase()) return (await fb()).startEnrolment(friendlyName);
  // Clear any half-finished set-up first, so it doesn't block a new one.
  const all = await supabase.auth.mfa.listFactors();
  for (const f of all.data?.all ?? []) {
    if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName });
  if (error || !data) throw error ?? new Error("Enrolment failed");
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

export async function verifyEnrolment(factorId: string, code: string): Promise<void> {
  if (usesFirebase()) return (await fb()).verifyEnrolment(factorId, code);
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) throw error;
}

export async function cancelEnrolment(factorId: string): Promise<void> {
  if (usesFirebase()) return (await fb()).cancelEnrolment(factorId);
  await supabase.auth.mfa.unenroll({ factorId });
}

export async function unenroll(factorId: string): Promise<void> {
  if (usesFirebase()) return (await fb()).unenroll(factorId);
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) throw error;
}

/** Step up a signed-in session with a code (Supabase). */
export async function verifyMfa(factorId: string, code: string): Promise<void> {
  if (usesFirebase()) return (await fb()).verifyMfa();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) throw error;
}

/** Firebase only: a sign-in waiting for its code, with the person's authenticators. */
export async function pendingMfaSignIn(): Promise<{ factors: MfaFactor[] } | null> {
  if (!usesFirebase()) return null;
  return (await fb()).pendingMfaSignIn();
}

export async function completeMfaSignIn(factorId: string, code: string): Promise<void> {
  return (await fb()).completeMfaSignIn(factorId, code);
}
