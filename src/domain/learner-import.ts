/**
 * Bulk learner import (tracker P3-07): reading a spreadsheet, checking every
 * row, and writing reports. Pure functions, so every rule is unit-tested; the
 * database checks each row again when it imports (db/pending/P3-07-learner-import.sql).
 */
import { RELATIONSHIPS, type Relationship } from "./guardians";
import {
  ageOn,
  LEARNER_CATEGORIES,
  LEARNING_MODES,
  subjectsForGrade,
  todayIso,
  type GradeOption,
  type LearnerCategory,
  type LearningMode,
  type Subject,
} from "./learners";
import { isEmail } from "./schools";
import { LANGUAGES, normalizeSaMobile, type LanguageCode } from "./profile";

/** Most rows one upload may hold, and how many are sent per request. */
export const MAX_IMPORT_ROWS = 1000;
export const IMPORT_BATCH_SIZE = 100;

export interface ImportColumn {
  key: keyof LearnerImportRow;
  header: string;
  required: boolean;
  example: string;
  help: string;
  aliases: string[];
}

export const IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "firstName",
    header: "First name",
    required: true,
    example: "Ayanda",
    help: "",
    aliases: ["first_name", "firstname", "name", "first names"],
  },
  {
    key: "lastName",
    header: "Surname",
    required: true,
    example: "Khumalo",
    help: "",
    aliases: ["last_name", "lastname", "last name", "family name"],
  },
  {
    key: "preferredName",
    header: "Preferred name",
    required: false,
    example: "",
    help: "Optional",
    aliases: ["preferred_name", "nickname"],
  },
  {
    key: "dateOfBirth",
    header: "Date of birth",
    required: true,
    example: "2012-05-09",
    help: "YYYY-MM-DD or DD/MM/YYYY",
    aliases: ["date_of_birth", "dob", "birth date", "birthdate"],
  },
  {
    key: "grade",
    header: "Grade",
    required: true,
    example: "Grade 9",
    help: "Grade R to Grade 12, Matric rewrite, Matric upgrade or Exam preparation",
    aliases: ["grade_code", "class grade"],
  },
  {
    key: "subjects",
    header: "Subjects",
    required: false,
    example: "Home Language; Mathematics; Natural Sciences",
    help: "Separate with ; (names or codes)",
    aliases: ["subject", "subject_codes"],
  },
  {
    key: "category",
    header: "Type of learner",
    required: false,
    example: "School learner",
    help: "Optional; default School learner",
    aliases: ["category", "learner type", "type"],
  },
  {
    key: "learningMode",
    header: "How they attend",
    required: false,
    example: "In the classroom",
    help: "In the classroom, Online or Hybrid",
    aliases: ["learning_mode", "learning mode", "mode", "attendance"],
  },
  {
    key: "homeLanguage",
    header: "Home language",
    required: false,
    example: "isiZulu",
    help: "Optional",
    aliases: ["home_language", "language"],
  },
  {
    key: "guardianFirstName",
    header: "Parent first name",
    required: false,
    example: "Mpho",
    help: "Needed to add a new parent record",
    aliases: ["guardian first name", "parent_first_name", "guardian_first_name"],
  },
  {
    key: "guardianLastName",
    header: "Parent surname",
    required: false,
    example: "Khumalo",
    help: "",
    aliases: ["guardian surname", "parent_last_name", "guardian_last_name", "parent last name"],
  },
  {
    key: "guardianRelationship",
    header: "Parent relationship",
    required: false,
    example: "Mother",
    help: "Mother, Father, Legal guardian, Grandparent, Foster parent or Other caregiver",
    aliases: ["relationship", "guardian relationship", "parent_relationship"],
  },
  {
    key: "guardianEmail",
    header: "Parent email",
    required: false,
    example: "mpho@example.com",
    help: "Links to the school's record with this email, or adds one",
    aliases: ["guardian email", "parent_email", "guardian_email"],
  },
  {
    key: "guardianPhone",
    header: "Parent mobile",
    required: false,
    example: "082 123 4567",
    help: "South African mobile",
    aliases: ["guardian mobile", "parent_phone", "guardian_phone", "parent phone", "parent cell"],
  },
  {
    key: "consent",
    header: "Consent given",
    required: true,
    example: "Yes",
    help: "Yes when the parent (or adult learner) agreed to POPIA processing",
    aliases: ["consent", "popia consent"],
  },
];

export interface LearnerImportRow {
  firstName: string;
  lastName: string;
  preferredName: string;
  dateOfBirth: string;
  grade: string;
  subjects: string;
  category: string;
  learningMode: string;
  homeLanguage: string;
  guardianFirstName: string;
  guardianLastName: string;
  guardianRelationship: string;
  guardianEmail: string;
  guardianPhone: string;
  consent: string;
}

/** A row ready to send to the database. */
export interface CleanImportRow {
  line: number;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  dateOfBirth: string;
  gradeCode: string;
  subjectCodes: string[];
  category: LearnerCategory;
  learningMode: LearningMode;
  homeLanguage: LanguageCode | null;
  guardian: {
    firstName: string | null;
    lastName: string | null;
    relationship: Relationship | null;
    email: string | null;
    phone: string | null;
  } | null;
}

export interface CheckedRow {
  /** Spreadsheet line number (the header is line 1). */
  line: number;
  name: string;
  errors: string[];
  clean: CleanImportRow | null;
}

// ---------------------------------------------------------------------------
// CSV

/**
 * RFC 4180 CSV: quoted fields, doubled quotes, commas or semicolons, CRLF, a BOM.
 * Blank lines are kept (as empty rows) so line numbers match the file.
 */
export function parseCsv(text: string): string[][] {
  const BOM = String.fromCharCode(0xfeff);
  const input = text.startsWith(BOM) ? text.slice(1) : text;
  const firstLine = input.split(/\r?\n/, 1)[0] ?? "";
  // Excel in South African locale often saves with semicolons.
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  while (rows.length > 0 && !rows[rows.length - 1]!.some((c) => c.trim() !== "")) rows.pop();
  return rows;
}

const isBlank = (r: readonly string[]) => !r.some((c) => c.trim() !== "");

const needsQuotes = /[",;\r\n]/;
/** Cells starting with these could run as formulas when a report is opened in Excel. */
const FORMULA = /^[=+\-@\t\r]/;

export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return (
    rows
      .map((r) =>
        r
          .map((cell) => {
            let v = cell === null || cell === undefined ? "" : String(cell);
            if (FORMULA.test(v)) v = `'${v}`;
            return needsQuotes.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
          })
          .join(","),
      )
      .join("\r\n") + "\r\n"
  );
}

/** The template: headers, a help row, and one example. */
export function templateCsv(): string {
  return toCsv([
    IMPORT_COLUMNS.map((c) => c.header),
    IMPORT_COLUMNS.map((c) => (c.required ? `Required. ${c.help}`.trim() : c.help || "Optional")),
    IMPORT_COLUMNS.map((c) => c.example),
  ]);
}

// ---------------------------------------------------------------------------
// Headers

const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/** Which column each header is, or the headers that are missing. */
export function mapHeaders(headers: readonly string[]): {
  indexes: Partial<Record<keyof LearnerImportRow, number>>;
  missing: string[];
  unknown: string[];
} {
  const indexes: Partial<Record<keyof LearnerImportRow, number>> = {};
  const unknown: string[] = [];
  headers.forEach((h, i) => {
    const key = squash(h);
    if (!key) return;
    const col = IMPORT_COLUMNS.find(
      (c) => squash(c.header) === key || c.aliases.some((a) => squash(a) === key),
    );
    if (col && indexes[col.key] === undefined) indexes[col.key] = i;
    else if (!col) unknown.push(h);
  });
  const missing = IMPORT_COLUMNS.filter((c) => c.required && indexes[c.key] === undefined).map(
    (c) => c.header,
  );
  return { indexes, missing, unknown };
}

// ---------------------------------------------------------------------------
// Values

/** 2012-05-09, 2012/05/09, 09/05/2012, 9-5-2012 or an Excel serial number → YYYY-MM-DD. */
export function parseDate(input: string): string | null {
  const v = input.trim();
  let y: number;
  let m: number;
  let d: number;
  let match: RegExpExecArray | null;
  if ((match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v))) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v))) {
    // South Africa writes day first.
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if (/^\d{5}$/.test(v)) {
    // Excel stores dates as days since 1899-12-30.
    const date = new Date(Date.UTC(1899, 11, 30) + Number(v) * 86_400_000);
    [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  } else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** "Grade 9", "Gr 9", "9", "G09", "R", "Grade R", "Matric rewrite" → a grade code. */
export function parseGrade(input: string, grades: readonly GradeOption[]): string | null {
  const v = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (!v) return null;
  const exact = grades.find((g) => g.code.toLowerCase() === v || g.label.toLowerCase() === v);
  if (exact) return exact.code;
  const n = /^(?:grade|gr\.?|g)?\s*(r|\d{1,2})$/.exec(v)?.[1];
  if (n === undefined) return null;
  const code = n === "r" ? "G00" : `G${n.padStart(2, "0")}`;
  return grades.some((g) => g.code === code) ? code : null;
}

const byLabel = <T extends { value: string; label: string }>(list: readonly T[], input: string) => {
  const v = squash(input);
  return list.find((x) => squash(x.value) === v || squash(x.label) === v)?.value ?? null;
};

export function parseCategory(input: string): LearnerCategory | null {
  if (!input.trim()) return "school_learner";
  return byLabel(LEARNER_CATEGORIES, input) as LearnerCategory | null;
}

export function parseLearningMode(input: string): LearningMode | null {
  if (!input.trim()) return "in_person";
  const v = squash(input);
  if (["inperson", "classroom", "contact", "faceToFace".toLowerCase()].includes(v)) {
    return "in_person";
  }
  return byLabel(LEARNING_MODES, input) as LearningMode | null;
}

export function parseLanguage(input: string): LanguageCode | null | undefined {
  const v = input.trim().toLowerCase();
  if (!v) return null;
  const hit = LANGUAGES.find(
    (l) =>
      l.code === v ||
      l.name.toLowerCase() === v ||
      // "Zulu", "Xhosa", "Ndebele", "Swati" without the prefix.
      l.name.toLowerCase().replace(/^(isi|si|se|xi|tshi)/, "") ===
        v.replace(/^(isi|si|se|xi|tshi)/, ""),
  );
  return hit ? hit.code : undefined;
}

export function parseRelationship(input: string): Relationship | null | undefined {
  if (!input.trim()) return null;
  const v = squash(input);
  if (v === "mom" || v === "mum") return "mother";
  if (v === "dad") return "father";
  if (
    v === "gran" ||
    v === "granny" ||
    v === "grandmother" ||
    v === "grandfather" ||
    v === "gogo"
  ) {
    return "grandparent";
  }
  return (byLabel(RELATIONSHIPS, input) as Relationship | null) ?? undefined;
}

/** "Home Language; Mathematics" or "HL, MATH" → codes, plus anything unknown. */
export function parseSubjects(
  input: string,
  subjects: readonly Subject[],
): { codes: string[]; unknown: string[] } {
  const codes: string[] = [];
  const unknown: string[] = [];
  for (const part of input.split(/[;,|]/)) {
    const v = part.trim();
    if (!v) continue;
    const hit = subjects.find(
      (s) => s.code.toLowerCase() === v.toLowerCase() || squash(s.name) === squash(v),
    );
    if (hit) {
      if (!codes.includes(hit.code)) codes.push(hit.code);
    } else unknown.push(v);
  }
  return { codes, unknown };
}

const YES = new Set(["yes", "y", "true", "1", "ja", "yebo", "x", "✓"]);

// ---------------------------------------------------------------------------
// Rows

export interface CheckContext {
  /** Grades this school offers. */
  grades: readonly GradeOption[];
  subjects: readonly Subject[];
  /** The school's offering for a grade (P3-09); without it, the CAPS phases apply. */
  offeredFor?: (gradeCode: string) => string[];
  today?: string;
}

/** Turn the sheet into checked rows: what's wrong with each, and the clean values. */
export function checkRows(
  table: readonly string[][],
  context: CheckContext,
): {
  rows: CheckedRow[];
  missingColumns: string[];
  unknownColumns: string[];
  tooMany: boolean;
} {
  // The header is the first row with anything in it; line numbers count from the file's first row.
  const headerAt = table.findIndex((r) => !isBlank(r));
  const headers = headerAt >= 0 ? table[headerAt]! : [];
  const { indexes, missing, unknown } = mapHeaders(headers);
  if (missing.length > 0) {
    return { rows: [], missingColumns: missing, unknownColumns: unknown, tooMany: false };
  }
  const today = context.today ?? todayIso();
  const seen = new Map<string, number>();
  const rows: CheckedRow[] = [];

  table.forEach((cells, i) => {
    if (i <= headerAt || isBlank(cells)) return;
    const line = i + 1;
    const get = (k: keyof LearnerImportRow) => {
      const idx = indexes[k];
      return idx === undefined ? "" : (cells[idx] ?? "").trim();
    };
    // The template's help row.
    if (get("firstName").toLowerCase().startsWith("required")) return;

    const errors: string[] = [];
    const firstName = get("firstName");
    const lastName = get("lastName");
    if (!firstName || firstName.length > 80) errors.push("First name is missing or too long.");
    if (!lastName || lastName.length > 80) errors.push("Surname is missing or too long.");
    const preferred = get("preferredName");
    if (preferred.length > 80) errors.push("Preferred name is too long.");

    const dob = parseDate(get("dateOfBirth"));
    if (!dob) errors.push(`Date of birth "${get("dateOfBirth")}" isn't a date. Use YYYY-MM-DD.`);
    else if (dob < "1940-01-01" || ageOn(dob, today) < 3) {
      errors.push("Date of birth must be from 1940, and the learner at least 3 years old.");
    }

    const gradeCode = parseGrade(get("grade"), context.grades);
    if (!gradeCode) errors.push(`Grade "${get("grade")}" isn't one your school offers.`);
    const grade = context.grades.find((g) => g.code === gradeCode);

    const { codes, unknown: badSubjects } = parseSubjects(get("subjects"), context.subjects);
    if (badSubjects.length > 0) errors.push(`Unknown subject: ${badSubjects.join(", ")}.`);
    if (grade) {
      const fits = new Set(
        context.offeredFor
          ? context.offeredFor(grade.code)
          : subjectsForGrade(context.subjects, grade).map((s) => s.code),
      );
      const wrong = codes.filter((c) => !fits.has(c));
      if (wrong.length > 0) {
        const names = wrong.map((c) => context.subjects.find((s) => s.code === c)?.name ?? c);
        errors.push(`Not offered in ${grade.label}: ${names.join(", ")}.`);
      }
    }

    const category = parseCategory(get("category"));
    if (!category) errors.push(`Type of learner "${get("category")}" isn't recognised.`);
    const mode = parseLearningMode(get("learningMode"));
    if (!mode) errors.push(`"${get("learningMode")}" isn't In the classroom, Online or Hybrid.`);
    const language = parseLanguage(get("homeLanguage"));
    if (language === undefined)
      errors.push(`Home language "${get("homeLanguage")}" isn't recognised.`);

    const gFirst = get("guardianFirstName");
    const gLast = get("guardianLastName");
    const gEmail = get("guardianEmail").toLowerCase();
    const gPhoneRaw = get("guardianPhone");
    const gPhone = gPhoneRaw ? normalizeSaMobile(gPhoneRaw) : null;
    const relationship = parseRelationship(get("guardianRelationship"));
    if (gEmail && !isEmail(gEmail)) errors.push(`Parent email "${gEmail}" isn't valid.`);
    if (gPhoneRaw && !gPhone)
      errors.push(`Parent mobile "${gPhoneRaw}" isn't a South African mobile.`);
    if (relationship === undefined) {
      errors.push(`Parent relationship "${get("guardianRelationship")}" isn't recognised.`);
    }
    const hasGuardian = Boolean(gFirst || gLast || gEmail || gPhoneRaw);
    if (hasGuardian && !gEmail && !gPhoneRaw) {
      errors.push("Give the parent's email or mobile, so their record can be found or added.");
    }
    if (!hasGuardian && dob && ageOn(dob, today) < 18) {
      errors.push("Learners under 18 need a parent: add their email or mobile.");
    }

    if (!YES.has(get("consent").toLowerCase())) {
      errors.push('Consent must be "Yes": the parent (or adult learner) has to agree first.');
    }

    if (firstName && lastName && dob) {
      const key = `${firstName.toLowerCase()}|${lastName.toLowerCase()}|${dob}`;
      const earlier = seen.get(key);
      if (earlier !== undefined) errors.push(`Same learner as line ${earlier}.`);
      else seen.set(key, line);
    }

    rows.push({
      line,
      name: `${firstName} ${lastName}`.trim() || `Line ${line}`,
      errors,
      clean:
        errors.length === 0 && dob && gradeCode && category && mode && language !== undefined
          ? {
              line,
              firstName,
              lastName,
              preferredName: preferred || null,
              dateOfBirth: dob,
              gradeCode,
              subjectCodes: codes,
              category,
              learningMode: mode,
              homeLanguage: language,
              guardian: hasGuardian
                ? {
                    firstName: gFirst || null,
                    lastName: gLast || null,
                    relationship: relationship ?? null,
                    email: gEmail || null,
                    phone: gPhone,
                  }
                : null,
            }
          : null,
    });
  });

  return {
    rows: rows.slice(0, MAX_IMPORT_ROWS),
    missingColumns: [],
    unknownColumns: unknown,
    tooMany: rows.length > MAX_IMPORT_ROWS,
  };
}

/** Split into request-sized batches. */
export function batches<T>(items: readonly T[], size = IMPORT_BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface ImportResult {
  line: number;
  status: "created" | "failed";
  learnerNumber: string | null;
  linkCode: string | null;
  error: string | null;
}

/** The downloadable report: every row of the file, imported or not. */
export function reportCsv(
  checked: readonly CheckedRow[],
  results: readonly ImportResult[],
): string {
  const byLine = new Map(results.map((r) => [r.line, r]));
  return toCsv([
    ["Line", "Learner", "Result", "Learner number", "Parent link code", "Problem"],
    ...checked.map((row) => {
      const r = byLine.get(row.line);
      if (row.errors.length > 0)
        return [row.line, row.name, "Not imported", "", "", row.errors.join(" ")];
      if (!r) return [row.line, row.name, "Not sent", "", "", ""];
      return [
        row.line,
        row.name,
        r.status === "created" ? "Imported" : "Not imported",
        r.learnerNumber ?? "",
        r.linkCode ?? "",
        r.error ?? "",
      ];
    }),
  ]);
}

const IMPORT_ERRORS: Record<string, string> = {
  LBR70: "A detail is invalid.",
  LBR71: "Already registered at your school",
  LBR72: "The grade isn't offered by your school.",
  LBR73: "Consent wasn't confirmed.",
  LBR74: "The parent record couldn't be used (archived, or details clash with another record).",
  LBR75: "A subject doesn't fit the grade.",
  LBR60: "The parent's details are invalid.",
  LBR61: "The parent's email is on another parent record with a different mobile.",
};

/** A database refusal for one row, in words. */
export function importErrorMessage(code: string | null, hint: string | null): string {
  if (!code) return "Not imported.";
  const base = IMPORT_ERRORS[code] ?? "Not imported.";
  if (code === "LBR71" && hint) return `${base} as ${hint}.`;
  if (code === "LBR71") return `${base}.`;
  return hint && code !== "LBR74" ? `${base} (${hint.replace(/_/g, " ")})` : base;
}
