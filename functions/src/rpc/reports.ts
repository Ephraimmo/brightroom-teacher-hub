/**
 * Downloadable reports and certificates (tracker P10-06).
 *
 * Learner report: one learner's live attendance, homework and test figures
 * per subject for a period, counted from the records by analytics.ts (P10-05).
 * The app prints it to PDF or downloads it as an Excel workbook.
 *
 * Certificates: a school admin, or a teacher for a subject they teach in the
 * learner's class, issues a certificate. At issue time the learner's figures
 * are counted and kept with it as evidence, with names copied in so the
 * certificate reads the same later. Each has a random verification code that
 * anyone can check on /verify/<code> without signing in; that check shows only
 * what is printed on the certificate. School admins can revoke one (with a
 * reason); verification then says "revoked".
 *
 * Collection: certificates/{id}. Codes are looked up with a single-field query.
 */
import { randomBytes } from "node:crypto";

import {
  countClass,
  learnerSummary,
  myMembershipIds,
  period,
  taughtSubjects,
  type Subjects,
} from "./analytics.js";
import {
  col,
  db,
  getRow,
  isAccountActive,
  isPlatformAdmin,
  iso,
  newId,
  now,
  ref,
  requireReason,
  rows,
  str,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { currentClassMemberships, isLinkedParent, subjectRow } from "./learners.js";
import { GRADE_LEVELS, schoolToday } from "./school-settings.js";
import { displayName } from "./staff.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const fullName = (l: Row) => `${l["first_name"]} ${l["last_name"]}`;
const gradeLabel = (code: unknown) =>
  GRADE_LEVELS.find((g) => g.code === code)?.label ?? String(code ?? "");

function schoolFacts(inst: Row) {
  return {
    id: String(inst.id),
    name: String(inst["name"] ?? ""),
    emis_number: (inst["emis_number"] as string | null) ?? null,
    province: (inst["province"] as string | null) ?? null,
    address: (inst["address"] as string | null) ?? null,
    contact_email: (inst["contact_email"] as string | null) ?? null,
    contact_phone: (inst["contact_phone"] as string | null) ?? null,
  };
}

/**
 * What the caller may see of this learner in this class: all subjects (the
 * learner, a linked parent, a school or platform admin), the subjects they
 * teach there (a teacher), or "none".
 */
async function learnerScope(ctx: RpcContext, learner: Row, cls: Row): Promise<Subjects | "none"> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return "none";
  if (learner["user_id"] === ctx.uid) return null;
  if (await isPlatformAdmin(ctx)) return null;
  if (await isSchoolAdmin(ctx, String(cls["institution_id"]))) return null;
  if (await isLinkedParent(ctx, String(learner.id))) return null;
  const taught = await taughtSubjects(String(cls.id), await myMembershipIds(ctx));
  return taught.size > 0 ? taught : "none";
}

/** The learner's current class (one per school), and its school. */
async function learnerClass(learnerId: string): Promise<{ cls: Row; inst: Row } | null> {
  for (const m of await currentClassMemberships(learnerId, null)) {
    if (!m.cls || m.cls["status"] !== "active") continue;
    const inst = await getRow("institutions", String(m.cls["institution_id"]));
    if (inst?.["status"] === "active") return { cls: m.cls, inst };
  }
  return null;
}

/** p_learner_id, or the caller's own learner record when it is left out. */
async function learnerIdArg(ctx: RpcContext): Promise<string> {
  const given = trimmed(ctx.args["p_learner_id"]);
  if (given || !ctx.uid) return given;
  const [mine] = await rows(col("learners").where("user_id", "==", ctx.uid).limit(1));
  return mine ? String(mine.id) : "";
}

// --- Learner report -----------------------------------------------------------------------------

const learnerReport: RpcHandler = async (ctx) => {
  const learnerId = await learnerIdArg(ctx);
  const p = period(ctx);
  const learner = learnerId ? await getRow("learners", learnerId) : null;
  const place = learner ? await learnerClass(learnerId) : null;
  if (!learner || !place) return fail("LBR03", "Learner not found");
  const scope = await learnerScope(ctx, learner, place.cls);
  if (scope === "none") return fail("LBR03", "Learner not found");

  const taken = (await rows(col("learner_subjects").where("learner_id", "==", learnerId)))
    .map((s) => String(s["subject_code"]))
    .filter((code) => scope === null || scope.has(code));
  const subjects = [];
  for (const code of [...new Set(taken)]) {
    const [counts] = await countClass(place.cls, new Set([code]), p.fromMs, p.toMs, learnerId);
    if (!counts) continue;
    const sub = await subjectRow(code);
    subjects.push({
      subject_code: code,
      subject_name: sub?.name ?? code,
      ...learnerSummary(counts),
    });
  }
  subjects.sort((a, b) => a.subject_name.localeCompare(b.subject_name));
  const [overall] = await countClass(place.cls, scope, p.fromMs, p.toMs, learnerId);

  return {
    from: p.from,
    to: p.to,
    generated_at: new Date().toISOString(),
    school: schoolFacts(place.inst),
    learner: {
      id: learnerId,
      name: fullName(learner),
      learner_number: (learner["learner_number"] as string | null) ?? null,
      grade: gradeLabel(learner["grade_code"]),
      class_name: String(place.cls["name"] ?? ""),
    },
    limited_to_my_subjects: scope !== null,
    overall: overall ? learnerSummary(overall) : null,
    subjects,
  };
};

// --- Certificates -------------------------------------------------------------------------------

export const CERTIFICATE_KINDS = ["completion", "achievement", "participation"] as const;

/** Crockford base 32 (no I, L, O, U): easy to read aloud and type. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function newCode(): string {
  const bytes = randomBytes(10);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % 32];
  return `LB-${out.slice(0, 5)}-${out.slice(5)}`;
}

/** What someone typed, in the stored form (case, spaces, look-alike letters forgiven). */
export function normaliseCode(v: unknown): string | null {
  const raw = (typeof v === "string" ? v : "")
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  const body = raw.startsWith("LB") ? raw.slice(2) : raw;
  if (!/^[0-9A-HJKMNP-TV-Z]{10}$/.test(body)) return null;
  return `LB-${body.slice(0, 5)}-${body.slice(5)}`;
}

function certificateOut(c: Row, full: boolean) {
  const base = {
    id: String(c.id),
    code: String(c["code"]),
    kind: c["kind"],
    title: c["title"],
    note: c["note"] ?? null,
    learner_name: c["learner_name"],
    school_name: c["school_name"],
    school_emis_number: c["school_emis_number"] ?? null,
    grade: c["grade"] ?? null,
    class_name: c["class_name"] ?? null,
    subject_name: c["subject_name"] ?? null,
    issued_on: c["issued_on"],
    issued_by_name: c["issued_by_name"] ?? null,
    status: c["status"],
    revoked_on: c["revoked_on"] ?? null,
  };
  if (!full) return base;
  return {
    ...base,
    learner_id: c["learner_id"],
    institution_id: c["institution_id"],
    period_from: c["period_from"] ?? null,
    period_to: c["period_to"] ?? null,
    evidence: c["evidence"] ?? null,
    revoked_reason: c["revoked_reason"] ?? null,
    issued_at: iso(c["issued_at"]),
  };
}

const issueCertificate: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const subjectCode = trimmed(ctx.args["p_subject_code"]) || null;
  const kind = str(ctx.args["p_kind"]) ?? "completion";
  const title = trimmed(ctx.args["p_title"]);
  const note = trimmed(ctx.args["p_note"]) || null;
  const p = period(ctx);
  if (!(CERTIFICATE_KINDS as readonly string[]).includes(kind))
    fail("LBRZ1", "Invalid kind", "kind");
  if (title.length < 3 || title.length > 120) fail("LBRZ1", "Invalid title", "title");
  if (note && note.length > 300) fail("LBRZ1", "Note too long", "note");

  const learner = learnerId ? await getRow("learners", learnerId) : null;
  const place = learner ? await learnerClass(learnerId) : null;
  if (!learner || !place || !ctx.uid || !(await isAccountActive(ctx.uid))) {
    return fail("LBR03", "Learner not found");
  }
  const institutionId = String(place.inst.id);
  const admin = (await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, institutionId));
  if (!admin) {
    const taught = await taughtSubjects(String(place.cls.id), await myMembershipIds(ctx));
    if (!subjectCode || !taught.has(subjectCode)) {
      return fail("42501", "Only the school's admins, or the subject's teacher, can issue this");
    }
  }
  let subjectName: string | null = null;
  if (subjectCode) {
    const taking = await getRow("learner_subjects", `${learnerId}_${subjectCode}`);
    if (!taking) return fail("LBRZ2", "The learner doesn't take this subject", "subject");
    subjectName = (await subjectRow(subjectCode))?.name ?? subjectCode;
  }

  // Evidence from the records, counted now and kept with the certificate.
  const [counts] = await countClass(
    place.cls,
    subjectCode ? new Set([subjectCode]) : null,
    p.fromMs,
    p.toMs,
    learnerId,
  );
  const evidence = counts ? learnerSummary(counts) : null;
  const issuer = displayName(await getRow("profiles", ctx.uid), "");

  const id = newId();
  const code = await db().runTransaction(async (tx) => {
    let candidate = newCode();
    for (let i = 0; i < 5; i++) {
      const taken = await rows(col("certificates").where("code", "==", candidate).limit(1), tx);
      if (taken.length === 0) break;
      candidate = newCode();
    }
    tx.create(ref("certificates", id), {
      id,
      code: candidate,
      institution_id: institutionId,
      learner_id: learnerId,
      class_id: String(place.cls.id),
      subject_code: subjectCode,
      kind,
      title,
      note,
      learner_name: fullName(learner),
      school_name: String(place.inst["name"] ?? ""),
      school_emis_number: (place.inst["emis_number"] as string | null) ?? null,
      grade: gradeLabel(learner["grade_code"]),
      class_name: String(place.cls["name"] ?? ""),
      subject_name: subjectName,
      period_from: p.from,
      period_to: p.to,
      evidence: evidence
        ? {
            live: evidence.live,
            homework: evidence.homework,
            tests: evidence.tests,
            attention: evidence.attention,
          }
        : null,
      issued_on: schoolToday(),
      issued_at: now(),
      issued_by: ctx.uid,
      issued_by_name: issuer || null,
      status: "valid",
      revoked_on: null,
      revoked_reason: null,
      revoked_by: null,
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: admin ? "school_admin" : "teacher",
        institution_id: institutionId,
        action: "certificate.issue",
        entity_type: "certificate",
        entity_id: id,
        after: { learner_id: learnerId, kind, subject_code: subjectCode, code: candidate },
      },
      tx,
    );
    return candidate;
  });
  return { id, code };
};

const revokeCertificate: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_certificate_id"]);
  const reason = requireReason(ctx.args["p_reason"]);
  const c = id ? await getRow("certificates", id) : null;
  if (!c) return fail("LBR03", "Certificate not found");
  const institutionId = String(c["institution_id"]);
  if (!(await isPlatformAdmin(ctx)) && !(await isSchoolAdmin(ctx, institutionId))) {
    return fail("42501", "Only this school's administrators can do this");
  }
  if (c["status"] === "revoked") return false;
  await db().runTransaction(async (tx) => {
    tx.update(ref("certificates", id), {
      status: "revoked",
      revoked_on: schoolToday(),
      revoked_reason: reason,
      revoked_by: ctx.uid,
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: "school_admin",
        institution_id: institutionId,
        action: "certificate.revoke",
        entity_type: "certificate",
        entity_id: id,
        reason,
      },
      tx,
    );
  });
  return true;
};

/** A school's certificates: all for admins; a teacher sees the ones they issued. */
const schoolCertificates: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  if (!ctx.uid || !institutionId || !(await isAccountActive(ctx.uid))) {
    return fail("LBR03", "School not found");
  }
  const admin = (await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, institutionId));
  const list = await rows(col("certificates").where("institution_id", "==", institutionId));
  return list
    .filter((c) => admin || c["issued_by"] === ctx.uid)
    .sort((a, b) => String(b["issued_on"]).localeCompare(String(a["issued_on"])))
    .map((c) => certificateOut(c, true));
};

/** May the caller see this learner's certificates? Staff also see revoked ones. */
async function certificateViewer(
  ctx: RpcContext,
  learnerId: string,
  institutionId: string | null,
): Promise<"staff" | "family" | null> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  if (await isPlatformAdmin(ctx)) return "staff";
  if (institutionId && (await isSchoolAdmin(ctx, institutionId))) return "staff";
  const learner = await getRow("learners", learnerId);
  if (!learner) return null;
  if (learner["user_id"] === ctx.uid || (await isLinkedParent(ctx, learnerId))) return "family";
  const place = await learnerClass(learnerId);
  if (place) {
    const taught = await taughtSubjects(String(place.cls.id), await myMembershipIds(ctx));
    if (taught.size > 0) return "staff";
  }
  return null;
}

const learnerCertificates: RpcHandler = async (ctx) => {
  const learnerId = await learnerIdArg(ctx);
  const list = learnerId
    ? await rows(col("certificates").where("learner_id", "==", learnerId))
    : [];
  const out = [];
  const seen = new Map<string, "staff" | "family" | null>();
  for (const c of list) {
    const inst = String(c["institution_id"]);
    if (!seen.has(inst)) seen.set(inst, await certificateViewer(ctx, learnerId, inst));
    const who = seen.get(inst);
    if (!who || (who === "family" && c["status"] !== "valid")) continue;
    out.push(certificateOut(c, true));
  }
  if (out.length === 0 && !(await certificateViewer(ctx, learnerId, null))) {
    return fail("LBR03", "Learner not found");
  }
  return out.sort((a, b) => String(b.issued_on).localeCompare(String(a.issued_on)));
};

const certificateDetail: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_certificate_id"]);
  const c = id ? await getRow("certificates", id) : null;
  if (!c) return fail("LBR03", "Certificate not found");
  const who = await certificateViewer(ctx, String(c["learner_id"]), String(c["institution_id"]));
  if (!who || (who === "family" && c["status"] !== "valid")) {
    return fail("LBR03", "Certificate not found");
  }
  return certificateOut(c, true);
};

/** Public check of a code: only what is printed on the certificate. No sign-in needed. */
const verifyCertificate: RpcHandler = async (ctx) => {
  const code = normaliseCode(ctx.args["p_code"]);
  if (!code) return { status: "not_found" };
  const [c] = await rows(col("certificates").where("code", "==", code).limit(1));
  if (!c) return { status: "not_found" };
  return {
    status: c["status"] === "valid" ? "valid" : "revoked",
    code,
    kind: c["kind"],
    title: c["title"],
    learner_name: c["learner_name"],
    school_name: c["school_name"],
    grade: c["grade"] ?? null,
    subject_name: c["subject_name"] ?? null,
    issued_on: c["issued_on"],
    revoked_on: c["revoked_on"] ?? null,
  };
};

export const REPORT_HANDLERS: Record<string, RpcHandler> = {
  learner_report: learnerReport,
  issue_certificate: issueCertificate,
  revoke_certificate: revokeCertificate,
  school_certificates: schoolCertificates,
  learner_certificates: learnerCertificates,
  certificate_detail: certificateDetail,
  verify_certificate: verifyCertificate,
};
