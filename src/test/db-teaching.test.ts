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

/** Security tests for db/pending/P3-10-teaching-assignments.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const AMINA = "00000000-0000-4000-8000-0000000000a2";
const SIBU = "00000000-0000-4000-8000-0000000000a3";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const TEACHER_B = "00000000-0000-4000-8000-0000000000b2";

let db: TestDb;
let schoolA: string;
let schoolB: string;
let nineA: string;
let nineB: string;
let amina: string;
let sibu: string;
let teacherB: string;
let ayanda: string;
let lwazi: string;

const membershipOf = async (user: string, school: string) =>
  (
    await db.query<{ id: string }>(
      `SELECT id FROM public.institution_memberships WHERE user_id = $1 AND institution_id = $2`,
      [user, school],
    )
  ).rows[0]!.id;

const assign = (
  classId: string,
  subject: string,
  membership: string,
  role = "lead",
  starts: string | null = null,
  user = ADMIN_A,
) =>
  as(db, user, () =>
    db.query<{ id: string }>(`SELECT public.assign_teacher($1, $2, $3, $4, $5, true) AS id`, [
      classId,
      subject,
      membership,
      role,
      starts,
    ]),
  ).then((r) => r.rows[0]!.id);

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P3-10-teaching-assignments.sql"));
  for (const [id, email] of [
    [PLATFORM, "platform@example.test"],
    [ADMIN_A, "head@school-a.test"],
    [AMINA, "amina@school-a.test"],
    [SIBU, "sibu@school-a.test"],
    [ADMIN_B, "head@school-b.test"],
    [TEACHER_B, "teacher@school-b.test"],
  ] as const) {
    await addUser(db, id, email);
  }
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Greenridge", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await addMember(db, ADMIN_A, schoolA, "amina@school-a.test", AMINA);
  await addMember(db, ADMIN_A, schoolA, "sibu@school-a.test", SIBU);
  await addMember(db, ADMIN_B, schoolB, "teacher@school-b.test", TEACHER_B);
  amina = await membershipOf(AMINA, schoolA);
  sibu = await membershipOf(SIBU, schoolA);
  teacherB = await membershipOf(TEACHER_B, schoolB);

  await as(db, ADMIN_A, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G09','G10'])`, [schoolA]);
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, $2, $3, $4, true) AS id`,
      [
        schoolA,
        String(new Date().getFullYear()),
        `${new Date().getFullYear()}-01-01`,
        `${new Date().getFullYear()}-12-31`,
      ],
    );
    const year = y.rows[0]!.id;
    nineA = (
      await db.query<{ id: string }>(
        `SELECT public.save_class($1, NULL, $2, 'G09', '9A', NULL, NULL) AS id`,
        [schoolA, year],
      )
    ).rows[0]!.id;
    nineB = (
      await db.query<{ id: string }>(
        `SELECT public.save_class($1, NULL, $2, 'G09', '9B', NULL, NULL) AS id`,
        [schoolA, year],
      )
    ).rows[0]!.id;
    const g = await db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [schoolA],
    );
    const reg = (first: string) =>
      db
        .query<{ id: string }>(
          `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', 'G09', 'school_learner', 'in_person', NULL, $3, $4, ARRAY['MATH'], true)`,
          [schoolA, first, [g.rows[0]!.id], g.rows[0]!.id],
        )
        .then((r) => r.rows[0]!.id);
    ayanda = await reg("Ayanda");
    lwazi = await reg("Lwazi");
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
  });
}, 120_000);

describe("assigning teachers", () => {
  it("one lead per class and subject, plus co-teachers; no duplicates", async () => {
    await assign(nineA, "MATH", amina);
    expect(await errorCode(assign(nineA, "MATH", sibu))).toBe("LBR97");
    await assign(nineA, "MATH", sibu, "co_teacher");
    expect(await errorCode(assign(nineA, "MATH", amina, "co_teacher"))).toBe("LBR98");
    const list = await as(db, ADMIN_A, () =>
      db.query<{ teacher_email: string; role: string }>(`SELECT * FROM public.class_teaching($1)`, [
        nineA,
      ]),
    );
    expect(list.rows.map((r) => [r.teacher_email, r.role])).toEqual([
      ["amina@school-a.test", "lead"],
      ["sibu@school-a.test", "co_teacher"],
    ]);
  });

  it("refuses other schools' staff, subjects the class doesn't take, and grades the teacher doesn't teach", async () => {
    expect(await errorCode(assign(nineA, "MATH", teacherB))).toBe("LBR95");
    expect(await errorCode(assign(nineA, "PHSC", amina))).toBe("LBR95");
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.update_staff_member($1, 'Maths teacher', ARRAY['G10'])`, [amina]),
    );
    expect(await errorCode(assign(nineA, "MATH", amina))).toBe("LBR96");
    expect(await errorCode(assign(nineA, "MATH", sibu, "lead", null, ADMIN_B))).toBe("42501");
    expect(await errorCode(assign(nineA, "MATH", sibu, "lead", null, AMINA))).toBe("42501");
  });

  it("ending keeps the record and frees the lead role for someone else", async () => {
    const id = await assign(nineA, "MATH", amina);
    expect(
      await errorCode(
        as(db, ADMIN_A, () =>
          db.query(`SELECT public.end_teaching_assignment($1, NULL, '')`, [id]),
        ),
      ),
    ).toBe("LBR02");
    await db.query(`UPDATE public.teaching_assignments SET starts_on = current_date - 30`);
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.end_teaching_assignment($1, current_date - 1, 'Moved to Grade 10')`, [
        id,
      ]),
    );
    await assign(nineA, "MATH", sibu);
    const list = await as(db, ADMIN_A, () =>
      db.query<{ teacher_email: string; ended_reason: string | null }>(
        `SELECT * FROM public.class_teaching($1)`,
        [nineA],
      ),
    );
    expect(list.rows).toEqual([
      expect.objectContaining({ teacher_email: "sibu@school-a.test", ended_reason: null }),
      expect.objectContaining({
        teacher_email: "amina@school-a.test",
        ended_reason: "Moved to Grade 10",
      }),
    ]);
  });

  it("removing a teacher from the school ends their teaching", async () => {
    await assign(nineA, "MATH", amina);
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_staff_status($1, 'removed', 'Resigned')`, [amina]),
    );
    const { rows } = await db.query<{ ends_on: string | null; ended_reason: string }>(
      `SELECT ends_on, ended_reason FROM public.teaching_assignments`,
    );
    expect(rows[0]!.ended_reason).toBe("Left the school");
    expect(rows[0]!.ends_on).not.toBeNull();
  });
});

describe("what a teacher sees", () => {
  it("only their own classes, and only the learners in them", async () => {
    await assign(nineA, "MATH", amina);
    const mine = await as(db, AMINA, () =>
      db.query<{ class_name: string; subject_code: string; learner_count: number }>(
        `SELECT * FROM public.my_teaching()`,
      ),
    );
    expect(mine.rows).toEqual([
      expect.objectContaining({ class_name: "9A", subject_code: "MATH", learner_count: 1 }),
    ]);
    const list = await as(db, AMINA, () =>
      db.query<{ first_name: string }>(`SELECT * FROM public.my_class_list($1)`, [nineA]),
    );
    expect(list.rows.map((r) => r.first_name)).toEqual(["Ayanda"]);
    expect(
      await errorCode(
        as(db, AMINA, () => db.query(`SELECT * FROM public.my_class_list($1)`, [nineB])),
      ),
    ).toBe("42501");
    const direct = await as(db, AMINA, () =>
      db.query<{ first_name: string }>(`SELECT first_name FROM public.learners ORDER BY 1`),
    );
    expect(direct.rows).toEqual([{ first_name: "Ayanda" }]);
    // Sibu teaches nothing, so sees nothing.
    const none = await as(db, SIBU, () => db.query(`SELECT * FROM public.learners`));
    expect(none.rows).toEqual([]);
  });

  it("an assignment starting next week gives no access yet", async () => {
    const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    await assign(nineA, "MATH", amina, "lead", nextWeek);
    const direct = await as(db, AMINA, () => db.query(`SELECT * FROM public.learners`));
    expect(direct.rows).toEqual([]);
    expect(
      await errorCode(
        as(db, AMINA, () => db.query(`SELECT * FROM public.my_class_list($1)`, [nineA])),
      ),
    ).toBe("42501");
    // It still shows as upcoming in their list.
    const mine = await as(db, AMINA, () => db.query(`SELECT * FROM public.my_teaching()`));
    expect(mine.rows).toHaveLength(1);
  });

  it("a learner moved out of the class drops off the teacher's list", async () => {
    await assign(nineA, "MATH", amina);
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
        schoolA,
        [ayanda],
        nineB,
      ]),
    );
    const list = await as(db, AMINA, () =>
      db.query(`SELECT * FROM public.my_class_list($1)`, [nineA]),
    );
    expect(list.rows).toEqual([]);
  });
});
