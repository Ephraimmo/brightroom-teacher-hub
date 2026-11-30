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
import { acceptInvitations, registerSchool } from "./db/schools";

/** Security tests for db/pending/P3-08-classes.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";

let db: TestDb;
let schoolA: string;
let schoolB: string;
let year2026: string;
let year2027: string;
let guardian: string;

async function makeYear(label: string, starts: string, ends: string, current: boolean) {
  const { rows } = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(`SELECT public.save_academic_year($1, NULL, $2, $3, $4, $5) AS id`, [
      schoolA,
      label,
      starts,
      ends,
      current,
    ]),
  );
  return rows[0]!.id;
}

async function registerChild(first: string, grade = "G04") {
  const { rows } = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(
      `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2016-04-04', $3, 'school_learner', 'in_person', NULL, $4, $5, ARRAY[]::text[], true)`,
      [schoolA, first, grade, [guardian], guardian],
    ),
  );
  return rows[0]!.id;
}

const saveClass = (
  name: string,
  grade = "G04",
  year = year2026,
  extra: { id?: string; capacity?: number | null; user?: string; school?: string } = {},
) =>
  as(db, extra.user ?? ADMIN_A, () =>
    db.query<{ id: string }>(`SELECT public.save_class($1, $2, $3, $4, $5, $6, NULL) AS id`, [
      extra.school ?? schoolA,
      extra.id ?? null,
      year,
      grade,
      name,
      extra.capacity ?? null,
    ]),
  ).then((r) => r.rows[0]!.id);

const assign = (learners: string[], classId: string | null, reason: string | null = null) =>
  as(db, ADMIN_A, () =>
    db.query<{ n: number }>(`SELECT public.assign_learners_to_class($1, $2, $3, $4) AS n`, [
      schoolA,
      learners,
      classId,
      reason,
    ]),
  ).then((r) => r.rows[0]!.n);

const history = (learner: string) =>
  as(db, ADMIN_A, () =>
    db.query<{ class_name: string; ended_on: string | null; ended_reason: string | null }>(
      `SELECT * FROM public.learner_class_history($1, $2)`,
      [learner, schoolA],
    ),
  ).then((r) => r.rows);

/** Pretend a membership started some days ago, so moving it leaves history. */
const age = (days: number) =>
  db.query(`UPDATE public.class_memberships SET started_on = current_date - $1::int`, [days]);

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P3-08-classes.sql"));
  await addUser(db, PLATFORM, "platform@example.test");
  await addUser(db, ADMIN_A, "head@school-a.test");
  await addUser(db, ADMIN_B, "head@school-b.test");
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Sunrise Primary", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside Primary", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await as(db, ADMIN_A, () =>
    db.query(`SELECT public.set_institution_grades($1, ARRAY['G04','G05'])`, [schoolA]),
  );
  const thisYear = new Date().getFullYear();
  year2026 = await makeYear(String(thisYear), `${thisYear}-01-10`, `${thisYear}-12-10`, true);
  year2027 = await makeYear(
    String(thisYear + 1),
    `${thisYear + 1}-01-10`,
    `${thisYear + 1}-12-10`,
    false,
  );
  const g = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [schoolA],
    ),
  );
  guardian = g.rows[0]!.id;
}, 90_000);

describe("classes", () => {
  it("are created per year and grade, with unique names", async () => {
    await saveClass("4A");
    expect(await errorCode(saveClass("4a"))).toBe("LBR86");
    await saveClass("4A", "G04", year2027); // same name, another year
    expect(await errorCode(saveClass("6A", "G06"))).toBe("LBR85");
    expect(await errorCode(saveClass(" "))).toBe("LBR85");
    const list = await as(db, ADMIN_A, () =>
      db.query(`SELECT name, academic_year, learner_count FROM public.school_classes($1)`, [
        schoolA,
      ]),
    );
    expect(list.rows).toHaveLength(2);
  });

  it("only the school's admins can see or change them", async () => {
    const id = await saveClass("4A");
    expect(await errorCode(saveClass("4B", "G04", year2026, { user: ADMIN_B }))).toBe("42501");
    expect(
      await errorCode(saveClass("4C", "G04", year2026, { user: ADMIN_B, school: schoolB })),
    ).toBe("LBR85"); // the year isn't theirs
    const direct = await as(db, ADMIN_B, () => db.query(`SELECT * FROM public.classes`));
    expect(direct.rows).toHaveLength(0);
    expect(
      await errorCode(as(db, ADMIN_B, () => db.query(`SELECT * FROM public.class_list($1)`, [id]))),
    ).toBe("LBR03");
  });
});

describe("class lists and history", () => {
  it("assigns, moves with history, and takes learners out", async () => {
    const a = await saveClass("4A");
    const b = await saveClass("4B");
    const ayanda = await registerChild("Ayanda");
    const lwazi = await registerChild("Lwazi");
    expect(await assign([ayanda, lwazi], a)).toBe(2);
    expect(await assign([ayanda], a)).toBe(0); // already there
    await age(30);
    expect(await assign([ayanda], b, "Balancing class sizes")).toBe(1);
    expect(await history(ayanda)).toEqual([
      expect.objectContaining({ class_name: "4B", ended_on: null }),
      expect.objectContaining({ class_name: "4A", ended_reason: "Balancing class sizes" }),
    ]);
    const listA = await as(db, ADMIN_A, () =>
      db.query<{ first_name: string; ended_on: string | null }>(
        `SELECT * FROM public.class_list($1)`,
        [a],
      ),
    );
    expect(listA.rows.map((r) => [r.first_name, r.ended_on === null])).toEqual([
      ["Lwazi", true],
      ["Ayanda", false],
    ]);
    expect(await assign([lwazi], null)).toBe(1);
    const learners = await as(db, ADMIN_A, () =>
      db.query<{ first_name: string; class_name: string | null }>(
        `SELECT first_name, class_name FROM public.school_learners($1) ORDER BY first_name`,
        [schoolA],
      ),
    );
    expect(learners.rows).toEqual([
      { first_name: "Ayanda", class_name: "4B" },
      { first_name: "Lwazi", class_name: null },
    ]);
  });

  it("checks grade, enrolment, capacity and archived classes, all or nothing", async () => {
    const a = await saveClass("4A", "G04", year2026, { capacity: 1 });
    const five = await saveClass("5A", "G05");
    const ayanda = await registerChild("Ayanda");
    const lwazi = await registerChild("Lwazi");
    expect(await errorCode(assign([ayanda], five))).toBe("LBR87");
    expect(await errorCode(assign([ayanda, lwazi], a))).toBe("LBR88");
    // Nothing was saved from the failed attempt.
    expect(await history(ayanda)).toEqual([]);
    await assign([ayanda], a);
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_learner_enrolment($1, $2, false, 'Moved away')`, [
        lwazi,
        schoolA,
      ]),
    );
    expect(await errorCode(assign([lwazi], five))).toBe("LBR87");
    expect(
      await errorCode(
        as(db, ADMIN_A, () => db.query(`SELECT public.set_class_status($1, 'archived')`, [a])),
      ),
    ).toBe("LBR88");
  });

  it("withdrawing a learner ends their class; changing grade does too", async () => {
    const a = await saveClass("4A");
    const ayanda = await registerChild("Ayanda");
    const lwazi = await registerChild("Lwazi");
    await assign([ayanda, lwazi], a);
    await age(10);
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_learner_enrolment($1, $2, false, 'Moved to Durban')`, [
        ayanda,
        schoolA,
      ]),
    );
    expect((await history(ayanda))[0]).toMatchObject({ ended_reason: "Moved to Durban" });
    await as(db, ADMIN_A, () =>
      db.query(
        `SELECT public.update_learner($1, $2, 'Lwazi', 'Khumalo', NULL, '2016-04-04', 'G05', 'school_learner', 'in_person', NULL, $3, $4, ARRAY[]::text[])`,
        [lwazi, schoolA, [guardian], guardian],
      ),
    );
    expect((await history(lwazi))[0]).toMatchObject({ ended_reason: "Grade changed" });
  });

  it("promotes a class into the next year's grade", async () => {
    const four = await saveClass("4A");
    const five = await saveClass("5A", "G05", year2027);
    const ayanda = await registerChild("Ayanda");
    await assign([ayanda], four);
    await age(200);
    expect(
      (
        await as(db, ADMIN_A, () =>
          db.query<{ n: number }>(`SELECT public.promote_class($1, $2) AS n`, [four, five]),
        )
      ).rows[0]!.n,
    ).toBe(1);
    const h = await history(ayanda);
    expect(h[0]).toMatchObject({ class_name: "5A", grade_code: "G05", ended_on: null });
    expect(h[1]!.ended_reason).toMatch(/^Promoted to 5A/);
    expect(
      await errorCode(
        as(db, ADMIN_A, () => db.query(`SELECT public.promote_class($1, $2)`, [five, four])),
      ),
    ).toBe("LBR85");
  });
});
