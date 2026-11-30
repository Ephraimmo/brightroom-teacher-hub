// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

import { isValidLearnerNumber, luhnCheckDigit } from "@/domain/learner-number";

import {
  addUser,
  as,
  createTestDatabase,
  errorCode,
  pendingThrough,
  seedRole,
  type TestDb,
} from "./db/harness";
import { acceptInvitations, addMember, registerSchool } from "./db/schools";

/** Security tests for db/pending/P3-05-learners.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const TEACHER_A = "00000000-0000-4000-8000-0000000000a2";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const PARENT = "00000000-0000-4000-8000-0000000000d1";
const OTHER_PARENT = "00000000-0000-4000-8000-0000000000d2";

let db: TestDb;
let schoolA: string;
let schoolB: string;
let mother: string;
let otherGuardian: string;
let guardianAtB: string;

const addGuardian = async (admin: string, school: string, first: string, email: string) => {
  const { rows } = await as(db, admin, () =>
    db.query<{ id: string }>(
      `SELECT public.add_guardian($1, $2, 'Dlamini', 'mother', $3, NULL, 'en', true, false, false) AS id`,
      [school, first, email],
    ),
  );
  return rows[0]!.id;
};

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P3-05-learners.sql"));
  await addUser(db, PLATFORM, "platform@example.test");
  await addUser(db, ADMIN_A, "head@school-a.test");
  await addUser(db, TEACHER_A, "teacher@school-a.test");
  await addUser(db, ADMIN_B, "head@school-b.test");
  await addUser(db, PARENT, "mpho@example.test");
  await addUser(db, OTHER_PARENT, "sipho@example.test");
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Sunrise Primary", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside High", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await addMember(db, ADMIN_A, schoolA, "teacher@school-a.test", TEACHER_A);
  for (const [admin, school] of [
    [ADMIN_A, schoolA],
    [ADMIN_B, schoolB],
  ] as const) {
    await as(db, admin, () =>
      db.query(
        `SELECT public.set_institution_grades($1, ARRAY['G04','G05','G10','MATRIC_REWRITE'])`,
        [school],
      ),
    );
  }
  mother = await addGuardian(ADMIN_A, schoolA, "Mpho", "mpho@example.test");
  otherGuardian = await addGuardian(ADMIN_A, schoolA, "Sipho", "sipho@example.test");
  guardianAtB = await addGuardian(ADMIN_B, schoolB, "Mpho", "mpho@example.test");
}, 60_000);

interface Details {
  school?: string;
  first?: string;
  last?: string;
  dob?: string;
  grade?: string;
  guardians?: string[];
  primary?: string | null;
  subjects?: string[];
  consent?: boolean;
}

const register = (d: Details = {}) =>
  db.query<{ id: string; learner_number: string }>(
    `SELECT * FROM public.register_learner($1, $2, $3, NULL, $4, $5, 'school_learner', 'hybrid', 'zu', $6, $7, $8, $9)`,
    [
      d.school ?? schoolA,
      d.first ?? "Ayanda",
      d.last ?? "Dlamini",
      d.dob ?? "2016-03-14",
      d.grade ?? "G04",
      d.guardians ?? [mother],
      d.primary === undefined ? mother : d.primary,
      d.subjects ?? ["HL", "MATH", "NST"],
      d.consent ?? true,
    ],
  );

async function registerAyanda() {
  const { rows } = await as(db, ADMIN_A, () => register());
  return rows[0]!;
}

const detail = (id: string, school = schoolA) =>
  db.query<{ d: Record<string, unknown> }>(`SELECT public.learner_detail($1, $2) AS d`, [
    id,
    school,
  ]);

describe("registering a learner", () => {
  it("gives a valid learner number and records enrolment, links, subjects and consent", async () => {
    const { id, learner_number } = await registerAyanda();
    expect(learner_number).toMatch(/^LB\d{2}-\d{6}-\d$/);
    expect(isValidLearnerNumber(learner_number)).toBe(true);
    const { rows } = await as(db, ADMIN_A, () => detail(id));
    const d = rows[0]!.d;
    expect(d).toMatchObject({
      first_name: "Ayanda",
      grade_code: "G04",
      learning_mode: "hybrid",
      home_language: "zu",
      subjects: ["HL", "MATH", "NST"],
      consent: expect.objectContaining({ granted: true, source: "school" }),
    });
    expect(d["guardians"]).toEqual([expect.objectContaining({ id: mother, is_primary: true })]);
    expect(d["enrolments"]).toEqual([expect.objectContaining({ status: "active" })]);
    expect(d["history"]).toEqual([expect.objectContaining({ action: "learner.register" })]);
  });

  it("uses the same check digit as the app", async () => {
    const samples = Array.from({ length: 40 }, (_, i) =>
      String(26_000_000 + i * 7919).padStart(8, "0"),
    );
    const { rows } = await db.query<{ d: string; c: number }>(
      `SELECT d, public.luhn_check_digit(d) AS c FROM unnest($1::text[]) d`,
      [samples],
    );
    for (const r of rows) expect(r.c).toBe(luhnCheckDigit(r.d));
  });

  it("numbers learners one after another, each with a correct check digit", async () => {
    const a = await registerAyanda();
    const { rows } = await as(db, ADMIN_A, () => register({ first: "Lwazi", dob: "2015-01-02" }));
    const seq = (n: string) => Number(n.slice(5, 11));
    expect(seq(rows[0]!.learner_number)).toBe(seq(a.learner_number) + 1);
    expect(isValidLearnerNumber(rows[0]!.learner_number)).toBe(true);
  });

  it.each([
    ["no first name", { first: " " }, "LBR70"],
    ["a future date of birth", { dob: "2099-01-01" }, "LBR70"],
    [
      "a two-year-old",
      { dob: new Date(Date.now() - 2 * 365 * 86_400_000).toISOString().slice(0, 10) },
      "LBR70",
    ],
    ["a grade the school doesn't offer", { grade: "G12" }, "LBR72"],
    ["no consent", { consent: false }, "LBR73"],
    ["a child without a guardian", { guardians: [], primary: null }, "LBR74"],
    ["another school's guardian", { guardians: [guardianAtB], primary: null }, "LBR74"],
    ["a subject from another phase", { subjects: ["PHSC"] }, "LBR75"],
  ])("refuses %s", async (_label, details, code) => {
    expect(await errorCode(as(db, ADMIN_A, () => register(details)))).toBe(code);
  });

  it("lets adult learners register without a guardian, with FET subjects", async () => {
    await as(db, ADMIN_A, () =>
      register({
        dob: "1995-05-05",
        grade: "MATRIC_REWRITE",
        guardians: [],
        primary: null,
        subjects: ["PHSC", "MATH"],
      }),
    );
  });

  it("catches a duplicate at the same school, and names the existing number", async () => {
    const { learner_number } = await registerAyanda();
    const err = await as(db, ADMIN_A, () => register()).catch(
      (e: { code: string; hint: string }) => e,
    );
    expect(err).toMatchObject({ code: "LBR71", hint: learner_number });
  });

  it("only school admins of that school (and platform admins) can register", async () => {
    expect(await errorCode(as(db, TEACHER_A, () => register()))).toBe("42501");
    expect(await errorCode(as(db, ADMIN_B, () => register()))).toBe("42501");
    expect(await errorCode(as(db, PARENT, () => register()))).toBe("42501");
    await as(db, PLATFORM, () => register());
  });

  it("the audit log holds no names or dates of birth", async () => {
    const { id } = await registerAyanda();
    await as(db, ADMIN_A, () =>
      db.query(
        `SELECT public.update_learner($1, $2, 'Ayanda', 'Mokoena', 'Ayo', '2016-03-15', 'G05', 'school_learner', 'hybrid', 'zu', $3, $4, ARRAY['HL','MATH'])`,
        [id, schoolA, [mother], mother],
      ),
    );
    const { rows } = await db.query(`SELECT * FROM public.audit_log WHERE entity_type = 'learner'`);
    const text = JSON.stringify(rows);
    for (const secret of ["Ayanda", "Mokoena", "Ayo", "2016-03"])
      expect(text).not.toContain(secret);
    expect(text).toContain("last_name");
    expect(text).toContain("date_of_birth");
  });
});

describe("who can see a learner", () => {
  it("other schools, teachers and unlinked parents see nothing", async () => {
    const { id } = await registerAyanda();
    for (const user of [ADMIN_B, TEACHER_A, OTHER_PARENT]) {
      const direct = await as(db, user, () => db.query(`SELECT * FROM public.learners`));
      expect(direct.rows).toHaveLength(0);
    }
    expect(await errorCode(as(db, ADMIN_B, () => detail(id, schoolA)))).toBe("42501");
    expect(await errorCode(as(db, ADMIN_B, () => detail(id, schoolB)))).toBe("LBR03");
    expect(await errorCode(as(db, TEACHER_A, () => detail(id)))).toBe("42501");
  });

  it("a parent sees their linked child once they've claimed their record", async () => {
    await registerAyanda();
    const children = () =>
      as(db, PARENT, () =>
        db.query<{ first_name: string; institution_name: string }>(
          `SELECT * FROM public.my_children()`,
        ),
      );
    expect((await children()).rows).toEqual([]);
    await as(db, PARENT, () => db.query(`SELECT public.claim_guardian_record($1)`, [mother]));
    expect((await children()).rows).toEqual([
      expect.objectContaining({ first_name: "Ayanda", institution_name: "Sunrise Primary" }),
    ]);
    const direct = await as(db, PARENT, () => db.query(`SELECT first_name FROM public.learners`));
    expect(direct.rows).toEqual([{ first_name: "Ayanda" }]);
    // ...but can't change anything directly.
    expect(
      await errorCode(
        as(db, PARENT, () => db.query(`UPDATE public.learners SET grade_code = 'G05'`)),
      ),
    ).toBe("42501");
  });

  it("archiving the parent record ends the parent's view", async () => {
    await registerAyanda();
    await as(db, PARENT, () => db.query(`SELECT public.claim_guardian_record($1)`, [mother]));
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_guardian_status($1, 'archived', 'Duplicate record')`, [mother]),
    );
    const { rows } = await as(db, PARENT, () => db.query(`SELECT * FROM public.my_children()`));
    expect(rows).toEqual([]);
  });

  it("the school list shows its own learners only", async () => {
    await registerAyanda();
    const a = await as(db, ADMIN_A, () =>
      db.query(`SELECT * FROM public.school_learners($1)`, [schoolA]),
    );
    expect(a.rows).toEqual([
      expect.objectContaining({
        first_name: "Ayanda",
        enrolled: true,
        guardian_count: 1,
        subject_count: 3,
      }),
    ]);
    const b = await as(db, ADMIN_B, () =>
      db.query(`SELECT * FROM public.school_learners($1)`, [schoolB]),
    );
    expect(b.rows).toEqual([]);
  });
});

describe("editing, withdrawing and reinstating", () => {
  const update = (id: string, d: Details = {}) =>
    db.query<{ ok: boolean }>(
      `SELECT public.update_learner($1, $2, $3, 'Dlamini', NULL, $4, $5, 'school_learner', 'hybrid', 'zu', $6, $7, $8) AS ok`,
      [
        id,
        d.school ?? schoolA,
        d.first ?? "Ayanda",
        d.dob ?? "2016-03-14",
        d.grade ?? "G04",
        d.guardians ?? [mother],
        d.primary === undefined ? mother : d.primary,
        d.subjects ?? ["HL", "MATH", "NST"],
      ],
    );

  it("updates details, guardians and subjects, and reports no-change", async () => {
    const { id } = await registerAyanda();
    expect((await as(db, ADMIN_A, () => update(id))).rows[0]!.ok).toBe(false);
    const changed = await as(db, ADMIN_A, () =>
      update(id, {
        grade: "G05",
        guardians: [mother, otherGuardian],
        primary: otherGuardian,
        subjects: ["HL", "MATH"],
      }),
    );
    expect(changed.rows[0]!.ok).toBe(true);
    const d = (await as(db, ADMIN_A, () => detail(id))).rows[0]!.d;
    expect(d["grade_code"]).toBe("G05");
    expect(d["subjects"]).toEqual(["HL", "MATH"]);
    expect(d["guardians"]).toEqual([
      expect.objectContaining({ id: otherGuardian, is_primary: true }),
      expect.objectContaining({ id: mother, is_primary: false }),
    ]);
    expect(d["history"]).toEqual([
      expect.objectContaining({
        action: "learner.update",
        after: { fields: ["grade", "guardians", "subjects"] },
      }),
      expect.objectContaining({ action: "learner.register" }),
    ]);
  });

  it("another school gets 'not found'", async () => {
    const { id } = await registerAyanda();
    expect(
      await errorCode(
        as(db, ADMIN_B, () =>
          update(id, { school: schoolB, guardians: [guardianAtB], primary: guardianAtB }),
        ),
      ),
    ).toBe("LBR03");
  });

  it("withdraws with a reason and reinstates, keeping the history", async () => {
    const { id } = await registerAyanda();
    const set = (active: boolean, reason: string) => () =>
      db.query(`SELECT public.set_learner_enrolment($1, $2, $3, $4)`, [
        id,
        schoolA,
        active,
        reason,
      ]);
    expect(await errorCode(as(db, ADMIN_A, set(false, "")))).toBe("LBR02");
    await as(db, ADMIN_A, set(false, "Moved to another province"));
    let d = (await as(db, ADMIN_A, () => detail(id))).rows[0]!.d;
    expect(d["enrolments"]).toEqual([
      expect.objectContaining({ status: "withdrawn", ended_reason: "Moved to another province" }),
    ]);
    // The school still sees the record, marked as not enrolled.
    const list = await as(db, ADMIN_A, () =>
      db.query(`SELECT enrolled FROM public.school_learners($1)`, [schoolA]),
    );
    expect(list.rows).toEqual([{ enrolled: false }]);
    await as(db, ADMIN_A, set(true, "Came back"));
    d = (await as(db, ADMIN_A, () => detail(id))).rows[0]!.d;
    expect((d["enrolments"] as unknown[]).length).toBe(2);
    expect((d["history"] as { action: string }[]).map((h) => h.action)).toEqual([
      "learner.reinstate",
      "learner.withdraw",
      "learner.register",
    ]);
  });

  it("can't be written to directly, even by the school admin", async () => {
    const { id } = await registerAyanda();
    expect(
      await errorCode(
        as(db, ADMIN_A, () => db.query(`DELETE FROM public.learners WHERE id = $1`, [id])),
      ),
    ).toBe("42501");
    expect(await errorCode(as(db, ADMIN_A, () => db.query(`SELECT * FROM public.consents`)))).toBe(
      "42501",
    );
  });
});
