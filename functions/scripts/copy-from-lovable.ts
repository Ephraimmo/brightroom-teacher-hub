/**
 * Stage F9 of docs/plan/13-firebase-migration.md: the one-off copy from Lovable
 * Cloud (Supabase) to Firebase. The owner runs it once, from their own machine.
 *
 * What Lovable Cloud holds: only the sign-in accounts (auth.users) and the
 * `profiles` and `user_roles` tables. Every db/pending/*.sql change is still
 * "waiting to be applied" (db/pending/README.md), so there are no school,
 * learner or lesson rows to copy. This script copies:
 *   auth.users  -> Firebase Authentication users with the SAME uid, so every
 *                  user_id stays valid. Passwords can't be copied, because the
 *                  admin API doesn't expose the hashes.
 *   profiles    -> profiles/{uid}, in the shape ensure_my_profile creates.
 *   user_roles  -> user_roles/{uid}_{role}, marked copied_from so the
 *                  onRoleGranted trigger doesn't notify anyone.
 * Nothing that already exists in Firebase is overwritten, so it is safe to run
 * again.
 *
 * Steps (from the functions folder):
 *   1. Dry run. Reads only, prints what would be copied and any problems:
 *        node scripts/copy-from-lovable.ts --project <firebase-project-id>
 *   2. Copy:
 *        node scripts/copy-from-lovable.ts --project <id> --write
 *   3. Ask everyone to set a password. Sends Firebase's "reset password" email,
 *      once per person; edit that template first (Authentication -> Templates):
 *        node scripts/copy-from-lovable.ts --project <id> --send-invites
 *   Add --only you@example.com to any step to try it on one account first.
 *
 * Needs, as environment variables (never in the repo):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   read the Lovable Cloud data
 *   GOOGLE_APPLICATION_CREDENTIALS            a Firebase service-account key
 *                                             file (or `gcloud auth
 *                                             application-default login`)
 *   VITE_FIREBASE_API_KEY                     the public web key (--send-invites only)
 * Set FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST to rehearse
 * against the emulators.
 *
 * Developed only, not tested.
 */
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth, type UserImportRecord } from "firebase-admin/auth";
import { getFirestore, Timestamp, type DocumentReference } from "firebase-admin/firestore";

interface SupabaseUser {
  id: string;
  email?: string | null;
  phone?: string | null;
  email_confirmed_at?: string | null;
  created_at?: string | null;
  last_sign_in_at?: string | null;
  banned_until?: string | null;
  is_anonymous?: boolean;
  user_metadata?: Record<string, unknown> | null;
  factors?: { status?: string }[] | null;
}

interface ProfileRow {
  id: string;
  full_name: string | null;
  display_name: string | null;
  avatar_url: string | null;
  preferences: unknown;
  created_at: string | null;
}

interface RoleRow {
  user_id: string;
  role: string;
  created_at: string | null;
}

const ROLES = new Set(["platform_admin", "school_admin", "teacher", "learner", "parent"]);
const COPIED_FROM = "lovable_cloud";

// ---------- arguments ----------

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const option = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? (argv[i + 1] ?? null) : null;
};
const project = option("--project");
const only = option("--only")?.trim().toLowerCase() ?? null;
const write = flag("--write");
const sendInvites = flag("--send-invites");

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!project) stop("Give the Firebase project id: --project <id>");
if (write && sendInvites) stop("Run --write first, then --send-invites as a separate step.");

// ---------- Lovable Cloud (Supabase) ----------

const supabaseUrl = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];

async function supabaseGet<T>(path: string): Promise<T> {
  const res = await fetch(`${supabaseUrl}${path}`, {
    headers: { apikey: serviceKey!, authorization: `Bearer ${serviceKey}` },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) stop(`Lovable Cloud refused ${path.split("?")[0]}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function supabaseUsers(): Promise<SupabaseUser[]> {
  const all: SupabaseUser[] = [];
  for (let page = 1; ; page++) {
    const body = await supabaseGet<{ users?: SupabaseUser[] }>(
      `/auth/v1/admin/users?page=${page}&per_page=1000`,
    );
    const users = body.users ?? [];
    all.push(...users);
    if (users.length < 1000) return all;
  }
}

async function supabaseTable<T>(table: string, columns: string): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += 1000) {
    const batch = await supabaseGet<T[]>(
      `/rest/v1/${table}?select=${columns}&order=created_at.asc&offset=${from}&limit=1000`,
    );
    all.push(...batch);
    if (batch.length < 1000) return all;
  }
}

// ---------- helpers ----------

const stamp = (iso: string | null | undefined) => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(ms) ? null : Timestamp.fromMillis(ms);
};
const httpDate = (iso: string | null | undefined) => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(ms) ? undefined : new Date(ms).toUTCString();
};
/** a***@example.com: enough to recognise in the output, without the full address. */
const masked = (email: string) => email.replace(/^(.).*(@.*)$/, "$1***$2");
const text = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

/** Creates the document unless it exists; true if it was created. */
async function createIfMissing(doc: DocumentReference, data: Record<string, unknown>) {
  try {
    await doc.create(data);
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === 6) return false; // ALREADY_EXISTS
    throw e;
  }
}

// ---------- main ----------

initializeApp({ credential: applicationDefault(), projectId: project });
const auth = getAuth();
const db = getFirestore();

async function copy() {
  if (!supabaseUrl || !serviceKey) stop("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const [users, profiles, roles] = await Promise.all([
    supabaseUsers(),
    supabaseTable<ProfileRow>(
      "profiles",
      "id,full_name,display_name,avatar_url,preferences,created_at",
    ),
    supabaseTable<RoleRow>("user_roles", "user_id,role,created_at"),
  ]);
  const problems: string[] = [];
  const chosen = users.filter((u) => {
    const email = u.email?.trim().toLowerCase();
    if (!email || u.is_anonymous) {
      problems.push(`${u.id}: no email address, not copied (sign-in here is by email)`);
      return false;
    }
    return !only || email === only;
  });
  const ids = new Set(chosen.map((u) => u.id));
  const profileOf = new Map(profiles.map((p) => [p.id, p]));
  const withPhone = chosen.filter((u) => u.phone).length;
  const withMfa = chosen.filter((u) => (u.factors ?? []).some((f) => f.status === "verified"));

  // Users already in Firebase (from an earlier run, or since signed up) are left as they are.
  const existing = new Set<string>();
  for (let i = 0; i < chosen.length; i += 100) {
    const found = await auth.getUsers(chosen.slice(i, i + 100).map((u) => ({ uid: u.id })));
    for (const u of found.users) existing.add(u.uid);
  }
  const toImport = chosen.filter((u) => !existing.has(u.id));

  const records: UserImportRecord[] = toImport.map((u) => {
    const meta = u.user_metadata ?? {};
    const name = text(profileOf.get(u.id)?.full_name, 100) ?? text(meta["full_name"], 100);
    const banned = u.banned_until ? Date.parse(u.banned_until) > Date.now() : false;
    const creationTime = httpDate(u.created_at);
    const lastSignInTime = httpDate(u.last_sign_in_at);
    return {
      uid: u.id,
      email: u.email!.trim().toLowerCase(),
      emailVerified: Boolean(u.email_confirmed_at),
      ...(name ? { displayName: name } : {}),
      disabled: banned,
      metadata: {
        ...(creationTime ? { creationTime } : {}),
        ...(lastSignInTime ? { lastSignInTime } : {}),
      },
    };
  });
  const rolesToCopy = roles.filter((r) => ids.has(r.user_id));
  for (const r of rolesToCopy) {
    if (!ROLES.has(r.role)) problems.push(`${r.user_id}: unknown role "${r.role}", not copied`);
  }

  console.log(
    `Lovable Cloud: ${users.length} accounts, ${profiles.length} profiles, ${roles.length} roles.`,
  );
  console.log(
    `Chosen: ${chosen.length} accounts (${existing.size} already in Firebase, left alone).`,
  );
  console.log(
    `To add: ${records.length} accounts; profiles and ${rolesToCopy.length} roles if missing.`,
  );
  if (withPhone)
    console.log(`${withPhone} accounts have a phone number. It isn't copied (email sign-in only).`);
  if (withMfa.length) {
    console.log(
      `${withMfa.length} accounts use an authenticator app. It can't be copied, so they must set it up again:`,
    );
    for (const u of withMfa) console.log(`  ${masked(u.email!)}`);
  }

  if (!write) {
    for (const p of problems) console.log(`Problem: ${p}`);
    console.log("Dry run: nothing written. Add --write to copy.");
    return;
  }

  let imported = 0;
  const failed = new Set<string>();
  for (let i = 0; i < records.length; i += 1000) {
    const batch = records.slice(i, i + 1000);
    const result = await auth.importUsers(batch);
    imported += result.successCount;
    for (const e of result.errors) {
      const r = batch[e.index]!;
      failed.add(r.uid);
      problems.push(`${r.uid} (${masked(r.email!)}): not added: ${e.error.message}`);
    }
  }
  const inFirebase = new Set(existing);
  for (const r of records) if (!failed.has(r.uid)) inFirebase.add(r.uid);

  let profilesMade = 0;
  for (const u of chosen) {
    if (!inFirebase.has(u.id)) continue;
    const p = profileOf.get(u.id);
    const created = await createIfMissing(db.collection("profiles").doc(u.id), {
      id: u.id,
      full_name: text(p?.full_name, 100) ?? text(u.user_metadata?.["full_name"], 100) ?? "",
      display_name: text(p?.display_name, 60),
      phone: null,
      preferred_language: "en",
      contact_email: true,
      contact_sms: false,
      contact_whatsapp: false,
      // Lovable's avatar_url isn't a file in our bucket (the app ignores it already).
      avatar_url: null,
      email: u.email!.trim().toLowerCase(),
      ...(p?.preferences && typeof p.preferences === "object"
        ? { preferences: p.preferences }
        : {}),
      created_at: stamp(p?.created_at ?? u.created_at) ?? Timestamp.now(),
      updated_at: Timestamp.now(),
      copied_from: COPIED_FROM,
    });
    if (created) profilesMade++;
  }

  let rolesMade = 0;
  for (const r of rolesToCopy) {
    if (!ROLES.has(r.role) || !inFirebase.has(r.user_id)) continue;
    const created = await createIfMissing(
      db.collection("user_roles").doc(`${r.user_id}_${r.role}`),
      {
        user_id: r.user_id,
        role: r.role,
        created_at: stamp(r.created_at) ?? Timestamp.now(),
        copied_from: COPIED_FROM,
      },
    );
    if (created) rolesMade++;
  }

  for (const p of problems) console.log(`Problem: ${p}`);
  console.log(`Done: ${imported} accounts, ${profilesMade} profiles and ${rolesMade} roles added.`);
  console.log("Next: edit the password reset email template, then run with --send-invites.");
}

/**
 * Sends Firebase's password reset email to each copied account, once
 * (migration_invites/{uid} records it; Firestore rules deny the app access).
 */
async function invite() {
  const apiKey = process.env["VITE_FIREBASE_API_KEY"];
  if (!apiKey) stop("Set VITE_FIREBASE_API_KEY (the public web key in .env).");
  const copied = await db.collection("profiles").where("copied_from", "==", COPIED_FROM).get();
  let sent = 0;
  let skipped = 0;
  for (const doc of copied.docs) {
    const email = String(doc.get("email") ?? "");
    if (!email || (only && email !== only)) continue;
    const marker = db.collection("migration_invites").doc(doc.id);
    if ((await marker.get()).exists) {
      skipped++;
      continue;
    }
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${apiKey}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestType: "PASSWORD_RESET", email }),
        signal: AbortSignal.timeout(30_000),
      },
    ).catch(() => null);
    if (!res?.ok) {
      console.log(
        `Problem: ${doc.id} (${masked(email)}): email not sent (HTTP ${res?.status ?? "-"})`,
      );
      continue;
    }
    await marker.set({ user_id: doc.id, sent_at: Timestamp.now() });
    sent++;
    await new Promise((r) => setTimeout(r, 250)); // stay well under the sending limits
  }
  console.log(`Invitations: ${sent} sent, ${skipped} already sent earlier.`);
}

await (sendInvites ? invite() : copy());
