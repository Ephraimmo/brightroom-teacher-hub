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

/** Security and correctness tests for db/pending/P4-01-platform-dashboard.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const PLATFORM_2 = "00000000-0000-4000-8000-000000000002";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const TEACHER_A = "00000000-0000-4000-8000-0000000000a2";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const SUSPENDED = "00000000-0000-4000-8000-0000000000c1";
const NEWBIE = "00000000-0000-4000-8000-0000000000d1";

interface Summary {
  generated_at: string;
  accounts: Record<string, number>;
  roles: Record<string, number>;
  security: { privileged: number; privileged_without_mfa: number };
  schools: Record<string, number>;
  invitations: { open: number; expiring_soon: number };
  learners: Record<string, number>;
  classes: number;
  activity: { last_24_hours: number; last_7_days: number; last_change_at: string | null };
  institutions: {
    name: string;
    status: string;
    staff: number;
    learners: number;
    classes: number;
  }[];
}

let db: TestDb;
let schoolA: string;
let schoolB: string;

const summary = (userId: string | null, aal: "aal1" | "aal2" = "aal2") =>
  as(db, userId, () => db.query<{ s: Summary }>(`SELECT public.admin_platform_summary() AS s`), {
    aal,
  }).then((r) => r.rows[0]!.s);

beforeAll(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P4-01-platform-dashboard.sql"));
  await addUser(db, PLATFORM, "platform@example.test", "Thandi Nkosi");
  await addUser(db, PLATFORM_2, "platform2@example.test", "Sipho Dube");
  await addUser(db, ADMIN_A, "head@school-a.test", "Lerato Mokoena");
  await addUser(db, TEACHER_A, "teacher@school-a.test", "Amina Dlamini");
  await addUser(db, ADMIN_B, "head@school-b.test", "Nomsa Zulu");
  await addUser(db, SUSPENDED, "suspended@example.test", "Karabo Smith");
  await addUser(db, NEWBIE, "new@example.test", "Kagiso Molefe");
  await seedRole(db, PLATFORM, "platform_admin");
  await seedRole(db, PLATFORM_2, "platform_admin");
  await seedRole(db, SUSPENDED, "teacher");
  // Only the first platform admin has an authenticator app.
  await db.query(`INSERT INTO auth.mfa_factors (user_id) VALUES ($1)`, [PLATFORM]);
  // One account signed up long ago.
  await db.query(
    `UPDATE public.profiles SET created_at = now() - interval '60 days' WHERE id = $1`,
    [PLATFORM],
  );

  schoolA = await registerSchool(db, PLATFORM, "Sunrise Primary", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside Primary", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await addMember(db, ADMIN_A, schoolA, "teacher@school-a.test", TEACHER_A);
  // An invitation nobody has accepted yet, about to expire.
  await as(db, ADMIN_A, () =>
    db.query(`SELECT public.create_invitation($1, 'late@school-a.test', 'teacher')`, [schoolA]),
  );
  await db.query(
    `UPDATE public.invitations SET expires_at = now() + interval '1 day' WHERE email = 'late@school-a.test'`,
  );

  // Two learners and a class at school A.
  await as(db, ADMIN_A, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G04'])`, [schoolA]);
    const year = new Date().getFullYear();
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, $2, $3, $4, true) AS id`,
      [schoolA, String(year), `${year}-01-10`, `${year}-12-10`],
    );
    await db.query(`SELECT public.save_class($1, NULL, $2, 'G04', '4A', NULL, NULL)`, [
      schoolA,
      y.rows[0]!.id,
    ]);
    const g = await db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [schoolA],
    );
    const guardian = g.rows[0]!.id;
    for (const first of ["Ayanda", "Lwazi"]) {
      await db.query(
        `SELECT public.register_learner($1, $2, 'Khumalo', NULL, '2016-04-04', 'G04', 'school_learner', 'in_person', NULL, $3, $4, ARRAY[]::text[], true)`,
        [schoolA, first, [guardian], guardian],
      );
    }
  });

  // School B is suspended (its admin loses their school role), and one account is suspended.
  await as(db, PLATFORM, async () => {
    await db.query(
      `SELECT public.admin_set_institution_status($1, 'suspended', 'Unpaid licence')`,
      [schoolB],
    );
    await db.query(`SELECT public.admin_set_account_status($1, 'suspended', 'Investigation')`, [
      SUSPENDED,
    ]);
  });
}, 120_000);

describe("admin_platform_summary()", () => {
  it("counts accounts, roles and two-step sign-in coverage from real records", async () => {
    const s = await summary(PLATFORM);
    expect(s.accounts).toEqual({
      total: 7,
      active: 6,
      suspended: 1,
      deactivated: 0,
      new_last_30_days: 6,
      // The new sign-up, and the admin of the suspended school.
      without_role: 2,
    });
    // The suspended account's teacher role and the suspended school's admin don't count.
    expect(s.roles).toEqual({
      platform_admin: 2,
      school_admin: 1,
      teacher: 1,
      parent: 0,
      learner: 0,
    });
    expect(s.security).toEqual({ privileged: 3, privileged_without_mfa: 2 });
  });

  it("counts schools, invitations, learners, classes and activity", async () => {
    const s = await summary(PLATFORM);
    expect(s.schools).toEqual({
      total: 2,
      pending: 0,
      active: 1,
      suspended: 1,
      closed: 0,
      new_last_30_days: 2,
    });
    expect(s.invitations).toEqual({ open: 1, expiring_soon: 1 });
    expect(s.learners).toEqual({ total: 2, enrolled: 2, with_login: 0, without_parent: 0 });
    expect(s.classes).toBe(1);
    expect(s.activity.last_24_hours).toBeGreaterThan(0);
    expect(s.activity.last_7_days).toBeGreaterThanOrEqual(s.activity.last_24_hours);
    expect(s.activity.last_change_at).not.toBeNull();
  });

  it("lists every school with its own numbers, by name", async () => {
    const s = await summary(PLATFORM);
    expect(
      s.institutions.map(({ name, status, staff, learners, classes }) => ({
        name,
        status,
        staff,
        learners,
        classes,
      })),
    ).toEqual([
      { name: "Riverside Primary", status: "suspended", staff: 1, learners: 0, classes: 0 },
      { name: "Sunrise Primary", status: "active", staff: 2, learners: 2, classes: 1 },
    ]);
  });

  it("returns no names, emails or other personal details", async () => {
    const text = JSON.stringify(await summary(PLATFORM));
    expect(text).not.toContain("@");
    for (const name of ["Thandi", "Lerato", "Amina", "Ayanda", "Lwazi", "Khumalo", "Mpho"]) {
      expect(text).not.toContain(name);
    }
  });

  it("is only for platform admins who passed two-step sign-in", async () => {
    expect(await errorCode(summary(PLATFORM, "aal1"))).toBe("42501");
    expect(await errorCode(summary(ADMIN_A))).toBe("42501");
    expect(await errorCode(summary(TEACHER_A))).toBe("42501");
    expect(await errorCode(summary(NEWBIE))).toBe("42501");
    expect(await errorCode(summary(null))).toBe("42501");
  });

  it("stops working for a platform admin whose account is suspended", async () => {
    expect((await summary(PLATFORM_2)).roles["platform_admin"]).toBe(2);
    await as(db, PLATFORM, () =>
      db.query(`SELECT public.admin_set_account_status($1, 'suspended', 'Left the company')`, [
        PLATFORM_2,
      ]),
    );
    expect(await errorCode(summary(PLATFORM_2))).toBe("42501");
    const s = await summary(PLATFORM);
    expect(s.roles["platform_admin"]).toBe(1);
    expect(s.security).toEqual({ privileged: 2, privileged_without_mfa: 1 });
  });
});
