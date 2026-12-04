/**
 * Learner registration: db/pending/P3-05-learners.sql (stage F2).
 *
 * Collections: learners/{id}, enrolments/{id},
 * learner_guardians/{learner_id_guardian_id}, learner_subjects/{learner_id_subject_code},
 * consents/{id}, counters/learner_number_seq (replaces the Postgres sequence).
 * subjects is fixed reference data, kept as a constant.
 *
 * Who can see a learner: platform admins, admins of a school where the
 * learner is (or was) enrolled, and parents whose claimed record is linked.
 * Teachers are added in P3-10 (classes.ts). No ID numbers are stored; the
 * audit log lists which fields changed, never names or dates of birth.
 */
import { FieldValue, type Transaction } from "firebase-admin/firestore";

import { emailsOf } from "./accounts.js";
import { requireUser } from "./auth.js";
import {
  blankNull,
  col,
  db,
  docId,
  getRow,
  isAccountActive,
  iso,
  isPlatformAdmin,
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
import {
  dateArg,
  gradeOrder,
  gradesOf,
  GRADE_LEVELS,
  requireSchoolAdmin,
  schoolToday,
} from "./school-settings.js";
import { isInstitutionMember, isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

export const SUBJECTS = [
  ["HL", "Home Language", ["foundation", "intermediate", "senior", "fet"], 1],
  ["FAL", "First Additional Language", ["foundation", "intermediate", "senior", "fet"], 2],
  ["SAL", "Second Additional Language", ["intermediate", "senior"], 3],
  ["MATH", "Mathematics", ["foundation", "intermediate", "senior", "fet"], 4],
  ["MLIT", "Mathematical Literacy", ["fet"], 5],
  ["TMATH", "Technical Mathematics", ["fet"], 6],
  ["LSK", "Life Skills", ["foundation", "intermediate"], 7],
  ["NST", "Natural Sciences and Technology", ["intermediate"], 8],
  ["SS", "Social Sciences", ["intermediate", "senior"], 9],
  ["NS", "Natural Sciences", ["senior"], 10],
  ["TECH", "Technology", ["senior"], 11],
  ["EMS", "Economic and Management Sciences", ["senior"], 12],
  ["CA", "Creative Arts", ["senior"], 13],
  ["LO", "Life Orientation", ["senior", "fet"], 14],
  ["PHSC", "Physical Sciences", ["fet"], 15],
  ["LFSC", "Life Sciences", ["fet"], 16],
  ["GEOG", "Geography", ["fet"], 17],
  ["HIST", "History", ["fet"], 18],
  ["ACC", "Accounting", ["fet"], 19],
  ["BSTD", "Business Studies", ["fet"], 20],
  ["ECON", "Economics", ["fet"], 21],
  ["CAT", "Computer Applications Technology", ["fet"], 22],
  ["IT", "Information Technology", ["fet"], 23],
  ["EGD", "Engineering Graphics and Design", ["fet"], 24],
  ["AGRS", "Agricultural Sciences", ["fet"], 25],
  ["TOUR", "Tourism", ["fet"], 26],
  ["CSTD", "Consumer Studies", ["fet"], 27],
  ["VA", "Visual Arts", ["fet"], 28],
  ["DRAM", "Dramatic Arts", ["fet"], 29],
].map(([code, name, phases, sort_order]) => ({
  code: code as string,
  name: name as string,
  phases: phases as string[],
  sort_order: sort_order as number,
}));
export const subjectOrder = (code: string) =>
  SUBJECTS.find((s) => s.code === code)?.sort_order ?? 99;

/** subject_fits_grade() for CAPS subjects: adult grades count as FET. */
export function subjectFitsGrade(subject: string, grade: string): boolean {
  const s = SUBJECTS.find((x) => x.code === subject);
  const g = GRADE_LEVELS.find((x) => x.code === grade);
  if (!s || !g) return false;
  return s.phases.includes(g.phase === "adult" ? "fet" : g.phase);
}

/** A CAPS subject, or a school's own (P3-09, stored in the subjects collection). */
export async function subjectRow(
  code: string,
  tx?: Transaction,
): Promise<{
  code: string;
  name: string;
  phases: string[];
  sort_order: number;
  institution_id: string | null;
} | null> {
  const caps = SUBJECTS.find((s) => s.code === code);
  if (caps) return { ...caps, institution_id: null };
  const own = await getRow("subjects", code, tx);
  return own
    ? {
        code,
        name: String(own["name"]),
        phases: (own["phases"] as string[] | undefined) ?? [],
        sort_order: Number(own["sort_order"] ?? 100),
        institution_id: (own["institution_id"] as string | undefined) ?? null,
      }
    : null;
}

/**
 * subject_offered() (P3-09): once a school sets its offering, only that
 * counts; before then, CAPS fit by grade.
 */
export async function subjectOffered(
  institutionId: string,
  subject: string,
  grade: string,
  tx?: Transaction,
): Promise<boolean> {
  const offering = await rows(
    col("institution_subjects").where("institution_id", "==", institutionId),
    tx,
  );
  if (offering.length > 0) {
    return offering.some((o) => o["subject_code"] === subject && o["grade_code"] === grade);
  }
  return subjectFitsGrade(subject, grade);
}

// --- Learner numbers: LByy-nnnnnn-c (Luhn check digit), as src/domain/learner-number.ts -------

export function luhnCheckDigit(digits: string): number {
  let sum = 0;
  let double = true;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return (10 - (sum % 10)) % 10;
}

/** next_learner_number(): increments counters/learner_number_seq inside the transaction. */
export async function nextLearnerNumber(tx: Transaction): Promise<string> {
  const counter = ref("counters", "learner_number_seq");
  const snap = await tx.get(counter);
  const next = Number(snap.get("value") ?? 0) + 1;
  tx.set(counter, { value: next });
  const digits = schoolToday().slice(2, 4) + String(next).padStart(6, "0");
  return `LB${digits.slice(0, 2)}-${digits.slice(2)}-${luhnCheckDigit(digits)}`;
}

// --- Access ------------------------------------------------------------------------------

export const learnerRow = (id: string, tx?: Transaction) => getRow("learners", id, tx);

/** is_linked_parent(): the caller's active claimed guardian record (active school) is linked. */
export async function isLinkedGuardian(
  ctx: RpcContext,
  learnerId: string,
  tx?: Transaction,
): Promise<boolean> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid, tx))) return false;
  const links = await rows(col("learner_guardians").where("learner_id", "==", learnerId), tx);
  for (const link of links) {
    const g = await getRow("guardians", String(link["guardian_id"]), tx);
    if (!g || g["user_id"] !== ctx.uid || g["status"] !== "active") continue;
    const inst = await getRow("institutions", String(g["institution_id"]), tx);
    if (inst?.["status"] === "active") return true;
  }
  return false;
}
export const isLinkedParent = isLinkedGuardian;

export async function enrolmentsOf(learnerId: string, tx?: Transaction): Promise<Row[]> {
  return rows(col("enrolments").where("learner_id", "==", learnerId), tx);
}

export async function activeEnrolment(
  learnerId: string,
  institutionId: string,
  tx?: Transaction,
): Promise<Row | null> {
  const list = await rows(
    col("enrolments")
      .where("learner_id", "==", learnerId)
      .where("institution_id", "==", institutionId)
      .where("status", "==", "active")
      .limit(1),
    tx,
  );
  return list[0] ?? null;
}

/**
 * Current class memberships (P3-08), each with its class, optionally at one
 * school. Used for the old enrolment / grade-change triggers.
 */
export async function currentClassMemberships(
  learnerId: string,
  institutionId: string | null,
  tx?: Transaction,
): Promise<(Row & { cls: Row | null })[]> {
  let q = col("class_memberships")
    .where("learner_id", "==", learnerId)
    .where("ended_on", "==", null);
  if (institutionId) q = q.where("institution_id", "==", institutionId);
  const list = await rows(q, tx);
  const out: (Row & { cls: Row | null })[] = [];
  for (const m of list) out.push({ ...m, cls: await getRow("classes", String(m["class_id"]), tx) });
  return out;
}

/** Ends memberships (writes only): ended_on is never before started_on. */
export function endClassMemberships(
  tx: Transaction,
  list: Row[],
  reason: string,
  on = schoolToday(),
) {
  for (const m of list) {
    const start = String(m["started_on"]);
    tx.update(ref("class_memberships", String(m.id)), {
      ended_on: start > on ? start : on,
      ended_reason: reason,
    });
  }
}

/** can_view_learner() as of P3-05 (classes.ts adds teachers of the learner's classes). */
export async function canViewLearnerBase(ctx: RpcContext, learnerId: string): Promise<boolean> {
  if (await isPlatformAdmin(ctx)) return true;
  for (const e of await enrolmentsOf(learnerId)) {
    if (await isSchoolAdmin(ctx, String(e["institution_id"]))) return true;
  }
  return isLinkedGuardian(ctx, learnerId);
}

// --- Validation ----------------------------------------------------------------------------

const LANGUAGES = ["en", "af", "zu", "xh", "st", "tn", "nso", "ts", "ss", "ve", "nr"];
const CATEGORIES = [
  "school_learner",
  "matric_rewrite",
  "matric_upgrade",
  "exam_prep",
  "independent",
];
const MODES = ["in_person", "online", "hybrid"];

const yearsAgo = (n: number) => {
  const d = new Date(`${schoolToday()}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return d.toISOString().slice(0, 10);
};
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

interface LearnerInput {
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  date_of_birth: string;
  grade_code: string;
  category: string | null;
  learning_mode: string | null;
  home_language: string | null;
  guardianIds: string[];
  primary: string | null;
  subjects: string[];
}

function learnerInput(a: Record<string, unknown>): LearnerInput {
  const category = str(a["p_category"]);
  const mode = str(a["p_learning_mode"]);
  if (category && !CATEGORIES.includes(category)) fail("22P02", "Unknown category");
  if (mode && !MODES.includes(mode)) fail("22P02", "Unknown learning mode");
  return {
    first_name: trimmed(a["p_first_name"]),
    last_name: trimmed(a["p_last_name"]),
    preferred_name: blankNull(a["p_preferred_name"]),
    date_of_birth: dateArg(a["p_date_of_birth"]) ?? "",
    grade_code: str(a["p_grade_code"]) ?? "",
    category,
    learning_mode: mode,
    home_language: blankNull(a["p_home_language"]),
    guardianIds: arr(a["p_guardian_ids"]),
    primary: str(a["p_primary_guardian"]),
    subjects: arr(a["p_subject_codes"]),
  };
}

/** check_learner_details(). */
export async function checkLearnerDetails(
  institutionId: string,
  d: LearnerInput,
  tx?: Transaction,
) {
  if (d.first_name.length < 1 || d.first_name.length > 80) {
    fail("LBR70", "Invalid first name", "first_name");
  }
  if (d.last_name.length < 1 || d.last_name.length > 80)
    fail("LBR70", "Invalid surname", "last_name");
  if (d.preferred_name && d.preferred_name.length > 80) {
    fail("LBR70", "Invalid preferred name", "preferred_name");
  }
  if (!d.date_of_birth || d.date_of_birth < "1940-01-01" || d.date_of_birth > yearsAgo(3)) {
    fail("LBR70", "Invalid date of birth", "date_of_birth");
  }
  if (d.home_language && !LANGUAGES.includes(d.home_language)) {
    fail("LBR70", "Invalid language", "home_language");
  }
  if (!(await gradesOf(institutionId)).includes(d.grade_code)) {
    fail("LBR72", "Grade not offered", "grade");
  }
  if (d.guardianIds.length === 0 && d.date_of_birth > yearsAgo(18)) {
    fail("LBR74", "A parent or guardian is needed", "guardians");
  }
  for (const gid of d.guardianIds) {
    const g = await getRow("guardians", gid, tx);
    if (!g || g["institution_id"] !== institutionId || g["status"] !== "active") {
      fail("LBR74", "Guardian not at this school", "guardians");
    }
  }
  if (d.primary && !d.guardianIds.includes(d.primary)) {
    fail("LBR74", "Primary contact must be linked", "guardians");
  }
  for (const code of d.subjects) {
    if (!(await subjectOffered(institutionId, code, d.grade_code, tx))) {
      fail("LBR75", `Subject ${code} is not offered for the grade`, "subjects");
    }
  }
}

async function currentYearId(institutionId: string, tx: Transaction): Promise<string | null> {
  const list = await rows(
    col("academic_years")
      .where("institution_id", "==", institutionId)
      .where("is_current", "==", true),
    tx,
  );
  return (list[0]?.id as string | undefined) ?? null;
}

function newEnrolment(
  id: string,
  learnerId: string,
  institutionId: string,
  yearId: string | null,
  by: string | null,
) {
  return {
    id,
    learner_id: learnerId,
    institution_id: institutionId,
    academic_year_id: yearId,
    status: "active",
    enrolled_on: schoolToday(),
    ended_on: null,
    ended_reason: null,
    created_by: by,
    created_at: now(),
  };
}

/** Each guardian's school, read BEFORE any write (Firestore transactions read first). */
async function guardianSchools(
  tx: Transaction,
  ids: string[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (const gid of new Set(ids)) {
    const g = await getRow("guardians", gid, tx);
    out.set(gid, (g?.["institution_id"] as string | undefined) ?? null);
  }
  return out;
}

/**
 * Sets the learner's guardian links (only those at `institutionId` when given,
 * as update_learner does) and subjects. Writes only: pass guardian schools
 * from guardianSchools().
 */
function replaceLinks(
  tx: Transaction,
  learnerId: string,
  guardianIds: string[],
  primary: string | null,
  subjects: string[],
  by: string | null,
  existing: { links: Row[]; subjects: Row[] },
  onlyInstitution: string | null,
  schools: Map<string, string | null>,
  setGuardians = true,
  setSubjects = true,
): void {
  const ids = [...new Set(guardianIds)].sort();
  const chosenPrimary = primary ?? ids[0] ?? null;
  if (setGuardians) {
    for (const link of existing.links) {
      const gid = String(link["guardian_id"]);
      if (onlyInstitution && link["institution_id"] !== onlyInstitution) {
        // Links to other schools' records keep their row but lose primary.
        if (link["is_primary"])
          tx.update(ref("learner_guardians", String(link.id)), { is_primary: false });
        continue;
      }
      if (!ids.includes(gid)) tx.delete(ref("learner_guardians", String(link.id)));
    }
    for (const gid of ids) {
      const doc = ref("learner_guardians", docId(learnerId, gid));
      const had = existing.links.find((l) => l["guardian_id"] === gid);
      if (had) tx.update(doc, { is_primary: gid === chosenPrimary });
      else {
        tx.create(doc, {
          learner_id: learnerId,
          guardian_id: gid,
          institution_id: schools.get(gid) ?? null,
          is_primary: gid === chosenPrimary,
          relationship: null,
          linked_via: "school",
          created_by: by,
          created_at: now(),
        });
      }
    }
  }
  if (setSubjects) {
    const want = new Set(subjects);
    for (const s of existing.subjects) {
      if (!want.has(String(s["subject_code"]))) tx.delete(ref("learner_subjects", String(s.id)));
    }
    for (const code of want) {
      if (!existing.subjects.some((s) => s["subject_code"] === code)) {
        tx.create(ref("learner_subjects", docId(learnerId, code)), {
          learner_id: learnerId,
          subject_code: code,
          added_at: now(),
        });
      }
    }
  }
}

// --- Handlers --------------------------------------------------------------------------------

const registerLearner: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const d = learnerInput(ctx.args);
  await checkLearnerDetails(institutionId, d);
  if (ctx.args["p_consent_confirmed"] !== true) fail("LBR73", "Consent not confirmed", "consent");

  return db().runTransaction(async (tx) => {
    // Same name and date of birth already actively enrolled here?
    const active = await rows(
      col("enrolments")
        .where("institution_id", "==", institutionId)
        .where("status", "==", "active"),
      tx,
    );
    for (const e of active) {
      const l = await learnerRow(String(e["learner_id"]), tx);
      if (
        l &&
        l["date_of_birth"] === d.date_of_birth &&
        String(l["first_name"]).toLowerCase() === d.first_name.toLowerCase() &&
        String(l["last_name"]).toLowerCase() === d.last_name.toLowerCase()
      ) {
        fail("LBR71", `Already registered as ${l["learner_number"]}`, String(l["learner_number"]));
      }
    }
    const yearId = await currentYearId(institutionId, tx);
    const schools = await guardianSchools(tx, d.guardianIds);
    const number = await nextLearnerNumber(tx); // last read: writes follow
    const id = newId();
    tx.create(ref("learners", id), {
      id,
      learner_number: number,
      first_name: d.first_name,
      last_name: d.last_name,
      preferred_name: d.preferred_name,
      date_of_birth: d.date_of_birth,
      grade_code: d.grade_code,
      category: d.category ?? "school_learner",
      learning_mode: d.learning_mode ?? "in_person",
      home_language: d.home_language,
      user_id: null,
      created_by: ctx.uid,
      created_at: now(),
      updated_at: now(),
    });
    const enrolmentId = newId();
    tx.create(
      ref("enrolments", enrolmentId),
      newEnrolment(enrolmentId, id, institutionId, yearId, ctx.uid),
    );
    replaceLinks(
      tx,
      id,
      d.guardianIds,
      d.primary,
      d.subjects,
      ctx.uid,
      { links: [], subjects: [] },
      null,
      schools,
    );
    const consentId = newId();
    tx.create(ref("consents", consentId), {
      id: consentId,
      learner_id: id,
      type: "data_processing",
      granted: true,
      recorded_by: ctx.uid,
      institution_id: institutionId,
      source: "school",
      recorded_at: now(),
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "learner.register",
        entity_type: "learner",
        entity_id: id,
        after: {
          learner_number: number,
          grade: d.grade_code,
          guardians: d.guardianIds.length,
          subjects: d.subjects.length,
        },
      },
      tx,
    );
    return [{ id, learner_number: number }];
  });
};

/** managed_learner(): enrolled (ever) at a school the caller manages, else LBR03. */
export async function managedLearner(
  ctx: RpcContext,
  learnerId: string,
  institutionId: string,
  tx?: Transaction,
): Promise<Row> {
  const l = await learnerRow(learnerId, tx);
  const ok =
    l &&
    ((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, institutionId, tx))) &&
    (
      await rows(
        col("enrolments")
          .where("learner_id", "==", learnerId)
          .where("institution_id", "==", institutionId)
          .limit(1),
        tx,
      )
    ).length > 0;
  if (!ok || !l) fail("LBR03", "Learner not found");
  return l;
}

const actorRoleFor = async (ctx: RpcContext) =>
  (await isPlatformAdmin(ctx)) ? "platform_admin" : "school_admin";

const updateLearner: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const d = learnerInput(ctx.args);
  await checkLearnerDetails(institutionId, d);
  const actor = await actorRoleFor(ctx);

  return db().runTransaction(async (tx) => {
    const l = await managedLearner(ctx, learnerId, institutionId, tx);
    const links = await rows(col("learner_guardians").where("learner_id", "==", learnerId), tx);
    const subjects = await rows(col("learner_subjects").where("learner_id", "==", learnerId), tx);
    const here = links.filter((x) => x["institution_id"] === institutionId);
    const oldGuardians = here.map((x) => String(x["guardian_id"])).sort();
    const oldPrimary = here.find((x) => x["is_primary"])?.["guardian_id"] ?? null;
    const newGuardians = [...new Set(d.guardianIds)].sort();
    const oldSubjects = subjects.map((x) => String(x["subject_code"])).sort();
    const newSubjects = [...new Set(d.subjects)].sort();

    const changed: string[] = [];
    const cmp: [string, unknown, unknown][] = [
      ["first_name", l["first_name"], d.first_name],
      ["last_name", l["last_name"], d.last_name],
      ["preferred_name", l["preferred_name"] ?? null, d.preferred_name],
      ["date_of_birth", l["date_of_birth"], d.date_of_birth],
      ["grade", l["grade_code"], d.grade_code],
      ["category", l["category"], d.category ?? l["category"]],
      ["learning_mode", l["learning_mode"], d.learning_mode ?? l["learning_mode"]],
      ["home_language", l["home_language"] ?? null, d.home_language],
    ];
    for (const [k, a, b] of cmp) if (a !== b) changed.push(k);
    if (
      oldGuardians.join() !== newGuardians.join() ||
      (d.primary !== null && oldPrimary !== d.primary)
    ) {
      changed.push("guardians");
    }
    if (oldSubjects.join() !== newSubjects.join()) changed.push("subjects");
    if (changed.length === 0) return false;
    const schools = await guardianSchools(tx, newGuardians);
    // Was the end_class_on_grade_change trigger (P3-08).
    const wrongGrade = changed.includes("grade")
      ? (await currentClassMemberships(learnerId, null, tx)).filter(
          (m) => m.cls && m.cls["grade_code"] !== d.grade_code,
        )
      : [];

    tx.update(ref("learners", learnerId), {
      first_name: d.first_name,
      last_name: d.last_name,
      preferred_name: d.preferred_name,
      date_of_birth: d.date_of_birth,
      grade_code: d.grade_code,
      category: d.category ?? l["category"],
      learning_mode: d.learning_mode ?? l["learning_mode"],
      home_language: d.home_language,
      updated_at: now(),
    });
    replaceLinks(
      tx,
      learnerId,
      newGuardians,
      d.primary ?? newGuardians[0] ?? null,
      newSubjects,
      ctx.uid,
      { links, subjects },
      institutionId,
      schools,
      changed.includes("guardians"),
      changed.includes("subjects"),
    );
    endClassMemberships(tx, wrongGrade, "Grade changed");
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "learner.update",
        entity_type: "learner",
        entity_id: learnerId,
        after: { fields: changed },
      },
      tx,
    );
    return true;
  });
};

const setLearnerEnrolment: RpcHandler = async (ctx) => {
  const learnerId = trimmed(ctx.args["p_learner_id"]);
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const activate = ctx.args["p_active"] === true;
  const reason = requireReason(ctx.args["p_reason"]);
  const actor = await actorRoleFor(ctx);
  return db().runTransaction(async (tx) => {
    await managedLearner(ctx, learnerId, institutionId, tx);
    const current = await activeEnrolment(learnerId, institutionId, tx);
    if (activate === (current !== null)) return false;
    const yearId = activate ? await currentYearId(institutionId, tx) : null;
    // Was the end_class_on_withdraw trigger (P3-08).
    const inClass = activate ? [] : await currentClassMemberships(learnerId, institutionId, tx);
    if (activate) {
      const id = newId();
      tx.create(ref("enrolments", id), newEnrolment(id, learnerId, institutionId, yearId, ctx.uid));
    } else {
      endClassMemberships(tx, inClass, reason);
      tx.update(ref("enrolments", String(current!.id)), {
        status: "withdrawn",
        ended_on: schoolToday(),
        ended_reason: reason,
      });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: activate ? "learner.reinstate" : "learner.withdraw",
        entity_type: "learner",
        entity_id: learnerId,
        before: { enrolled: !activate },
        after: { enrolled: activate },
        reason,
      },
      tx,
    );
    return true;
  });
};

/** Learners ever enrolled at the school, with counts. */
export async function schoolLearnerRows(institutionId: string) {
  const enrolments = await rows(col("enrolments").where("institution_id", "==", institutionId));
  const ids = [...new Set(enrolments.map((e) => String(e["learner_id"])))];
  const out = [];
  for (const id of ids) {
    const l = await learnerRow(id);
    if (!l) continue;
    const [links, subjects, inClass] = await Promise.all([
      rows(col("learner_guardians").where("learner_id", "==", id)),
      rows(col("learner_subjects").where("learner_id", "==", id)),
      currentClassMemberships(id, institutionId),
    ]);
    out.push({
      id,
      learner_number: l["learner_number"],
      first_name: l["first_name"],
      last_name: l["last_name"],
      preferred_name: l["preferred_name"] ?? null,
      date_of_birth: l["date_of_birth"],
      grade_code: l["grade_code"],
      category: l["category"],
      learning_mode: l["learning_mode"],
      enrolled: enrolments.some((e) => e["learner_id"] === id && e["status"] === "active"),
      guardian_count: links.filter((x) => x["institution_id"] === institutionId).length,
      subject_count: subjects.length,
      has_login: Boolean(l["user_id"]),
      // P3-08: the learner's current class here.
      class_id: (inClass[0]?.["class_id"] as string | undefined) ?? null,
      class_name: (inClass[0]?.cls?.["name"] as string | undefined) ?? null,
    });
  }
  return out.sort(
    (a, b) =>
      Number(b.enrolled) - Number(a.enrolled) ||
      gradeOrder(String(a.grade_code)) - gradeOrder(String(b.grade_code)) ||
      String(a.last_name).localeCompare(String(b.last_name)) ||
      String(a.first_name).localeCompare(String(b.first_name)),
  );
}

const schoolLearners: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  return schoolLearnerRows(institutionId);
};

/** learner_detail() as of P3-05; P3-06/P3-11 may extend the object. */
export async function learnerDetailObject(learnerId: string, institutionId: string) {
  const l = await learnerRow(learnerId);
  const enrolments = l
    ? (await enrolmentsOf(learnerId)).filter((e) => e["institution_id"] === institutionId)
    : [];
  if (!l || enrolments.length === 0) fail("LBR03", "Learner not found");
  const links = (await rows(col("learner_guardians").where("learner_id", "==", learnerId))).filter(
    (x) => x["institution_id"] === institutionId,
  );
  const guardians = [];
  for (const link of links) {
    const g = await getRow("guardians", String(link["guardian_id"]));
    if (!g) continue;
    guardians.push({
      id: g.id,
      first_name: g["first_name"],
      last_name: g["last_name"],
      relationship: link["relationship"] ?? g["relationship"],
      is_primary: Boolean(link["is_primary"]),
      has_account: Boolean(g["user_id"]),
      linked_via: link["linked_via"] ?? "school",
    });
  }
  guardians.sort(
    (a, b) =>
      Number(b.is_primary) - Number(a.is_primary) ||
      String(a.last_name).localeCompare(String(b.last_name)) ||
      String(a.first_name).localeCompare(String(b.first_name)),
  );
  const subjects = (await rows(col("learner_subjects").where("learner_id", "==", learnerId)))
    .map((s) => String(s["subject_code"]))
    .sort((a, b) => subjectOrder(a) - subjectOrder(b));
  const years = new Map<string, string>();
  for (const e of enrolments) {
    const y = e["academic_year_id"]
      ? await getRow("academic_years", String(e["academic_year_id"]))
      : null;
    if (y) years.set(String(y.id), String(y["label"]));
  }
  const consents = (
    await rows(
      col("consents").where("learner_id", "==", learnerId).where("type", "==", "data_processing"),
    )
  ).sort((a, b) => String(iso(b["recorded_at"])).localeCompare(String(iso(a["recorded_at"]))));
  const history = (
    await rows(
      col("audit_log")
        .where("entity_type", "==", "learner")
        .where("entity_id", "==", learnerId)
        .where("institution_id", "==", institutionId),
    )
  ).sort((a, b) => Number(b["id"]) - Number(a["id"]));
  const emails = await emailsOf(history.map((h) => String(h["actor_user_id"] ?? "")));
  return {
    id: l.id,
    learner_number: l["learner_number"],
    first_name: l["first_name"],
    last_name: l["last_name"],
    preferred_name: l["preferred_name"] ?? null,
    date_of_birth: l["date_of_birth"],
    grade_code: l["grade_code"],
    category: l["category"],
    learning_mode: l["learning_mode"],
    home_language: l["home_language"] ?? null,
    has_login: Boolean(l["user_id"]),
    created_at: iso(l["created_at"]),
    guardians,
    subjects,
    enrolments: enrolments
      .sort(
        (a, b) =>
          String(b["enrolled_on"]).localeCompare(String(a["enrolled_on"])) ||
          String(iso(b["created_at"])).localeCompare(String(iso(a["created_at"]))),
      )
      .map((e) => ({
        status: e["status"],
        enrolled_on: e["enrolled_on"],
        ended_on: e["ended_on"] ?? null,
        ended_reason: e["ended_reason"] ?? null,
        academic_year: e["academic_year_id"]
          ? (years.get(String(e["academic_year_id"])) ?? null)
          : null,
      })),
    consent: consents[0]
      ? {
          granted: consents[0]["granted"],
          recorded_at: iso(consents[0]["recorded_at"]),
          source: consents[0]["source"],
        }
      : null,
    history: history.map((h) => ({
      action: h["action"],
      occurred_at: iso(h["occurred_at"]),
      actor_email: emails.get(String(h["actor_user_id"] ?? "")) ?? null,
      reason: h["reason"] ?? null,
      after: h["after"] ?? null,
    })),
  };
}

const learnerDetail: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  return learnerDetailObject(trimmed(ctx.args["p_learner_id"]), institutionId);
};

/** Learners linked to the caller's active claimed guardian records. */
export async function myChildRows(ctx: RpcContext) {
  const uid = requireUser(ctx);
  if (!(await isAccountActive(uid))) return [];
  const guardians = await rows(
    col("guardians").where("user_id", "==", uid).where("status", "==", "active"),
  );
  const best = new Map<string, Row>();
  for (const g of guardians) {
    const inst = await getRow("institutions", String(g["institution_id"]));
    if (inst?.["status"] !== "active") continue;
    const links = await rows(col("learner_guardians").where("guardian_id", "==", g.id));
    for (const link of links) {
      const learnerId = String(link["learner_id"]);
      const l = await learnerRow(learnerId);
      if (!l) continue;
      const enrolled = (await activeEnrolment(learnerId, String(inst.id))) !== null;
      const row = {
        id: learnerId,
        learner_number: l["learner_number"],
        first_name: l["first_name"],
        last_name: l["last_name"],
        preferred_name: l["preferred_name"] ?? null,
        grade_code: l["grade_code"],
        institution_name: inst["name"],
        enrolled,
        // P3-06: how this parent is related (the link's own value, else the record's).
        relationship: link["relationship"] ?? g["relationship"] ?? null,
        institution_id: inst.id,
      };
      const prev = best.get(learnerId);
      if (!prev || (enrolled && !prev["enrolled"])) best.set(learnerId, row);
    }
  }
  return [...best.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

const myChildren: RpcHandler = async (ctx) =>
  (await myChildRows(ctx)).map(({ institution_id: _i, ...rest }) => rest);

/**
 * Replaces the app's direct read of subjects: CAPS subjects for everyone,
 * plus schools' own subjects for their members (or every school for platform admins).
 */
const subjectsHandler: RpcHandler = async (ctx) => {
  const caps = SUBJECTS.map((s) => ({ ...s, institution_id: null as string | null }));
  if (!ctx.uid) return caps;
  const own = await rows(col("subjects"));
  const visible = [];
  for (const s of own) {
    const school = String(s["institution_id"] ?? "");
    if ((await isPlatformAdmin(ctx)) || (school && (await isInstitutionMember(ctx, school)))) {
      visible.push({
        code: String(s.id),
        name: String(s["name"]),
        phases: (s["phases"] as string[] | undefined) ?? [],
        sort_order: Number(s["sort_order"] ?? 100),
        institution_id: school,
      });
    }
  }
  return [...caps, ...visible].sort(
    (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
  );
};

/** Keeps FieldValue imported for increments used by later stages. */
export const increment = (n: number) => FieldValue.increment(n);

export const LEARNER_HANDLERS: Record<string, RpcHandler> = {
  register_learner: registerLearner,
  update_learner: updateLearner,
  set_learner_enrolment: setLearnerEnrolment,
  school_learners: schoolLearners,
  learner_detail: learnerDetail,
  my_children: myChildren,
  subjects: subjectsHandler,
};
