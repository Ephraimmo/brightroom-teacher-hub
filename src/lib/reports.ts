/**
 * Learner reports and certificates (tracker P10-06). The server counts the
 * records and decides who may see or issue what (functions/src/rpc/reports.ts).
 */
import type { AttentionReason } from "@/domain/analytics";
import type { CertificateKind, ReportFigures } from "@/domain/reports";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { rpcOrThrow } from "@/lib/rpc";

export interface LearnerReport {
  from: string;
  to: string;
  generatedAt: string;
  school: {
    id: string;
    name: string;
    emisNumber: string | null;
    province: string | null;
    address: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
  };
  learner: {
    id: string;
    name: string;
    learnerNumber: string | null;
    grade: string;
    className: string;
  };
  /** True when a teacher sees only the subjects they teach. */
  limitedToMySubjects: boolean;
  overall: ReportFigures | null;
  subjects: (ReportFigures & { subjectCode: string; subjectName: string })[];
}

export interface Certificate {
  id: string;
  code: string;
  kind: CertificateKind;
  title: string;
  note: string | null;
  learnerId: string;
  learnerName: string;
  institutionId: string;
  schoolName: string;
  schoolEmisNumber: string | null;
  grade: string | null;
  className: string | null;
  subjectName: string | null;
  issuedOn: string;
  issuedByName: string | null;
  status: "valid" | "revoked";
  revokedOn: string | null;
  revokedReason: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  /** The learner's figures, counted when it was issued. */
  evidence: ReportFigures | null;
}

export interface CertificateCheck {
  status: "valid" | "revoked" | "not_found";
  code?: string;
  kind?: CertificateKind;
  title?: string;
  learnerName?: string;
  schoolName?: string;
  grade?: string | null;
  subjectName?: string | null;
  issuedOn?: string;
  revokedOn?: string | null;
}

export interface IssueInput {
  learnerId: string;
  subjectCode: string | null;
  kind: CertificateKind;
  title: string;
  note: string;
  from: string;
  to: string;
}

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const orNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const text = (v: unknown) => (v === null || v === undefined ? null : String(v));
const obj = (v: unknown): Row => (v && typeof v === "object" ? (v as Row) : {});

export function figuresOf(r: Row): ReportFigures {
  const live = obj(r["live"]);
  const hw = obj(r["homework"]);
  const t = obj(r["tests"]);
  return {
    live: {
      expected: n(live["expected"]),
      attended: n(live["attended"]),
      onTime: n(live["on_time"]),
      minutes: n(live["minutes"]),
    },
    homework: {
      expected: n(hw["expected"]),
      handedIn: n(hw["handed_in"]),
      onTime: n(hw["on_time"]),
      marked: n(hw["marked"]),
      averageMark: orNull(hw["average_mark"]),
    },
    tests: {
      expected: n(t["expected"]),
      written: n(t["written"]),
      marked: n(t["marked"]),
      average: orNull(t["average"]),
      trend: orNull(t["trend"]),
    },
    attention: ((r["attention"] as unknown[] | null) ?? []).map(String) as AttentionReason[],
  };
}

function certificateOf(r: Row): Certificate {
  return {
    id: String(r["id"]),
    code: String(r["code"]),
    kind: String(r["kind"]) as CertificateKind,
    title: String(r["title"] ?? ""),
    note: text(r["note"]),
    learnerId: String(r["learner_id"] ?? ""),
    learnerName: String(r["learner_name"] ?? ""),
    institutionId: String(r["institution_id"] ?? ""),
    schoolName: String(r["school_name"] ?? ""),
    schoolEmisNumber: text(r["school_emis_number"]),
    grade: text(r["grade"]),
    className: text(r["class_name"]),
    subjectName: text(r["subject_name"]),
    issuedOn: String(r["issued_on"] ?? ""),
    issuedByName: text(r["issued_by_name"]),
    status: r["status"] === "revoked" ? "revoked" : "valid",
    revokedOn: text(r["revoked_on"]),
    revokedReason: text(r["revoked_reason"]),
    periodFrom: text(r["period_from"]),
    periodTo: text(r["period_to"]),
    evidence: r["evidence"] ? figuresOf(obj(r["evidence"])) : null,
  };
}

export const learnerReportKey = (learnerId: string | null, from: string, to: string) =>
  ["learner-report", learnerId ?? "me", from, to] as const;
export const schoolCertificatesKey = (institutionId: string) =>
  ["certificates", "school", institutionId] as const;
export const learnerCertificatesKey = (learnerId: string | null) =>
  ["certificates", "learner", learnerId ?? "me"] as const;
export const certificateKey = (id: string) => ["certificates", "one", id] as const;

/** One learner's report; null learnerId = the signed-in learner. */
export async function learnerReport(
  learnerId: string | null,
  from: string,
  to: string,
): Promise<LearnerReport> {
  if (isDemo()) return demo.learnerReport(learnerId, from, to);
  const r = obj(
    await rpcOrThrow("learner_report", { p_learner_id: learnerId, p_from: from, p_to: to }),
  );
  const s = obj(r["school"]);
  const l = obj(r["learner"]);
  return {
    from: String(r["from"]),
    to: String(r["to"]),
    generatedAt: String(r["generated_at"] ?? new Date().toISOString()),
    school: {
      id: String(s["id"] ?? ""),
      name: String(s["name"] ?? ""),
      emisNumber: text(s["emis_number"]),
      province: text(s["province"]),
      address: text(s["address"]),
      contactEmail: text(s["contact_email"]),
      contactPhone: text(s["contact_phone"]),
    },
    learner: {
      id: String(l["id"] ?? ""),
      name: String(l["name"] ?? ""),
      learnerNumber: text(l["learner_number"]),
      grade: String(l["grade"] ?? ""),
      className: String(l["class_name"] ?? ""),
    },
    limitedToMySubjects: Boolean(r["limited_to_my_subjects"]),
    overall: r["overall"] ? figuresOf(obj(r["overall"])) : null,
    subjects: ((r["subjects"] as Row[] | null) ?? []).map((x) => ({
      ...figuresOf(x),
      subjectCode: String(x["subject_code"]),
      subjectName: String(x["subject_name"] ?? x["subject_code"]),
    })),
  };
}

export async function issueCertificate(input: IssueInput): Promise<{ id: string; code: string }> {
  if (isDemo()) return demo.issueCertificate(input);
  const r = obj(
    await rpcOrThrow("issue_certificate", {
      p_learner_id: input.learnerId,
      p_subject_code: input.subjectCode,
      p_kind: input.kind,
      p_title: input.title.trim(),
      p_note: input.note.trim() || null,
      p_from: input.from || null,
      p_to: input.to || null,
    }),
  );
  return { id: String(r["id"]), code: String(r["code"]) };
}

export async function revokeCertificate(id: string, reason: string): Promise<boolean> {
  if (isDemo()) return demo.revokeCertificate(id, reason);
  return Boolean(
    await rpcOrThrow("revoke_certificate", { p_certificate_id: id, p_reason: reason.trim() }),
  );
}

export async function schoolCertificates(institutionId: string): Promise<Certificate[]> {
  if (isDemo()) return demo.schoolCertificates(institutionId);
  const r = await rpcOrThrow<Row[]>("school_certificates", { p_institution_id: institutionId });
  return (r ?? []).map(certificateOf);
}

/** null learnerId = the signed-in learner. */
export async function learnerCertificates(learnerId: string | null): Promise<Certificate[]> {
  if (isDemo()) return demo.learnerCertificates(learnerId);
  const r = await rpcOrThrow<Row[]>("learner_certificates", { p_learner_id: learnerId });
  return (r ?? []).map(certificateOf);
}

export async function certificateDetail(id: string): Promise<Certificate> {
  if (isDemo()) return demo.certificateDetail(id);
  return certificateOf(obj(await rpcOrThrow("certificate_detail", { p_certificate_id: id })));
}

/** Anyone, signed in or not, can check a code. */
export async function verifyCertificate(code: string): Promise<CertificateCheck> {
  if (isDemo()) return demo.verifyCertificate(code);
  const r = obj(await rpcOrThrow("verify_certificate", { p_code: code }));
  if (r["status"] !== "valid" && r["status"] !== "revoked") return { status: "not_found" };
  return {
    status: r["status"],
    code: String(r["code"] ?? ""),
    kind: String(r["kind"]) as CertificateKind,
    title: String(r["title"] ?? ""),
    learnerName: String(r["learner_name"] ?? ""),
    schoolName: String(r["school_name"] ?? ""),
    grade: text(r["grade"]),
    subjectName: text(r["subject_name"]),
    issuedOn: String(r["issued_on"] ?? ""),
    revokedOn: text(r["revoked_on"]),
  };
}
