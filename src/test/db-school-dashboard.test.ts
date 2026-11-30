// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";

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

/** Security and correctness tests for db/pending/P4-02-school-dashboard.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const TEACHER_A = "00000000-0000-4000-8000-0000000000a2";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";

interface SchoolSummary {
  academic_year: string | null;
  learners: Record<string, number>;
  grades: { grade_code: string; label: string; learners: number; classes: number }[];
  staff: Record<string, number>;
  invitations: { open: number; expiring_soon: number };
  classes: Record<string, number>;
  parents: { records: number; with_account: number };
  subjects_offered: number;
  activity: { last_7_days: number; last_change_at: string | null };
}

let db: TestDb;
let schoolA: string;
let schoolB: string;
const year = String(new Date().getFullYear());

const summary = (userId: string | null, school = () => schoolA, aal: "aal1" | "aal2" = "aal2") =>
  as(
    db,
    userId,
    () =>
      db.query<{ s: SchoolSummary }>(`SELECT public.school_dashboard_summary($1) AS s`, [school()]),
    { aal },
  ).then((r) => r.rows[0]!.s);

async function addGuardian(admin: string, school: string, first: string, email: string) {
  const { rows } = await as(db, admin, () =>
    db.query<{ id: string }>(
      `SELECT public.add_guardian($1, $2, 'Khumalo', 'mother', $3, NULL, 'en', true, false, false) AS id`,
      [school, first, email],
    ),
  );
  return rows[0]!.id;
}

async function register(
  admin: string,
  school: string,
  first: string,
  grade: string,
  guardian: string,
  subjects: string[] = [],
) {
  const { rows } = await as(db, admin, () =>
    db.query<{ id: string }>(
      `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', $3, 'school_learner', 'in_person', NULL, $4, $5, $6, true)`,
      [school, first, grade, [guardian], guardian, subjects],
    ),
  );
  return rows[0]!.id;
}

async function saveClass(yearId: string, grade: string, name: string, capacity: number | null) {
  const { rows } = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(`SELECT public.save_class($1, NULL, $2, $3, $4, $5, NULL) AS id`, [
      schoolA,
      yearId,
      grade,
      name,
      capacity,
    ]),
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P4-02-school-dashboard.sql"));
  await addUser(db, PLATFORM, "platform@example.test");
  await addUser(db, ADMIN_A, "head@school-a.test", "Lerato Mokoena");
  await addUser(db, TEACHER_A, "teacher@school-a.test", "Amina Dlamini");
  await addUser(db, ADMIN_B, "head@school-b.test", "Nomsa Zulu");
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Sunrise High", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside High", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await addMember(db, ADMIN_A, schoolA, "teacher@school-a.test", TEACHER_A);
  await as(db, ADMIN_A, () =>
    db.query(`SELECT public.create_invitation($1, 'late@school-a.test', 'teacher')`, [schoolA]),
  );

  // School A: grades 8 and 9, Mathematics offered, three classes this year.
  const yearId = await as(db, ADMIN_A, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G08','G09'])`, [schoolA]);
    await db.query(`SELECT public.set_subject_offering($1, 'MATH', ARRAY['G08','G09'])`, [schoolA]);
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, $2, $3, $4, true) AS id`,
      [schoolA, year, `${year}-01-10`, `${year}-12-10`],
    );
    return y.rows[0]!.id;
  });
  const nineA = await saveClass(yearId, "G09", "9A", 1);
  await saveClass(yearId, "G09", "9B", null);
  await saveClass(yearId, "G08", "8A", null);
  await as(db, ADMIN_A, () =>
    db.query(`SELECT public.set_class_subjects($1, ARRAY['MATH'])`, [nineA]),
  );

  // Learners: Ayanda (9A, Mathematics), Lwazi (no class), Thabo (whose only
  // parent record gets archived), and Zola, who leaves.
  const mother = await addGuardian(ADMIN_A, schoolA, "Mpho", "mpho@example.test");
  const father = await addGuardian(ADMIN_A, schoolA, "Sipho", "sipho@example.test");
  const ayanda = await register(ADMIN_A, schoolA, "Ayanda", "G09", mother, ["MATH"]);
  await register(ADMIN_A, schoolA, "Lwazi", "G09", mother);
  await register(ADMIN_A, schoolA, "Thabo", "G08", father);
  const zola = await register(ADMIN_A, schoolA, "Zola", "G09", mother);
  await as(db, ADMIN_A, async () => {
    await db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
      schoolA,
      [ayanda],
      nineA,
    ]);
    await db.query(`SELECT public.set_guardian_status($1, 'archived', 'Duplicate record')`, [
      father,
    ]);
    await db.query(`SELECT public.set_learner_enrolment($1, $2, false, 'Moved away')`, [
      zola,
      schoolA,
    ]);
  });

  // School B has its own learner, which must never show up in school A's numbers.
  await as(db, ADMIN_B, () =>
    db.query(`SELECT public.set_institution_grades($1, ARRAY['G09'])`, [schoolB]),
  );
  const other = await addGuardian(ADMIN_B, schoolB, "Nandi", "nandi@example.test");
  await register(ADMIN_B, schoolB, "Busi", "G09", other);
}, 120_000);

describe("school_dashboard_summary()", () => {
  it("counts the school's learners from real records", async () => {
    const s = await summary(ADMIN_A);
    expect(s.academic_year).toBe(year);
    expect(s.learners).toEqual({
      enrolled: 3,
      new_last_30_days: 3,
      not_in_class: 2,
      without_parent: 1,
      without_subjects: 2,
      with_login: 0,
      left_last_30_days: 1,
    });
    expect(s.grades).toEqual([
      { grade_code: "G08", label: "Grade 8", learners: 1, classes: 1 },
      { grade_code: "G09", label: "Grade 9", learners: 2, classes: 2 },
    ]);
  });

  it("counts staff, invitations, classes, parents, subjects and activity", async () => {
    const s = await summary(ADMIN_A);
    expect(s.staff).toEqual({ teachers: 1, admins: 1, suspended: 0, admins_without_mfa: 1 });
    expect(s.invitations).toEqual({ open: 1, expiring_soon: 0 });
    expect(s.classes).toEqual({ active: 3, without_subjects: 2, full: 1, learners_placed: 1 });
    expect(s.parents).toEqual({ records: 1, with_account: 0 });
    expect(s.subjects_offered).toBe(1);
    expect(s.activity.last_7_days).toBeGreaterThan(0);
    expect(s.activity.last_change_at).not.toBeNull();
  });

  it("only counts the school asked about", async () => {
    const b = await summary(ADMIN_B, () => schoolB);
    expect(b.learners["enrolled"]).toBe(1);
    expect(b.classes["active"]).toBe(0);
    expect(b.staff["teachers"]).toBe(0);
    expect(b.academic_year).toBeNull();
  });

  it("returns no names, emails or other personal details", async () => {
    const text = JSON.stringify(await summary(ADMIN_A));
    expect(text).not.toContain("@");
    for (const name of ["Ayanda", "Lwazi", "Thabo", "Khumalo", "Mpho", "Amina", "Lerato"]) {
      expect(text).not.toContain(name);
    }
  });

  it("is only for that school's admins (after two-step sign-in) and platform admins", async () => {
    expect((await summary(PLATFORM)).learners["enrolled"]).toBe(3);
    expect(await errorCode(summary(ADMIN_B))).toBe("42501");
    expect(await errorCode(summary(ADMIN_A, () => schoolB))).toBe("42501");
    expect(await errorCode(summary(TEACHER_A))).toBe("42501");
    expect(await errorCode(summary(ADMIN_A, () => schoolA, "aal1"))).toBe("42501");
    expect(await errorCode(summary(null))).toBe("42501");
  });
});
