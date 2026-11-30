// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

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

/** Security and correctness tests for db/pending/P4-04-learner-dashboard.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const AMINA = "00000000-0000-4000-8000-0000000000a2";
const SIBU = "00000000-0000-4000-8000-0000000000a3";
const AYANDA_LOGIN = "00000000-0000-4000-8000-0000000000c1";
const LWAZI_LOGIN = "00000000-0000-4000-8000-0000000000c2";
const STRANGER = "00000000-0000-4000-8000-0000000000d1";

interface Overview {
  learner: { first_name: string; learner_number: string; grade_label: string };
  schools: {
    name: string;
    class_name: string | null;
    academic_year: string | null;
    term: { number: number } | null;
    next_term: { number: number } | null;
    subjects: { code: string; name: string; teachers: string[] }[];
  }[];
}

let db: TestDb;
let schoolA: string;
let ayanda: string;
let mathsAssignment: string;

/** A date `days` from today, as YYYY-MM-DD. */
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const overview = (userId: string | null) =>
  as(db, userId, () =>
    db.query<{ o: Overview | null }>(`SELECT public.my_learning_overview() AS o`),
  ).then((r) => r.rows[0]!.o);

const membershipOf = async (user: string) =>
  (
    await db.query<{ id: string }>(
      `SELECT id FROM public.institution_memberships WHERE user_id = $1 AND institution_id = $2`,
      [user, schoolA],
    )
  ).rows[0]!.id;

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P4-04-learner-dashboard.sql"));
  await addUser(db, PLATFORM, "platform@example.test");
  await addUser(db, ADMIN_A, "head@school-a.test", "Lerato Mokoena");
  await addUser(db, AMINA, "amina@school-a.test", "Amina Dlamini");
  await addUser(db, SIBU, "sibu@school-a.test", "Sibusiso Ndlovu");
  await addUser(db, AYANDA_LOGIN, "ayanda@example.test", "Ayanda Khumalo");
  await addUser(db, LWAZI_LOGIN, "lwazi@example.test", "Lwazi Khumalo");
  await addUser(db, STRANGER, "stranger@example.test");
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Greenridge", "head@school-a.test");
  await acceptInvitations(db, ADMIN_A);
  await addMember(db, ADMIN_A, schoolA, "amina@school-a.test", AMINA);
  await addMember(db, ADMIN_A, schoolA, "sibu@school-a.test", SIBU);
  const amina = await membershipOf(AMINA);
  const sibu = await membershipOf(SIBU);

  await as(db, ADMIN_A, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G09'])`, [schoolA]);
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, 'This year', $2, $3, true) AS id`,
      [schoolA, day(-150), day(150)],
    );
    const year = y.rows[0]!.id;
    await db.query(`SELECT public.save_term($1, 2::smallint, $2, $3)`, [year, day(-10), day(10)]);
    await db.query(`SELECT public.save_term($1, 3::smallint, $2, $3)`, [year, day(20), day(60)]);
    const cls = async (name: string) =>
      (
        await db.query<{ id: string }>(
          `SELECT public.save_class($1, NULL, $2, 'G09', $3, NULL, NULL) AS id`,
          [schoolA, year, name],
        )
      ).rows[0]!.id;
    const nineA = await cls("9A");
    const nineB = await cls("9B");
    const g = await db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [schoolA],
    );
    const reg = (first: string) =>
      db
        .query<{ id: string }>(
          `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', 'G09', 'school_learner', 'in_person', NULL, $3, $4, ARRAY['MATH','NS'], true)`,
          [schoolA, first, [g.rows[0]!.id], g.rows[0]!.id],
        )
        .then((r) => r.rows[0]!.id);
    ayanda = await reg("Ayanda");
    const lwazi = await reg("Lwazi");
    await db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
      schoolA,
      [ayanda],
      nineA,
    ]);
    await db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
      schoolA,
      [lwazi],
      nineB,
    ]);
    const assign = (classId: string, subject: string, membership: string, starts: string) =>
      db
        .query<{ id: string }>(`SELECT public.assign_teacher($1, $2, $3, 'lead', $4, true) AS id`, [
          classId,
          subject,
          membership,
          starts,
        ])
        .then((r) => r.rows[0]!.id);
    // Amina teaches 9A Maths; Sibu teaches 9B Maths, and 9A Natural Sciences only from next month.
    mathsAssignment = await assign(nineA, "MATH", amina, day(-30));
    await assign(nineB, "MATH", sibu, day(-30));
    await assign(nineA, "NS", sibu, day(30));
    // Learner logins (issuing them comes in a later task).
    await db.exec("RESET ROLE");
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [AYANDA_LOGIN, ayanda]);
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [LWAZI_LOGIN, lwazi]);
  });
}, 120_000);

const subjectsOf = (o: Overview | null) =>
  Object.fromEntries((o?.schools[0]?.subjects ?? []).map((s) => [s.code, s.teachers]));

describe("my_learning_overview()", () => {
  it("shows the learner their school, class, term and subjects with their teachers", async () => {
    const o = await overview(AYANDA_LOGIN);
    expect(o?.learner).toMatchObject({ first_name: "Ayanda", grade_label: "Grade 9" });
    expect(o?.learner.learner_number).toMatch(/^LB\d{2}-\d{6}-\d$/);
    expect(o?.schools).toHaveLength(1);
    expect(o?.schools[0]).toMatchObject({
      name: "Greenridge",
      class_name: "9A",
      academic_year: "This year",
      term: { number: 2 },
      next_term: { number: 3 },
    });
    // Sibu's Natural Sciences assignment hasn't started; his 9B Maths class isn't Ayanda's.
    expect(subjectsOf(o)).toEqual({ MATH: ["Amina Dlamini"], NS: [] });
  });

  it("shows another learner only their own class and teachers", async () => {
    const o = await overview(LWAZI_LOGIN);
    expect(o?.learner.first_name).toBe("Lwazi");
    expect(o?.schools[0]?.class_name).toBe("9B");
    expect(subjectsOf(o)).toEqual({ MATH: ["Sibusiso Ndlovu"], NS: [] });
  });

  it("never includes other learners, emails or contact details", async () => {
    const text = JSON.stringify(await overview(AYANDA_LOGIN));
    expect(text).not.toContain("Lwazi");
    expect(text).not.toContain("@");
    expect(text).not.toContain("Mpho");
    expect(text).not.toContain("Sibusiso");
  });

  it("drops a teacher whose assignment has ended", async () => {
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.end_teaching_assignment($1, $2, 'Moved to another class')`, [
        mathsAssignment,
        day(-1),
      ]),
    );
    expect(subjectsOf(await overview(AYANDA_LOGIN))).toEqual({ MATH: [], NS: [] });
  });

  it("drops the school once the learner leaves it", async () => {
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_learner_enrolment($1, $2, false, 'Moved away')`, [
        ayanda,
        schoolA,
      ]),
    );
    expect((await overview(AYANDA_LOGIN))?.schools).toEqual([]);
  });

  it("is empty for anyone who isn't an active learner", async () => {
    expect(await overview(STRANGER)).toBeNull();
    expect(await overview(AMINA)).toBeNull();
    await as(db, PLATFORM, () =>
      db.query(`SELECT public.admin_set_account_status($1, 'suspended', 'Investigation')`, [
        AYANDA_LOGIN,
      ]),
    );
    expect(await overview(AYANDA_LOGIN)).toBeNull();
    expect(await errorCode(overview(null))).toBe("42501");
  });
});
