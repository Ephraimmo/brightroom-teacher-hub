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

/** Security tests for db/pending/P3-11-learner-profiles.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const TEACHER = "00000000-0000-4000-8000-0000000000a2";
const OTHER_TEACHER = "00000000-0000-4000-8000-0000000000a3";
const PARENT = "00000000-0000-4000-8000-0000000000d1";
const OTHER_PARENT = "00000000-0000-4000-8000-0000000000d2";
const LEARNER = "00000000-0000-4000-8000-0000000000c1";
const STRANGER = "00000000-0000-4000-8000-0000000000e1";

type Profile = {
  view: string;
  date_of_birth: string | null;
  subjects: string[];
  guardians: { name: string; relationship: string }[];
  schools: {
    name: string;
    class: string | null;
    enrolments: unknown[];
    class_history: unknown[];
    taught_by_me: string[];
  }[];
  attendance: unknown[];
};

let db: TestDb;
let ayanda: string;

const profile = (user: string) =>
  as(db, user, () =>
    db.query<{ p: Profile }>(`SELECT public.learner_profile($1) AS p`, [ayanda]),
  ).then((r) => r.rows[0]!.p);

async function claim(user: string) {
  await as(db, user, async () => {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM public.my_guardian_invitations()`,
    );
    await db.query(`SELECT public.claim_guardian_record($1)`, [rows[0]!.id]);
  });
}

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P3-11-learner-profiles.sql"));
  for (const [id, email] of [
    [PLATFORM, "platform@example.test"],
    [ADMIN, "head@greenridge.test"],
    [TEACHER, "amina@greenridge.test"],
    [OTHER_TEACHER, "sibu@greenridge.test"],
    [PARENT, "mpho@example.test"],
    [OTHER_PARENT, "bongani@example.test"],
    [LEARNER, "ayanda@example.test"],
    [STRANGER, "stranger@example.test"],
  ] as const) {
    await addUser(db, id, email);
  }
  await seedRole(db, PLATFORM, "platform_admin");
  const school = await registerSchool(db, PLATFORM, "Greenridge", "head@greenridge.test");
  await acceptInvitations(db, ADMIN);
  await addMember(db, ADMIN, school, "amina@greenridge.test", TEACHER);
  await addMember(db, ADMIN, school, "sibu@greenridge.test", OTHER_TEACHER);
  await as(db, ADMIN, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G09'])`, [school]);
    const year = new Date().getFullYear();
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, $2, $3, $4, true) AS id`,
      [school, String(year), `${year}-01-01`, `${year}-12-31`],
    );
    const cls = await db.query<{ id: string }>(
      `SELECT public.save_class($1, NULL, $2, 'G09', '9A', NULL, NULL) AS id`,
      [school, y.rows[0]!.id],
    );
    const mother = await db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [school],
    );
    const father = await db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Bongani', 'Khumalo', 'father', 'bongani@example.test', NULL, 'en', true, false, false) AS id`,
      [school],
    );
    const l = await db.query<{ id: string }>(
      `SELECT id FROM public.register_learner($1, 'Ayanda', 'Khumalo', NULL, '2012-04-04', 'G09', 'school_learner', 'in_person', 'zu', $2, $3, ARRAY['MATH','NS'], true)`,
      [school, [mother.rows[0]!.id, father.rows[0]!.id], mother.rows[0]!.id],
    );
    ayanda = l.rows[0]!.id;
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
  await claim(PARENT);
  await claim(OTHER_PARENT);
  await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [LEARNER, ayanda]);
}, 120_000);

describe("one profile, shaped by who's asking", () => {
  it("the school admin sees everything at the school", async () => {
    const p = await profile(ADMIN);
    expect(p.view).toBe("school");
    expect(p.date_of_birth).toBe("2012-04-04");
    expect(p.guardians.map((g) => g.name)).toEqual(["Mpho Khumalo", "Bongani Khumalo"]);
    expect(p.schools[0]).toMatchObject({ name: "Greenridge", class: "9A" });
    expect(p.schools[0]!.enrolments).toHaveLength(1);
    expect([...p.subjects].sort()).toEqual(["Mathematics", "Natural Sciences"]);
    expect(p.attendance).toEqual([]);
  });

  it("a teacher sees the learner they teach, without date of birth or parents", async () => {
    const p = await profile(TEACHER);
    expect(p.view).toBe("teacher");
    expect(p.date_of_birth).toBeNull();
    expect(p.guardians).toEqual([]);
    expect(p.schools[0]).toMatchObject({
      class: "9A",
      enrolments: [],
      class_history: [],
      taught_by_me: ["Mathematics"],
    });
  });

  it("a parent sees their child and only their own link", async () => {
    const p = await profile(PARENT);
    expect(p.view).toBe("parent");
    expect(p.guardians).toEqual([
      expect.objectContaining({ name: "Mpho Khumalo", relationship: "mother" }),
    ]);
    expect(p.schools[0]!.class_history).toHaveLength(1);
  });

  it("the learner sees themself, without parents", async () => {
    const p = await profile(LEARNER);
    expect(p.view).toBe("self");
    expect(p.guardians).toEqual([]);
    const mine = await as(db, LEARNER, () =>
      db.query<{ id: string }>(`SELECT public.my_learner_id() AS id`),
    );
    expect(mine.rows[0]!.id).toBe(ayanda);
  });

  it("anyone else gets 'not found'", async () => {
    for (const user of [OTHER_TEACHER, STRANGER]) {
      expect(await errorCode(profile(user))).toBe("LBR03");
    }
  });
});
