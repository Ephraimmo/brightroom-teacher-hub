/**
 * Learner reports and certificates (tracker P10-06): labels, checks and the
 * layout of the Excel download. The server (functions/src/rpc/reports.ts)
 * decides who may see or issue what.
 */
import { ATTENTION_LABEL, percent, type AttentionReason } from "./analytics";
import type { XlsxCell, XlsxSheet } from "./xlsx";

export const CERTIFICATE_KINDS = ["completion", "achievement", "participation"] as const;
export type CertificateKind = (typeof CERTIFICATE_KINDS)[number];

export const CERTIFICATE_KIND_LABEL: Record<CertificateKind, string> = {
  completion: "Certificate of completion",
  achievement: "Certificate of achievement",
  participation: "Certificate of participation",
};

/** The line under the learner's name on the certificate. */
export const CERTIFICATE_KIND_PHRASE: Record<CertificateKind, string> = {
  completion: "has successfully completed",
  achievement: "is recognised for outstanding achievement in",
  participation: "took part with commitment in",
};

export const certificateKindLabel = (k: string) =>
  CERTIFICATE_KIND_LABEL[k as CertificateKind] ?? "Certificate";
export const certificateKindPhrase = (k: string) =>
  CERTIFICATE_KIND_PHRASE[k as CertificateKind] ?? "has completed";

/**
 * A code as typed (any case, spaces, dashes; O for 0 and I or L for 1) in the
 * stored form "LB-XXXXX-XXXXX", or null. Same rule as the server.
 */
export function normaliseCertificateCode(v: string): string | null {
  const raw = v.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  const body = raw.startsWith("LB") ? raw.slice(2) : raw;
  if (!/^[0-9A-HJKMNP-TV-Z]{10}$/.test(body)) return null;
  return `LB-${body.slice(0, 5)}-${body.slice(5)}`;
}

/** Where anyone can check a certificate. */
export const verifyPath = (code: string) => `/verify/${encodeURIComponent(code)}`;

export interface CertificateForm {
  learnerId: string;
  subjectCode: string;
  kind: CertificateKind;
  title: string;
  note: string;
  from: string;
  to: string;
}

export type CertificateErrors = Partial<Record<keyof CertificateForm, string>>;

export function validateCertificate(f: CertificateForm): CertificateErrors {
  const e: CertificateErrors = {};
  if (!f.learnerId) e.learnerId = "Choose a learner.";
  const title = f.title.trim();
  if (title.length < 3) e.title = "Give the certificate a title (at least 3 characters).";
  else if (title.length > 120) e.title = "Keep the title to 120 characters.";
  if (f.note.trim().length > 300) e.note = "Keep the note to 300 characters.";
  if (!CERTIFICATE_KINDS.includes(f.kind)) e.kind = "Choose a kind.";
  return e;
}

/** A suggested title from the subject and grade. */
export function suggestedTitle(kind: CertificateKind, subjectName: string | null, grade: string) {
  const what = subjectName ? `${grade} ${subjectName}` : grade;
  return kind === "participation" ? `${what} live lessons and homework` : what;
}

export function reportMessage(e: unknown): string {
  const code = (e as { code?: string } | null)?.code;
  if (code === "LBRY1") return "Choose a period of at most a year, with valid dates.";
  if (code === "LBRZ1") return "Check the certificate's title, kind and note.";
  if (code === "LBRZ2") return "That learner doesn't take this subject.";
  if (code === "LBR02") return "Give a reason of at least 3 characters.";
  if (code === "LBR03") return "Not found, or you don't have access to it.";
  if (code === "42501")
    return "You can't do this. Teachers can issue certificates only for subjects they teach.";
  if (code === "PGRST202") return "This isn't switched on yet.";
  return "Something went wrong. Try again.";
}

// --- Report figures (same shapes as src/lib/reports.ts) ---------------------------------------

export interface ReportFigures {
  live: { expected: number; attended: number; onTime: number; minutes: number };
  homework: {
    expected: number;
    handedIn: number;
    onTime: number;
    marked: number;
    averageMark: number | null;
  };
  tests: {
    expected: number;
    written: number;
    marked: number;
    average: number | null;
    trend: number | null;
  };
  attention: AttentionReason[];
}

export interface ReportForSheet {
  from: string;
  to: string;
  school: { name: string; emisNumber: string | null };
  learner: { name: string; learnerNumber: string | null; grade: string; className: string };
  overall: ReportFigures | null;
  subjects: (ReportFigures & { subjectName: string })[];
}

const figureCells = (f: ReportFigures): XlsxCell[] => [
  f.live.expected,
  f.live.attended,
  percent({ numerator: f.live.attended, denominator: f.live.expected }),
  f.homework.expected,
  f.homework.handedIn,
  percent({ numerator: f.homework.handedIn, denominator: f.homework.expected }),
  f.homework.onTime,
  f.homework.averageMark,
  f.tests.expected,
  f.tests.written,
  f.tests.marked,
  f.tests.average,
  f.tests.trend,
  f.attention.map((a) => ATTENTION_LABEL[a]).join("; "),
];

const FIGURE_HEAD = [
  "Live lessons",
  "Attended",
  "Attendance %",
  "Homework set",
  "Handed in",
  "Handed in %",
  "On time",
  "Homework mark %",
  "Tests set",
  "Tests written",
  "Tests marked",
  "Test average %",
  "Progress (points)",
  "Needs attention",
];

/** The learner report as two Excel sheets: a summary and the figures by subject. */
export function learnerReportSheets(r: ReportForSheet): XlsxSheet[] {
  return [
    {
      name: "Report",
      rows: [
        ["Learner report", ""],
        ["School", r.school.name],
        ["EMIS number", r.school.emisNumber ?? ""],
        ["Learner", r.learner.name],
        ["Learner number", r.learner.learnerNumber ?? ""],
        ["Grade and class", `${r.learner.grade}, class ${r.learner.className}`],
        ["Period", `${r.from} to ${r.to}`],
      ],
    },
    {
      name: "By subject",
      rows: [
        ["Subject", ...FIGURE_HEAD],
        ...r.subjects.map((s) => [s.subjectName, ...figureCells(s)]),
        ...(r.overall ? [["All subjects", ...figureCells(r.overall)]] : []),
      ],
    },
  ];
}
