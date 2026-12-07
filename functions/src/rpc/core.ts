/**
 * Shared data access and checks for rpc handlers.
 *
 * Convention (docs/plan/13-firebase-migration.md): every Postgres table is a
 * Firestore collection with the SAME name, every row a document with the SAME
 * column names. Rows with a uuid primary key use it as the document id;
 * tables keyed by other columns use the key joined by "_" (see docId()).
 * Timestamps are Firestore Timestamps and are returned to the app as ISO text.
 *
 * Ports of: is_account_active(), has_role(), is_mfa_verified(),
 * is_platform_admin(), require_platform_admin(), require_reason(),
 * require_valid_email() and the audit log (P2-03, P2-05, P2-06, P3-01).
 */
import { randomUUID } from "node:crypto";

import {
  FieldValue,
  getFirestore,
  Timestamp,
  type DocumentData,
  type Transaction,
} from "firebase-admin/firestore";

import { fail } from "./fail.js";
import type { RpcContext } from "./types.js";

export const db = () => getFirestore();
export const now = () => FieldValue.serverTimestamp();
export const newId = () => randomUUID();

/** Document id for a table keyed by several columns, e.g. user_roles (user_id, role). */
export const docId = (...parts: (string | number)[]) => parts.join("_");

export const col = (table: string) => db().collection(table);
export const ref = (table: string, id: string) => db().collection(table).doc(id);

export type Row = DocumentData & { id?: string };

export async function getRow<T extends Row = Row>(
  table: string,
  id: string | null | undefined,
  tx?: Transaction,
): Promise<T | null> {
  if (!id) return null;
  const snap = tx ? await tx.get(ref(table, id)) : await ref(table, id).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as T) : null;
}

export async function rows<T extends Row = Row>(
  q: FirebaseFirestore.Query,
  tx?: Transaction,
): Promise<T[]> {
  const snap = tx ? await tx.get(q) : await q.get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
}

/** Firestore Timestamp (or Date / ISO text) to ISO text, as Postgres timestamptz came back. */
export function iso(v: unknown): string | null {
  if (v instanceof Timestamp) return v.toDate().toISOString();
  if (v instanceof Date) return v.toISOString();
  return typeof v === "string" ? v : null;
}

export const millis = (v: unknown): number | null => {
  const s = iso(v);
  return s ? Date.parse(s) : null;
};

/** Replaces every Timestamp in a row with ISO text, for returning to the app. */
export function out<T extends Row>(row: T): T {
  const copy: Row = {};
  for (const [k, v] of Object.entries(row)) copy[k] = v instanceof Timestamp ? iso(v) : v;
  return copy as T;
}

// --- Arguments ---------------------------------------------------------------------

export const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
export const trimmed = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** Trimmed text, or null when empty (Postgres nullif(btrim(x), '')). */
export const blankNull = (v: unknown): string | null => trimmed(v) || null;
export const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
export const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) ? v : null;

// --- Accounts and platform roles (P2-03, P2-05, P2-06) --------------------------------

export const PLATFORM_ROLES = [
  "platform_admin",
  "school_admin",
  "teacher",
  "learner",
  "parent",
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];
export const isPlatformRole = (v: unknown): v is PlatformRole =>
  typeof v === "string" && (PLATFORM_ROLES as readonly string[]).includes(v);

export const ACCOUNT_STATUSES = ["active", "suspended", "deactivated"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** No account_states row means active. */
export async function accountStatus(uid: string, tx?: Transaction): Promise<AccountStatus> {
  const row = await getRow("account_states", uid, tx);
  return (row?.["status"] as AccountStatus | undefined) ?? "active";
}

export async function isAccountActive(uid: string | null, tx?: Transaction): Promise<boolean> {
  return Boolean(uid) && (await accountStatus(uid!, tx)) === "active";
}

export async function globalRoles(uid: string): Promise<PlatformRole[]> {
  const list = await rows(col("user_roles").where("user_id", "==", uid));
  return list.map((r) => r["role"]).filter(isPlatformRole);
}

/** Was this session signed in with the second factor (Supabase's aal2)? */
export const isMfaVerified = (ctx: RpcContext) =>
  Boolean(ctx.token?.firebase?.sign_in_second_factor);

/** has_role(): roles count only for active accounts. */
export async function hasRole(ctx: RpcContext, role: PlatformRole): Promise<boolean> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return false;
  return (await getRow("user_roles", docId(ctx.uid, role))) !== null;
}

/** P2-06: platform admin powers need an active account AND an MFA-verified session. */
export async function isPlatformAdmin(ctx: RpcContext): Promise<boolean> {
  return isMfaVerified(ctx) && (await hasRole(ctx, "platform_admin"));
}

export async function requirePlatformAdmin(ctx: RpcContext): Promise<string> {
  if (!ctx.uid || !(await isPlatformAdmin(ctx))) {
    fail("42501", "Only platform administrators can do this");
  }
  return ctx.uid;
}

export function requireReason(reason: unknown): string {
  const r = trimmed(reason);
  if (r.length < 3) fail("LBR02", "A reason is required");
  return r;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** require_valid_email(): lower-cased, trimmed, or LBR30 with the field as HINT. */
export function requireValidEmail(email: unknown, field: string): string {
  const v = trimmed(email).toLowerCase();
  if (!EMAIL.test(v)) fail("LBR30", "Invalid email", field);
  return v;
}

/** The caller's confirmed email, lower-cased, or null. */
export const confirmedEmail = (ctx: RpcContext): string | null =>
  ctx.token?.email && ctx.token.email_verified ? ctx.token.email.toLowerCase() : null;

// --- Audit log ------------------------------------------------------------------------

export interface AuditEntry {
  actor_user_id: string | null;
  actor_role: string | null;
  institution_id?: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
}

/** Increasing numeric id (ms * 1000 + random), below 2^53, so the app can page with "older than id". */
const auditId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);

/** Append to audit_log, inside the caller's transaction when given. */
export function writeAudit(entry: AuditEntry, tx?: Transaction): void | Promise<unknown> {
  const id = auditId();
  const doc = ref("audit_log", String(id));
  const row = {
    id,
    occurred_at: now(),
    institution_id: null,
    before: null,
    after: null,
    reason: null,
    ...entry,
  };
  if (tx) {
    tx.create(doc, row);
    return;
  }
  return doc.create(row);
}
