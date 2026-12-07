/**
 * Firebase Authentication for LearnBridge (stage F1 of
 * docs/plan/13-firebase-migration.md). Loaded only when
 * VITE_DATA_BACKEND="firebase", through src/lib/auth-client.ts.
 *
 * Behaviour kept from Supabase:
 * - A new account must confirm its email before it can sign in.
 * - Authenticator-app (TOTP) two-step sign-in. Firebase asks for the code
 *   during sign-in (auth/multi-factor-auth-required) rather than after, so the
 *   pending sign-in is held here until /auth/mfa completes it.
 */
import {
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  getMultiFactorResolver,
  GoogleAuthProvider,
  multiFactor,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  TotpMultiFactorGenerator,
  updateProfile,
  verifyPasswordResetCode,
  type MultiFactorError,
  type MultiFactorResolver,
  type TotpSecret,
  type User,
} from "firebase/auth";

import type { AuthChange, AuthUser, Enrolment, MfaInfo, SignInResult } from "@/lib/auth-client";

import { firebaseAuth, firebaseConfigured } from "./client";
import { firebaseRpc } from "./rpc";

const toUser = (u: User | null): AuthUser | null => (u ? { id: u.uid, email: u.email } : null);
const codeOf = (e: unknown) =>
  e && typeof e === "object" ? String((e as { code?: unknown }).code ?? "") : "";

/** Creates the profile/user documents if missing (was a database trigger). */
async function ensureProfile(fullName?: string) {
  await firebaseRpc("ensure_my_profile", fullName ? { p_full_name: fullName } : {});
}

// Without the VITE_FIREBASE_* values (CI, or a checkout without .env) nobody can be
// signed in: the app behaves as signed out instead of failing on every page.

export async function getUser(): Promise<AuthUser | null> {
  if (!firebaseConfigured()) return null;
  const auth = firebaseAuth();
  await auth.authStateReady();
  return toUser(auth.currentUser);
}

export async function accessToken(): Promise<string | null> {
  if (!firebaseConfigured()) return null;
  const auth = firebaseAuth();
  await auth.authStateReady();
  return (await auth.currentUser?.getIdToken()) ?? null;
}

export function onAuthChange(cb: (change: AuthChange, user: AuthUser | null) => void) {
  if (!firebaseConfigured()) return () => {};
  let previous: string | null | undefined;
  return onIdTokenChanged(firebaseAuth(), (u) => {
    const id = u?.uid ?? null;
    if (previous === undefined) {
      previous = id;
      return; // initial state is read by getUser()
    }
    const change: AuthChange =
      id === null ? "SIGNED_OUT" : id !== previous ? "SIGNED_IN" : "USER_UPDATED";
    previous = id;
    // Token refreshes for the same user aren't changes worth refetching for.
    if (change === "USER_UPDATED") return;
    cb(change, toUser(u));
  });
}

// --- Password sign-in, sign-up, reset ----------------------------------------

let pendingMfa: MultiFactorResolver | null = null;

export async function signInWithPassword(email: string, password: string): Promise<SignInResult> {
  if (!firebaseConfigured()) return { ok: false, reason: "unavailable" };
  const auth = firebaseAuth();
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    if (!cred.user.emailVerified) {
      await sendEmailVerification(cred.user).catch(() => undefined);
      await fbSignOut(auth);
      return { ok: false, reason: "unconfirmed" };
    }
    await ensureProfile();
    return { ok: true };
  } catch (e) {
    if (codeOf(e) === "auth/multi-factor-auth-required") {
      pendingMfa = getMultiFactorResolver(auth, e as MultiFactorError);
      return { ok: false, reason: "mfa" };
    }
    if (codeOf(e) === "auth/too-many-requests") return { ok: false, reason: "rate-limited" };
    return { ok: false, reason: "invalid" };
  }
}

export async function signUp(email: string, password: string, fullName: string): Promise<boolean> {
  const auth = firebaseAuth();
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: fullName });
    await ensureProfile(fullName);
    await sendEmailVerification(cred.user, { url: `${window.location.origin}/auth` });
    // Same as Supabase: no access until the email is confirmed.
    await fbSignOut(auth);
    return true;
  } catch {
    return false;
  }
}

export async function signInWithGoogle(): Promise<boolean> {
  try {
    await signInWithPopup(firebaseAuth(), new GoogleAuthProvider());
    await ensureProfile();
    return true;
  } catch (e) {
    if (codeOf(e) === "auth/multi-factor-auth-required") {
      pendingMfa = getMultiFactorResolver(firebaseAuth(), e as MultiFactorError);
      throw Object.assign(new Error("Two-step sign-in needed"), { code: "mfa_required" });
    }
    return false;
  }
}

/**
 * The reset email links to /reset-password?mode=resetPassword&oobCode=...
 * (set the action URL in Firebase console → Authentication → Templates).
 */
export async function sendPasswordReset(email: string): Promise<boolean> {
  try {
    await sendPasswordResetEmail(firebaseAuth(), email, {
      url: `${window.location.origin}/auth`,
    });
    return true;
  } catch (e) {
    // Don't reveal whether an account exists.
    return codeOf(e) === "auth/user-not-found";
  }
}

const resetCode = () => new URLSearchParams(window.location.search).get("oobCode");

export async function recoveryValid(): Promise<boolean> {
  const code = resetCode();
  if (!code) return false;
  try {
    await verifyPasswordResetCode(firebaseAuth(), code);
    return true;
  } catch {
    return false;
  }
}

export async function completePasswordReset(password: string): Promise<boolean> {
  const code = resetCode();
  if (!code) return false;
  try {
    await confirmPasswordReset(firebaseAuth(), code, password);
    return true;
  } catch {
    return false;
  }
}

export async function signOut(): Promise<boolean> {
  try {
    pendingMfa = null;
    await fbSignOut(firebaseAuth());
    return true;
  } catch {
    return false;
  }
}

// --- Two-step sign-in (TOTP) ----------------------------------------------------

export async function loadMfa(): Promise<MfaInfo> {
  const auth = firebaseAuth();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return { currentLevel: null, nextLevel: null, verifiedFactors: 0, factors: [] };
  const token = await user.getIdTokenResult();
  const factors = multiFactor(user)
    .enrolledFactors.filter((f) => f.factorId === TotpMultiFactorGenerator.FACTOR_ID)
    .map((f) => ({
      id: f.uid,
      friendlyName: f.displayName ?? "Authenticator app",
      createdAt: f.enrollmentTime,
    }));
  return {
    currentLevel: token.signInSecondFactor ? "aal2" : "aal1",
    nextLevel: factors.length > 0 ? "aal2" : "aal1",
    verifiedFactors: factors.length,
    factors,
  };
}

/** Secrets waiting for their first code, by enrolment id. Never stored. */
const enrolments = new Map<string, { secret: TotpSecret; name: string }>();

export async function startEnrolment(friendlyName: string): Promise<Enrolment> {
  const user = firebaseAuth().currentUser;
  if (!user) throw Object.assign(new Error("Sign in first"), { code: "auth/no-current-user" });
  const session = await multiFactor(user).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  const uri = secret.generateQrCodeUrl(user.email ?? "LearnBridge user", "LearnBridge");
  const { toDataURL } = await import("qrcode");
  const id = crypto.randomUUID();
  enrolments.set(id, { secret, name: friendlyName });
  return {
    factorId: id,
    qrCode: await toDataURL(uri, { margin: 1, width: 220 }),
    secret: secret.secretKey,
  };
}

export async function verifyEnrolment(factorId: string, code: string): Promise<void> {
  const user = firebaseAuth().currentUser;
  const pending = enrolments.get(factorId);
  if (!user || !pending)
    throw Object.assign(new Error("Start again"), { code: "mfa_challenge_expired" });
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(pending.secret, code);
  await multiFactor(user).enroll(assertion, pending.name);
  enrolments.delete(factorId);
}

export async function cancelEnrolment(factorId: string): Promise<void> {
  enrolments.delete(factorId);
}

export async function unenroll(factorId: string): Promise<void> {
  const user = firebaseAuth().currentUser;
  if (!user) throw Object.assign(new Error("Sign in first"), { code: "auth/no-current-user" });
  await multiFactor(user).unenroll(factorId);
}

/** Firebase can't step up an existing session: sign in again with the code. */
export async function verifyMfa(): Promise<void> {
  throw Object.assign(new Error("Sign in again"), { code: "auth/requires-recent-login" });
}

export function pendingMfaSignIn(): { factors: MfaInfo["factors"] } | null {
  if (!pendingMfa) return null;
  return {
    factors: pendingMfa.hints
      .filter((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID)
      .map((h) => ({
        id: h.uid,
        friendlyName: h.displayName ?? "Authenticator app",
        createdAt: h.enrollmentTime,
      })),
  };
}

export async function completeMfaSignIn(factorId: string, code: string): Promise<void> {
  if (!pendingMfa)
    throw Object.assign(new Error("Sign in again"), { code: "mfa_challenge_expired" });
  const assertion = TotpMultiFactorGenerator.assertionForSignIn(factorId, code);
  await pendingMfa.resolveSignIn(assertion);
  pendingMfa = null;
  await ensureProfile();
}
