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

/** Security tests for db/pending/P3-09-subjects.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const TEACHER_A = "00000000-0000-4000-8000-0000000000a2";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const LEARNER = "00000000-0000-4000-8000-0000000000c1";
const OTHER_LEARNER = "00000000-0000-4000-8000-0000000000c2";

let db: TestDb;
let schoolA: string;
let schoolB: string;
let guardian: string;
let yearId: string;

const offer = (subject: string, grades: string[], user = ADMIN_A, school = () => schoolA) =>
  as(db, user, () =>
    db.query(`SELECT public.set_subject_offering($1, $2, $3)`, [school(), subject, grades]),
  );

async function register(first: string, subjects: string[], grade = "G09") {
  const { rows } = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(
      `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', $3, 'school_learner', 'in_person', NULL, $4, $5, $6, true)`,
      [schoolA, first, grade, [guardian], guardian, subjects],
    ),
  );
  return rows[0]!.id;
}

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P3-09-subjects.sql"));
  for (const [id, email] of [
    [PLATFORM, "platform@example.test"],
    [ADMIN_A, "head@school-a.test"],
    [TEACHER_A, "teacher@school-a.test"],
    [ADMIN_B, "head@school-b.test"],
    [LEARNER, "ayanda@example.test"],
    [OTHER_LEARNER, "lwazi@example.test"],
  ] as const) {
    await addUser(db, id, email);
  }
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Greenridge", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await addMember(db, ADMIN_A, schoolA, "teacher@school-a.test", TEACHER_A);
  await as(db, ADMIN_A, () =>
    db.query(`SELECT public.set_institution_grades($1, ARRAY['G09','G10'])`, [schoolA]),
  );
  const y = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, '2026', '2026-01-14', '2026-12-09', true) AS id`,
      [schoolA],
    ),
  );
  yearId = y.rows[0]!.id;
  const g = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [schoolA],
    ),
  );
  guardian = g.rows[0]!.id;
}, 90_000);

describe("a school's subject offering", () => {
  it("before any offering, the CAPS phases apply; after, only offered subjects", async () => {
    await register("Ayanda", ["MATH", "NS"]);
    await offer("MATH", ["G09", "G10"]);
    expect(await errorCode(register("Lwazi", ["NS"]))).toBe("LBR75");
    await register("Lwazi", ["MATH"]);
  });

  it("keeps CAPS subjects to their phases, and grades to those the school offers", async () => {
    expect(await errorCode(offer("PHSC", ["G09"]))).toBe("LBR90");
    expect(await errorCode(offer("MATH", ["G12"]))).toBe("LBR90");
    await offer("PHSC", ["G10"]);
    const { rows } = await as(db, ADMIN_A, () =>
      db.query<{ code: string; grades: string[] }>(
        `SELECT code, grades FROM public.school_subjects($1) WHERE cardinality(grades) > 0`,
        [schoolA],
      ),
    );
    expect(rows).toEqual([{ code: "PHSC", grades: ["G10"] }]);
  });

  it("a school's own subjects are visible only to that school", async () => {
    const { rows } = await as(db, ADMIN_A, () =>
      db.query<{ code: string }>(
        `SELECT public.add_school_subject($1, 'Robotics', ARRAY['G09']) AS code`,
        [schoolA],
      ),
    );
    const code = rows[0]!.code;
    expect(
      await errorCode(
        as(db, ADMIN_A, () =>
          db.query(`SELECT public.add_school_subject($1, 'robotics', ARRAY[]::text[])`, [schoolA]),
        ),
      ),
    ).toBe("LBR91");
    expect(
      await errorCode(
        as(db, ADMIN_A, () =>
          db.query(`SELECT public.add_school_subject($1, 'Mathematics', ARRAY[]::text[])`, [
            schoolA,
          ]),
        ),
      ),
    ).toBe("LBR91");
    const mine = await as(db, TEACHER_A, () =>
      db.query(`SELECT name FROM public.subjects WHERE code = $1`, [code]),
    );
    expect(mine.rows).toEqual([{ name: "Robotics" }]);
    const theirs = await as(db, ADMIN_B, () =>
      db.query(`SELECT name FROM public.subjects WHERE code = $1`, [code]),
    );
    expect(theirs.rows).toEqual([]);
    expect(await errorCode(offer(code, ["G09"], ADMIN_B, () => schoolB))).toBe("LBR03");
    await register("Ayanda", [code]);
    // Offering Robotics switches the school to its own offering, so MATH (not offered) is refused.
    expect(await errorCode(register("Lwazi", [code, "MATH"]))).toBe("LBR75");
  });

  it("only school admins change the offering; members can read it", async () => {
    expect(await errorCode(offer("MATH", ["G09"], TEACHER_A))).toBe("42501");
    expect(await errorCode(offer("MATH", ["G09"], ADMIN_B))).toBe("42501");
    await as(db, TEACHER_A, () => db.query(`SELECT * FROM public.school_subjects($1)`, [schoolA]));
    expect(
      await errorCode(
        as(db, ADMIN_B, () => db.query(`SELECT * FROM public.school_subjects($1)`, [schoolA])),
      ),
    ).toBe("42501");
  });
});

describe("class subjects", () => {
  it("are offered subjects of the class grade, and can be given to every learner", async () => {
    await offer("MATH", ["G09"]);
    await offer("NS", ["G09"]);
    const c = await as(db, ADMIN_A, () =>
      db.query<{ id: string }>(
        `SELECT public.save_class($1, NULL, $2, 'G09', '9A', NULL, NULL) AS id`,
        [schoolA, yearId],
      ),
    );
    const classId = c.rows[0]!.id;
    expect(
      await errorCode(
        as(db, ADMIN_A, () =>
          db.query(`SELECT public.set_class_subjects($1, ARRAY['PHSC'])`, [classId]),
        ),
      ),
    ).toBe("LBR92");
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_class_subjects($1, ARRAY['MATH','NS'])`, [classId]),
    );
    const a = await register("Ayanda", ["MATH"]);
    const b = await register("Lwazi", []);
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
        schoolA,
        [a, b],
        classId,
      ]),
    );
    const n = await as(db, ADMIN_A, () =>
      db.query<{ n: number }>(`SELECT public.apply_class_subjects($1) AS n`, [classId]),
    );
    expect(n.rows[0]!.n).toBe(2);
    const subjects = await db.query<{ subject_code: string }>(
      `SELECT subject_code FROM public.learner_subjects WHERE learner_id = $1 ORDER BY 1`,
      [b],
    );
    expect(subjects.rows.map((r) => r.subject_code)).toEqual(["MATH", "NS"]);
    expect(
      await errorCode(
        as(db, ADMIN_B, () => db.query(`SELECT public.apply_class_subjects($1)`, [classId])),
      ),
    ).toBe("LBR03");
  });
});

describe("a learner's own subject spaces", () => {
  it("a signed-in learner sees only their own subjects while enrolled", async () => {
    const a = await register("Ayanda", ["MATH", "NS"]);
    const b = await register("Lwazi", ["HL"]);
    // Learner logins are issued in a later task; link them directly here.
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [LEARNER, a]);
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [OTHER_LEARNER, b]);
    const mine = await as(db, LEARNER, () =>
      db.query<{ code: string }>(`SELECT code FROM public.my_subjects()`),
    );
    expect(mine.rows.map((r) => r.code).sort()).toEqual(["MATH", "NS"]);
    const may = (code: string) =>
      as(db, LEARNER, () =>
        db.query<{ ok: boolean }>(`SELECT public.can_access_subject($1, $2) AS ok`, [
          schoolA,
          code,
        ]),
      ).then((r) => r.rows[0]!.ok);
    expect(await may("MATH")).toBe(true);
    expect(await may("HL")).toBe(false);
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_learner_enrolment($1, $2, false, 'Left the school')`, [
        a,
        schoolA,
      ]),
    );
    expect(await may("MATH")).toBe(false);
    const teacher = await as(db, TEACHER_A, () => db.query(`SELECT * FROM public.my_subjects()`));
    expect(teacher.rows).toEqual([]);
  });
});
