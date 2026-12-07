/**
 * School settings, grades, academic years and terms:
 * db/pending/P3-02-school-settings.sql (stage F2).
 *
 * Collections: institution_grades/{institution_id_grade_code},
 * academic_years/{id}, terms/{academic_year_id_number}. Dates are
 * "YYYY-MM-DD" text, as Postgres `date` returned them, so they compare as text.
 * grade_levels is fixed reference data, kept as a constant.
 */
import {
  blankNull,
  bool,
  col,
  db,
  docId,
  getRow,
  isPlatformAdmin,
  newId,
  now,
  ref,
  rows,
  str,
  trimmed,
  writeAudit,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { adminActorRole, isInstitutionMember, PROVINCES } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

export const GRADE_LEVELS = [
  { code: "G00", label: "Grade R", phase: "foundation", sort_order: 0 },
  { code: "G01", label: "Grade 1", phase: "foundation", sort_order: 1 },
  { code: "G02", label: "Grade 2", phase: "foundation", sort_order: 2 },
  { code: "G03", label: "Grade 3", phase: "foundation", sort_order: 3 },
  { code: "G04", label: "Grade 4", phase: "intermediate", sort_order: 4 },
  { code: "G05", label: "Grade 5", phase: "intermediate", sort_order: 5 },
  { code: "G06", label: "Grade 6", phase: "intermediate", sort_order: 6 },
  { code: "G07", label: "Grade 7", phase: "senior", sort_order: 7 },
  { code: "G08", label: "Grade 8", phase: "senior", sort_order: 8 },
  { code: "G09", label: "Grade 9", phase: "senior", sort_order: 9 },
  { code: "G10", label: "Grade 10", phase: "fet", sort_order: 10 },
  { code: "G11", label: "Grade 11", phase: "fet", sort_order: 11 },
  { code: "G12", label: "Grade 12", phase: "fet", sort_order: 12 },
  { code: "MATRIC_REWRITE", label: "Matric rewrite", phase: "adult", sort_order: 13 },
  { code: "MATRIC_UPGRADE", label: "Matric upgrade", phase: "adult", sort_order: 14 },
  { code: "EXAM_PREP", label: "Exam preparation", phase: "adult", sort_order: 15 },
] as const;
export const gradeOrder = (code: string) =>
  GRADE_LEVELS.find((g) => g.code === code)?.sort_order ?? 99;
export const isGradeCode = (code: unknown): code is string =>
  typeof code === "string" && GRADE_LEVELS.some((g) => g.code === code);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const dateArg = (v: unknown): string | null =>
  typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
export const addMonths = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
/** Inclusive date ranges overlap (Postgres daterange '[]' &&). */
const overlaps = (a1: string, a2: string, b1: string, b2: string) => a1 <= b2 && b1 <= a2;
export const schoolToday = () => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);

/** require_school_admin(): the actor role for the audit log, or 42501. */
export const requireSchoolAdmin = (ctx: RpcContext, institutionId: string) =>
  adminActorRole(ctx, institutionId);

export async function requireMemberOrPlatformAdmin(ctx: RpcContext, institutionId: string) {
  if (!(await isPlatformAdmin(ctx)) && !(await isInstitutionMember(ctx, institutionId))) {
    fail("42501", "Not a member of this school");
  }
}

const updateInstitutionProfile: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, id);
  const a = ctx.args;
  const next = {
    name: trimmed(a["p_name"]),
    emis_number: blankNull(a["p_emis_number"]),
    province: str(a["p_province"]),
    district: blankNull(a["p_district"]),
    address: blankNull(a["p_address"]),
    contact_email: blankNull(a["p_contact_email"])?.toLowerCase() ?? null,
    contact_phone: blankNull(a["p_contact_phone"]),
  };
  if (next.name.length < 2 || next.name.length > 150) fail("LBR40", "Invalid name", "name");
  if (next.emis_number && !/^[0-9]{6,12}$/.test(next.emis_number)) {
    fail("LBR40", "Invalid EMIS number", "emis_number");
  }
  if (!next.province || !PROVINCES.includes(next.province)) {
    fail("LBR40", "Invalid province", "province");
  }
  if (next.contact_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(next.contact_email)) {
    fail("LBR40", "Invalid email", "contact_email");
  }
  if (next.contact_phone && !/^\+27[0-9]{9}$/.test(next.contact_phone)) {
    fail("LBR40", "Invalid phone", "contact_phone");
  }
  if ((str(a["p_district"]) ?? "").length > 100 || (str(a["p_address"]) ?? "").length > 300) {
    fail("LBR40", "Too long", "address");
  }
  return db().runTransaction(async (tx) => {
    const old = await getRow("institutions", id, tx);
    if (!old) fail("42501", "Only this school's administrators can do this");
    if (next.emis_number && next.emis_number !== old["emis_number"]) {
      const taken = await rows(
        col("institutions").where("emis_number", "==", next.emis_number).limit(1),
        tx,
      );
      if (taken.length) fail("23505", "EMIS number already registered", "emis_number");
    }
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
      (k) => (old[k] ?? null) !== next[k],
    );
    if (changed.length === 0) return false;
    tx.update(ref("institutions", id), { ...next, updated_at: now() });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: id,
        action: "school.profile_update",
        entity_type: "institution",
        entity_id: id,
        after: { fields: changed },
      },
      tx,
    );
    return true;
  });
};

const POLICIES = ["lesson_recording", "ai_assistance", "parent_messaging", "learner_messaging"];

const updateInstitutionPolicies: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, id);
  const policies = ctx.args["p_policies"];
  if (!policies || typeof policies !== "object" || Array.isArray(policies)) {
    fail("LBR40", "Invalid policies", "policies");
  }
  for (const [k, v] of Object.entries(policies as Record<string, unknown>)) {
    if (!POLICIES.includes(k) || typeof v !== "boolean") {
      fail("LBR40", `Unknown policy ${k}`, "policies");
    }
  }
  await db().runTransaction(async (tx) => {
    const inst = await getRow("institutions", id, tx);
    if (!inst) return;
    const settings = (inst["settings"] as Record<string, unknown> | undefined) ?? {};
    const current = (settings["policies"] as Record<string, boolean> | undefined) ?? {};
    tx.update(ref("institutions", id), {
      settings: { ...settings, policies: { ...current, ...(policies as Record<string, boolean>) } },
      updated_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: id,
        action: "school.policies_update",
        entity_type: "institution",
        entity_id: id,
        after: policies as Record<string, unknown>,
      },
      tx,
    );
  });
  return null;
};

const setInstitutionGrades: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, id);
  const codes = Array.isArray(ctx.args["p_codes"]) ? (ctx.args["p_codes"] as unknown[]) : [];
  if (codes.some((c) => !isGradeCode(c))) fail("LBR40", "Unknown grade", "grades");
  const unique = [...new Set(codes as string[])];
  await db().runTransaction(async (tx) => {
    const old = await rows(col("institution_grades").where("institution_id", "==", id), tx);
    for (const g of old) tx.delete(ref("institution_grades", String(g.id)));
    for (const code of unique) {
      tx.set(ref("institution_grades", docId(id, code)), { institution_id: id, grade_code: code });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: id,
        action: "school.grades_update",
        entity_type: "institution",
        entity_id: id,
        after: { grades: codes },
      },
      tx,
    );
  });
  return null;
};

const saveAcademicYear: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const yearId = str(ctx.args["p_year_id"]);
  const label = trimmed(ctx.args["p_label"]);
  const starts = dateArg(ctx.args["p_starts_on"]);
  const ends = dateArg(ctx.args["p_ends_on"]);
  const makeCurrent = bool(ctx.args["p_make_current"], false);
  if (label.length < 2 || label.length > 20) fail("LBR40", "Invalid label", "label");
  if (!starts || !ends || ends <= starts) fail("LBR40", "End must be after start", "ends_on");
  if (ends > addMonths(starts, 18)) fail("LBR40", "A year can be at most 18 months", "ends_on");

  return db().runTransaction(async (tx) => {
    const years = await rows(
      col("academic_years").where("institution_id", "==", institutionId),
      tx,
    );
    if (
      years.some((y) => y.id !== yearId && overlaps(y["starts_on"], y["ends_on"], starts, ends))
    ) {
      fail("LBR41", "Overlaps another year", "starts_on");
    }
    if (years.some((y) => y.id !== yearId && y["label"] === label)) {
      fail("23505", "That label is already used", "label");
    }
    if (yearId) {
      const terms = await rows(col("terms").where("academic_year_id", "==", yearId), tx);
      if (terms.some((t) => t["starts_on"] < starts || t["ends_on"] > ends)) {
        fail("LBR42", "A term would fall outside the year", "starts_on");
      }
    }
    if (makeCurrent) {
      for (const y of years) {
        if (y["is_current"] && y.id !== yearId) {
          tx.update(ref("academic_years", String(y.id)), { is_current: false });
        }
      }
    }
    let id = yearId;
    if (!yearId) {
      id = newId();
      tx.create(ref("academic_years", id), {
        id,
        institution_id: institutionId,
        label,
        starts_on: starts,
        ends_on: ends,
        is_current: makeCurrent,
      });
    } else {
      const existing = years.find((y) => y.id === yearId);
      if (!existing) fail("LBR03", "Year not found");
      tx.update(ref("academic_years", yearId), {
        label,
        starts_on: starts,
        ends_on: ends,
        is_current: makeCurrent ? true : Boolean(existing["is_current"]),
      });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: yearId ? "school.year_update" : "school.year_create",
        entity_type: "academic_year",
        entity_id: id!,
        after: { label, starts_on: starts, ends_on: ends, current: makeCurrent },
      },
      tx,
    );
    return id;
  });
};

const saveTerm: RpcHandler = async (ctx) => {
  const yearId = trimmed(ctx.args["p_academic_year_id"]);
  const year = await getRow("academic_years", yearId);
  if (!year) fail("42501", "Only this school's administrators can do this");
  const institutionId = String(year["institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const number = ctx.args["p_number"];
  const starts = dateArg(ctx.args["p_starts_on"]);
  const ends = dateArg(ctx.args["p_ends_on"]);
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > 4) {
    fail("LBR40", "Term number must be 1 to 4", "number");
  }
  if (!starts || !ends || ends <= starts) fail("LBR40", "End must be after start", "ends_on");
  if (starts < year["starts_on"] || ends > year["ends_on"]) {
    fail("LBR42", "Term outside the year", "starts_on");
  }
  return db().runTransaction(async (tx) => {
    const terms = await rows(col("terms").where("academic_year_id", "==", yearId), tx);
    if (
      terms.some(
        (t) => t["number"] !== number && overlaps(t["starts_on"], t["ends_on"], starts, ends),
      )
    ) {
      fail("LBR41", "Overlaps another term", "starts_on");
    }
    const existing = terms.find((t) => t["number"] === number);
    const id = existing ? String(existing["id"]) : newId();
    // Keyed by uuid (other tables refer to term_id); one per (year, number) is enforced above.
    tx.set(ref("terms", id), {
      id,
      institution_id: institutionId,
      academic_year_id: yearId,
      number,
      starts_on: starts,
      ends_on: ends,
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "school.term_save",
        entity_type: "term",
        entity_id: id,
        after: { year: year["label"], number, starts_on: starts, ends_on: ends },
      },
      tx,
    );
    return id;
  });
};

/** The school's years and terms, newest first, marking the current term. */
export async function periodsOf(institutionId: string, today = schoolToday()) {
  const [years, terms] = await Promise.all([
    rows(col("academic_years").where("institution_id", "==", institutionId)),
    rows(col("terms").where("institution_id", "==", institutionId)),
  ]);
  const currentYear = years.find((y) => y["is_current"]);
  const candidates = terms
    .filter((t) => currentYear && t["academic_year_id"] === currentYear.id && t["ends_on"] >= today)
    .sort((a, b) => {
      const aNow = a["starts_on"] <= today ? 0 : 1;
      const bNow = b["starts_on"] <= today ? 0 : 1;
      return aNow - bNow || String(a["starts_on"]).localeCompare(String(b["starts_on"]));
    });
  const currentTerm = candidates[0]?.["id"] ?? null;
  const out: Row[] = [];
  for (const y of years.sort((a, b) =>
    String(b["starts_on"]).localeCompare(String(a["starts_on"])),
  )) {
    const yearTerms = terms
      .filter((t) => t["academic_year_id"] === y.id)
      .sort((a, b) => Number(a["number"]) - Number(b["number"]));
    const base = {
      year_id: y.id,
      year_label: y["label"],
      year_starts_on: y["starts_on"],
      year_ends_on: y["ends_on"],
      year_is_current: Boolean(y["is_current"]),
    };
    if (yearTerms.length === 0) {
      out.push({
        ...base,
        term_id: null,
        term_number: null,
        term_starts_on: null,
        term_ends_on: null,
        term_is_current: false,
      });
    }
    for (const t of yearTerms) {
      out.push({
        ...base,
        term_id: t["id"],
        term_number: t["number"],
        term_starts_on: t["starts_on"],
        term_ends_on: t["ends_on"],
        term_is_current: t["id"] === currentTerm,
      });
    }
  }
  return out;
}

const academicPeriods: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  await requireMemberOrPlatformAdmin(ctx, id);
  return periodsOf(id, dateArg(ctx.args["p_today"]) ?? schoolToday());
};

export async function gradesOf(institutionId: string): Promise<string[]> {
  const list = await rows(col("institution_grades").where("institution_id", "==", institutionId));
  return list.map((g) => String(g["grade_code"])).sort((a, b) => gradeOrder(a) - gradeOrder(b));
}

const institutionSettings: RpcHandler = async (ctx) => {
  const id = trimmed(ctx.args["p_institution_id"]);
  await requireMemberOrPlatformAdmin(ctx, id);
  const i = await getRow("institutions", id);
  if (!i) return [];
  const settings = (i["settings"] as Record<string, unknown> | undefined) ?? {};
  return [
    {
      id: i.id,
      name: i["name"],
      type: i["type"],
      emis_number: i["emis_number"] ?? null,
      province: i["province"] ?? null,
      district: i["district"] ?? null,
      address: i["address"] ?? null,
      contact_email: i["contact_email"] ?? null,
      contact_phone: i["contact_phone"] ?? null,
      policies: settings["policies"] ?? {},
      grades: await gradesOf(id),
    },
  ];
};

/** Replaces the app's direct read of grade_levels. */
const gradeLevels: RpcHandler = async () => GRADE_LEVELS.map((g) => ({ ...g }));

export const SCHOOL_SETTINGS_HANDLERS: Record<string, RpcHandler> = {
  update_institution_profile: updateInstitutionProfile,
  update_institution_policies: updateInstitutionPolicies,
  set_institution_grades: setInstitutionGrades,
  save_academic_year: saveAcademicYear,
  save_term: saveTerm,
  academic_periods: academicPeriods,
  institution_settings: institutionSettings,
  grade_levels: gradeLevels,
};
