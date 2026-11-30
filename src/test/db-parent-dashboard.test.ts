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

/** Security tests for db/pending/P4-05-parent-dashboard.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const TEACHER = "00000000-0000-4000-8000-0000000000a2";
const MPHO = "00000000-0000-4000-8000-0000000000d1";
const BONGANI = "00000000-0000-4000-8000-0000000000d2";
const STRANGER = "00000000-0000-4000-8000-0000000000e1";

type Child = {
  learner_id: string;
  relationship: string;
  learner: { first_name: string };
  schools: {
    name: string;
    class_name: string | null;
    subjects: { name: string; teachers: string[] }[];
  }[];
};

let db: TestDb;
let school: string;
let mother: string;
let father: string;

const family = (user: string) =>
  as(db, user, () => db.query<{ f: Child[] }>(`SELECT public.my_family_overview() AS f`)).then(
    (r) => r.rows[0]!.f,
  );

async function claim(user: string) {
  await as(db, user, async () => {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM public.my_guardian_invitations()`,
    );
    for (const row of rows) await db.query(`SELECT public.claim_guardian_record($1)`, [row.id]);
  });
}

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P4-05-parent-dashboard.sql"));
  for (const [id, email, name] of [
    [PLATFORM, "platform@example.test", "Platform"],
    [ADMIN, "head@greenridge.test", "Lerato Mokoena"],
    [TEACHER, "amina@greenridge.test", "Amina Dlamini"],
    [MPHO, "mpho@example.test", "Mpho Khumalo"],
    [BONGANI, "bongani@example.test", "Bongani Khumalo"],
    [STRANGER, "stranger@example.test", "Someone"],
  ] as const) {
    await addUser(db, id, email, name);
  }
  await seedRole(db, PLATFORM, "platform_admin");
  school = await registerSchool(db, PLATFORM, "Greenridge", "head@greenridge.test");
  await acceptInvitations(db, ADMIN);
  await addMember(db, ADMIN, school, "amina@greenridge.test", TEACHER);
  await as(db, ADMIN, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G09','G11'])`, [school]);
    const year = new Date().getFullYear();
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, $2, $3, $4, true) AS id`,
      [school, String(year), `${year}-01-01`, `${year}-12-31`],
    );
    const cls = await db.query<{ id: string }>(
      `SELECT public.save_class($1, NULL, $2, 'G09', '9A', NULL, NULL) AS id`,
      [school, y.rows[0]!.id],
    );
    mother = (
      await db.query<{ id: string }>(
        `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
        [school],
      )
    ).rows[0]!.id;
    father = (
      await db.query<{ id: string }>(
        `SELECT public.add_guardian($1, 'Bongani', 'Khumalo', 'father', 'bongani@example.test', NULL, 'en', true, false, false) AS id`,
        [school],
      )
    ).rows[0]!.id;
    const reg = async (first: string, grade: string, guardians: string[], subjects: string[]) =>
      (
        await db.query<{ id: string }>(
          `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', $3, 'school_learner', 'in_person', NULL, $4, $5, $6, true)`,
          [school, first, grade, guardians, guardians[0], subjects],
        )
      ).rows[0]!.id;
    const ayanda = await reg("Ayanda", "G09", [mother, father], ["MATH"]);
    await reg("Lwazi", "G11", [mother], ["PHSC"]);
    await db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
      school,
      [ayanda],
      cls.rows[0]!.id,
    ]);
    const m = await db.query<{ id: string }>(
      `SELECT id FROM public.institution_memberships WHERE user_id = $1`,
      [TEACHER],
    );
    await db.query(`SELECT public.assign_teacher($1, 'MATH', $2, 'lead', NULL, true)`, [
      cls.rows[0]!.id,
      m.rows[0]!.id,
    ]);
  });
  await claim(MPHO);
  await claim(BONGANI);
}, 120_000);

describe("the parent dashboard", () => {
  it("lists each linked child separately, with class, subjects and teachers", async () => {
    const kids = await family(MPHO);
    expect(kids.map((k) => k.learner.first_name)).toEqual(["Ayanda", "Lwazi"]);
    expect(kids[0]).toMatchObject({ relationship: "mother" });
    expect(kids[0]!.schools[0]).toMatchObject({
      name: "Greenridge",
      class_name: "9A",
      subjects: [{ name: "Mathematics", teachers: ["Amina Dlamini"] }],
    });
    expect(kids[1]!.schools[0]!.class_name).toBeNull();
  });

  it("each parent sees only the children linked to them", async () => {
    const kids = await family(BONGANI);
    expect(kids.map((k) => k.learner.first_name)).toEqual(["Ayanda"]);
    expect(kids[0]!.relationship).toBe("father");
    expect(await family(STRANGER)).toEqual([]);
    expect(await family(TEACHER)).toEqual([]);
  });

  it("an archived parent record or a suspended account shows nothing", async () => {
    await as(db, ADMIN, () =>
      db.query(`SELECT public.set_guardian_status($1, 'archived', 'Duplicate record')`, [father]),
    );
    expect(await family(BONGANI)).toEqual([]);
    await as(db, PLATFORM, () =>
      db.query(`SELECT public.admin_set_account_status($1, 'suspended', 'Reported')`, [MPHO]),
    );
    expect(await family(MPHO)).toEqual([]);
  });
});
