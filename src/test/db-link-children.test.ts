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

/** Security tests for db/pending/P3-06-link-children.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const PARENT = "00000000-0000-4000-8000-0000000000d1";
const STRANGER = "00000000-0000-4000-8000-0000000000d2";

let db: TestDb;
let schoolA: string;
let schoolB: string;

async function registerChild(admin: string, school: string, first: string, guardian: string) {
  const { rows } = await as(db, admin, () =>
    db.query<{ id: string }>(
      `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2015-04-04', 'G05', 'school_learner', 'in_person', NULL, $3, $4, ARRAY['MATH'], true)`,
      [school, first, [guardian], guardian],
    ),
  );
  return rows[0]!.id;
}

async function guardianRecord(admin: string, school: string, email: string) {
  const { rows } = await as(db, admin, () =>
    db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Bongani', 'Khumalo', 'father', $2, NULL, 'en', true, false, false) AS id`,
      [school, email],
    ),
  );
  return rows[0]!.id;
}

let ayanda: string;
let lwazi: string;
let thabo: string;

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P3-06-link-children.sql"));
  await addUser(db, PLATFORM, "platform@example.test");
  await addUser(db, ADMIN_A, "head@school-a.test");
  await addUser(db, ADMIN_B, "head@school-b.test");
  await addUser(db, PARENT, "mpho@example.test", "Mpho Grace Khumalo");
  await addUser(db, STRANGER, "stranger@example.test");
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Sunrise Primary", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside Primary", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  for (const [admin, school] of [
    [ADMIN_A, schoolA],
    [ADMIN_B, schoolB],
  ] as const) {
    await as(db, admin, () =>
      db.query(`SELECT public.set_institution_grades($1, ARRAY['G05'])`, [school]),
    );
  }
  // Each child is registered with the other parent (Bongani) as their guardian.
  const fatherA = await guardianRecord(ADMIN_A, schoolA, "bongani@example.test");
  const fatherB = await guardianRecord(ADMIN_B, schoolB, "bongani@example.test");
  ayanda = await registerChild(ADMIN_A, schoolA, "Ayanda", fatherA);
  lwazi = await registerChild(ADMIN_A, schoolA, "Lwazi", fatherA);
  thabo = await registerChild(ADMIN_B, schoolB, "Thabo", fatherB);
}, 90_000);

const issue = (admin: string, learner: string, school: string) =>
  as(db, admin, () =>
    db.query<{ code: string; expires_at: string }>(`SELECT * FROM public.issue_link_code($1, $2)`, [
      learner,
      school,
    ]),
  ).then((r) => r.rows[0]!);

const link = (user: string, code: string, relationship = "mother") =>
  as(db, user, () =>
    db.query<{ status: string; learner_first_name: string; institution_name: string }>(
      `SELECT * FROM public.link_child_with_code($1, $2)`,
      [code, relationship],
    ),
  ).then((r) => r.rows[0]!);

const children = (user: string) =>
  as(db, user, () =>
    db.query<{ first_name: string; relationship: string; institution_name: string }>(
      `SELECT * FROM public.my_children()`,
    ),
  ).then((r) => r.rows.map((c) => c.first_name).sort());

describe("link codes", () => {
  it("look like XXXX-XXXX, expire in 14 days, and are stored only as a hash", async () => {
    const { code, expires_at } = await issue(ADMIN_A, ayanda, schoolA);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    const days = (Date.parse(expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(14.1);
    const stored = JSON.stringify((await db.query(`SELECT * FROM public.learner_link_codes`)).rows);
    expect(stored).not.toContain(code);
    expect(stored).not.toContain(code.replace("-", ""));
    const audit = JSON.stringify((await db.query(`SELECT * FROM public.audit_log`)).rows);
    expect(audit).not.toContain(code.replace("-", ""));
  });

  it("only the learner's school can issue one, and only for enrolled learners", async () => {
    // Other schools and parents get "not found", so they learn nothing about the learner.
    expect(await errorCode(issue(ADMIN_B, ayanda, schoolA))).toBe("LBR03");
    expect(await errorCode(issue(ADMIN_B, ayanda, schoolB))).toBe("LBR03");
    expect(await errorCode(issue(PARENT, ayanda, schoolA))).toBe("LBR03");
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_learner_enrolment($1, $2, false, 'Left the school')`, [
        ayanda,
        schoolA,
      ]),
    );
    expect(await errorCode(issue(ADMIN_A, ayanda, schoolA))).toBe("LBR80");
  });

  it("nobody reads the code tables directly", async () => {
    await issue(ADMIN_A, ayanda, schoolA);
    for (const user of [ADMIN_A, PARENT]) {
      expect(
        await errorCode(as(db, user, () => db.query(`SELECT * FROM public.learner_link_codes`))),
      ).toBe("42501");
    }
  });
});

describe("a parent linking their children", () => {
  it("links three children at two schools to one account; each stays separate", async () => {
    const a = await issue(ADMIN_A, ayanda, schoolA);
    const l = await issue(ADMIN_A, lwazi, schoolA);
    const t = await issue(ADMIN_B, thabo, schoolB);
    expect(await link(PARENT, a.code.toLowerCase())).toMatchObject({
      status: "linked",
      learner_first_name: "Ayanda",
      institution_name: "Sunrise Primary",
    });
    expect((await link(PARENT, l.code.replace("-", " "), "mother")).status).toBe("linked");
    expect((await link(PARENT, t.code, "grandparent")).status).toBe("linked");
    expect(await children(PARENT)).toEqual(["Ayanda", "Lwazi", "Thabo"]);
    const rows = await as(db, PARENT, () =>
      db.query<{ first_name: string; relationship: string }>(
        `SELECT first_name, relationship FROM public.my_children() ORDER BY first_name`,
      ),
    );
    expect(rows.rows.find((r) => r.first_name === "Thabo")?.relationship).toBe("grandparent");
    // One parent record per school, made from the profile, and the parent role follows.
    const records = await as(db, PARENT, () =>
      db.query(`SELECT first_name, last_name FROM public.guardians ORDER BY institution_id`),
    );
    expect(records.rows).toEqual([
      { first_name: "Mpho Grace", last_name: "Khumalo" },
      { first_name: "Mpho Grace", last_name: "Khumalo" },
    ]);
    const roles = await as(db, PARENT, () =>
      db.query<{ r: string }>(`SELECT r FROM public.my_roles() r`),
    );
    expect(roles.rows.map((r) => r.r)).toEqual(["parent"]);
  });

  it("the school sees the link and how it was made", async () => {
    const a = await issue(ADMIN_A, ayanda, schoolA);
    await link(PARENT, a.code);
    const d = await as(db, ADMIN_A, () =>
      db.query<{
        d: {
          guardians: { first_name: string; linked_via: string; relationship: string }[];
          history: { action: string }[];
        };
      }>(`SELECT public.learner_detail($1, $2) AS d`, [ayanda, schoolA]),
    );
    expect(d.rows[0]!.d.guardians).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          first_name: "Mpho Grace",
          linked_via: "code",
          relationship: "mother",
        }),
      ]),
    );
    expect(d.rows[0]!.d.history[0]!.action).toBe("learner.parent_link");
  });

  it("a code works once, only the newest works, and a cancelled one doesn't", async () => {
    const first = await issue(ADMIN_A, ayanda, schoolA);
    const second = await issue(ADMIN_A, ayanda, schoolA);
    expect((await link(PARENT, first.code)).status).toBe("invalid");
    expect((await link(PARENT, second.code)).status).toBe("linked");
    expect((await link(STRANGER, second.code)).status).toBe("invalid");

    const third = await issue(ADMIN_A, lwazi, schoolA);
    const open = await as(db, ADMIN_A, () =>
      db.query<{ id: string }>(`SELECT id FROM public.learner_open_link_code($1, $2)`, [
        lwazi,
        schoolA,
      ]),
    );
    await as(db, ADMIN_A, () => db.query(`SELECT public.revoke_link_code($1)`, [open.rows[0]!.id]));
    expect((await link(PARENT, third.code)).status).toBe("invalid");
  });

  it("an expired code doesn't work", async () => {
    const { code } = await issue(ADMIN_A, ayanda, schoolA);
    await db.query(`UPDATE public.learner_link_codes SET expires_at = now() - interval '1 minute'`);
    expect((await link(PARENT, code)).status).toBe("invalid");
  });

  it("reports a child already linked, without using up the code", async () => {
    const a = await issue(ADMIN_A, ayanda, schoolA);
    await link(PARENT, a.code);
    const again = await issue(ADMIN_A, ayanda, schoolA);
    expect((await link(PARENT, again.code)).status).toBe("already_linked");
    const open = await as(db, ADMIN_A, () =>
      db.query(`SELECT * FROM public.learner_open_link_code($1, $2)`, [ayanda, schoolA]),
    );
    expect(open.rows).toHaveLength(1);
  });

  it("locks out after five wrong codes in an hour, even for a right one", async () => {
    const { code } = await issue(ADMIN_A, ayanda, schoolA);
    for (let i = 0; i < 5; i += 1) expect((await link(PARENT, "WRNG-CODE")).status).toBe("invalid");
    expect((await link(PARENT, code)).status).toBe("locked");
    await db.query(
      `UPDATE public.link_code_attempts SET attempted_at = now() - interval '2 hours'`,
    );
    expect((await link(PARENT, code)).status).toBe("linked");
  });

  it("needs a confirmed email and a relationship", async () => {
    const { code } = await issue(ADMIN_A, ayanda, schoolA);
    await db.query(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1`, [PARENT]);
    expect(await errorCode(link(PARENT, code))).toBe("LBR82");
    await db.query(`UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1`, [PARENT]);
    expect(
      await errorCode(
        as(db, PARENT, () =>
          db.query(`SELECT * FROM public.link_child_with_code($1, NULL)`, [code]),
        ),
      ),
    ).toBe("LBR60");
  });

  it("claims the school's existing record when the email matches", async () => {
    const existing = await guardianRecord(ADMIN_A, schoolA, "mpho@example.test");
    const { code } = await issue(ADMIN_A, ayanda, schoolA);
    await link(PARENT, code);
    const records = await as(db, PARENT, () =>
      db.query<{ id: string }>(`SELECT id FROM public.guardians`),
    );
    expect(records.rows).toEqual([{ id: existing }]);
  });
});
