// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

import {
  addUser,
  as,
  createTestDatabase,
  pendingThrough,
  seedRole,
  type TestDb,
} from "./db/harness";
import { acceptInvitations, addMember, registerSchool } from "./db/schools";

/** Security tests for db/pending/P4-03-teacher-dashboard.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const AMINA = "00000000-0000-4000-8000-0000000000a2";
const SIBU = "00000000-0000-4000-8000-0000000000a3";

type Alert = {
  kind: string;
  learner_name: string;
  class_name: string;
  subject_name: string | null;
};

let db: TestDb;
let school: string;
let nineA: string;
let nineB: string;
let ayanda: string;
let lwazi: string;

const alerts = (user: string) =>
  as(db, user, () => db.query<Alert>(`SELECT * FROM public.my_teaching_alerts(14)`)).then(
    (r) => r.rows,
  );

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P4-03-teacher-dashboard.sql"));
  await addUser(db, PLATFORM, "platform@example.test");
  await addUser(db, ADMIN, "head@greenridge.test");
  await addUser(db, AMINA, "amina@greenridge.test");
  await addUser(db, SIBU, "sibu@greenridge.test");
  await seedRole(db, PLATFORM, "platform_admin");
  school = await registerSchool(db, PLATFORM, "Greenridge", "head@greenridge.test");
  await acceptInvitations(db, ADMIN);
  await addMember(db, ADMIN, school, "amina@greenridge.test", AMINA);
  await addMember(db, ADMIN, school, "sibu@greenridge.test", SIBU);
  await as(db, ADMIN, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G09'])`, [school]);
    const year = new Date().getFullYear();
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, $2, $3, $4, true) AS id`,
      [school, String(year), `${year}-01-01`, `${year}-12-31`],
    );
    nineA = (
      await db.query<{ id: string }>(
        `SELECT public.save_class($1, NULL, $2, 'G09', '9A', NULL, NULL) AS id`,
        [school, y.rows[0]!.id],
      )
    ).rows[0]!.id;
    nineB = (
      await db.query<{ id: string }>(
        `SELECT public.save_class($1, NULL, $2, 'G09', '9B', NULL, NULL) AS id`,
        [school, y.rows[0]!.id],
      )
    ).rows[0]!.id;
    const g = await db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [school],
    );
    const reg = async (first: string, subjects: string[]) =>
      (
        await db.query<{ id: string }>(
          `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', 'G09', 'school_learner', 'in_person', NULL, $3, $4, $5, true)`,
          [school, first, [g.rows[0]!.id], g.rows[0]!.id, subjects],
        )
      ).rows[0]!.id;
    ayanda = await reg("Ayanda", ["MATH"]);
    lwazi = await reg("Lwazi", []);
    await db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
      school,
      [ayanda, lwazi],
      nineA,
    ]);
    const m = await db.query<{ id: string }>(
      `SELECT id FROM public.institution_memberships WHERE user_id = $1`,
      [AMINA],
    );
    await db.query(`SELECT public.assign_teacher($1, 'MATH', $2, 'lead', NULL, true)`, [
      nineA,
      m.rows[0]!.id,
    ]);
  });
}, 120_000);

describe("teacher alerts", () => {
  it("shows new learners and learners missing the subject, in the teacher's classes only", async () => {
    const a = await alerts(AMINA);
    expect(
      a
        .filter((x) => x.kind === "joined")
        .map((x) => x.learner_name)
        .sort(),
    ).toEqual(["Ayanda Khumalo", "Lwazi Khumalo"]);
    expect(a.filter((x) => x.kind === "missing_subject")).toEqual([
      expect.objectContaining({
        learner_name: "Lwazi Khumalo",
        class_name: "9A",
        subject_name: "Mathematics",
      }),
    ]);
    expect(await alerts(SIBU)).toEqual([]);
    expect(await alerts(ADMIN)).toEqual([]);
  });

  it("shows learners who left a class", async () => {
    await db.query(`UPDATE public.class_memberships SET started_on = current_date - 30`);
    await as(db, ADMIN, () =>
      db.query(`SELECT public.assign_learners_to_class($1, $2, $3, 'Balancing classes')`, [
        school,
        [lwazi],
        nineB,
      ]),
    );
    const a = await alerts(AMINA);
    expect(a.map((x) => [x.kind, x.learner_name])).toEqual([["left", "Lwazi Khumalo"]]);
  });
});
