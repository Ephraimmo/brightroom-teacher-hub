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

/** Security tests for db/pending/P3-07-learner-import.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";

let db: TestDb;
let schoolA: string;
let schoolB: string;

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P3-07-learner-import.sql"));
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
}, 90_000);

const row = (line: number, first: string, extra: Record<string, unknown> = {}) => ({
  line,
  first_name: first,
  last_name: "Khumalo",
  preferred_name: null,
  date_of_birth: "2016-03-14",
  grade_code: "G04",
  subject_codes: ["MATH", "HL"],
  category: "school_learner",
  learning_mode: "in_person",
  home_language: "zu",
  guardian: {
    first_name: "Mpho",
    last_name: "Khumalo",
    relationship: "mother",
    email: "mpho@example.test",
    phone: null,
  },
  ...extra,
});

const start = (user: string, school: string, total: number, rejected: number[] = []) =>
  as(db, user, () =>
    db.query<{ id: string }>(`SELECT public.start_learner_import($1, 'term1.csv', $2, $3) AS id`, [
      school,
      total,
      rejected,
    ]),
  ).then((r) => r.rows[0]!.id);

type Result = {
  line: number;
  status: string;
  learner_number: string | null;
  link_code: string | null;
  error_code: string | null;
  error_hint: string | null;
};
const send = (user: string, importId: string, rows: unknown[], codes = false) =>
  as(db, user, () =>
    db.query<Result>(`SELECT * FROM public.import_learner_rows($1, $2::jsonb, $3)`, [
      importId,
      JSON.stringify(rows),
      codes,
    ]),
  ).then((r) => r.rows);

describe("importing learners", () => {
  it("imports good rows, rejects bad ones on their own, and shares one parent record", async () => {
    const id = await start(ADMIN_A, schoolA, 5, [4]);
    const results = await send(ADMIN_A, id, [
      row(2, "Ayanda"),
      row(3, "Lwazi", { date_of_birth: "2015-01-01" }),
      row(5, "Thabo", { grade_code: "G12" }),
      row(6, "Ayanda"),
    ]);
    expect(results.map((r) => [r.line, r.status, r.error_code])).toEqual([
      [2, "created", null],
      [3, "created", null],
      [5, "failed", "LBR72"],
      [6, "failed", "LBR71"],
    ]);
    expect(results[0]!.learner_number).toMatch(/^LB\d{2}-\d{6}-\d$/);
    const parents = await db.query(`SELECT count(*)::int AS n FROM public.guardians`);
    expect(parents.rows[0]).toEqual({ n: 1 });
    const learners = await as(db, ADMIN_A, () =>
      db.query(`SELECT first_name, guardian_count FROM public.school_learners($1)`, [schoolA]),
    );
    expect(learners.rows).toHaveLength(2);
  });

  it("records the import and its report, including lines the browser rejected", async () => {
    const id = await start(ADMIN_A, schoolA, 3, [3]);
    await send(ADMIN_A, id, [row(2, "Ayanda"), row(4, "Sipho", { guardian: null })]);
    const imports = await as(db, ADMIN_A, () =>
      db.query(`SELECT * FROM public.school_learner_imports($1)`, [schoolA]),
    );
    expect(imports.rows).toEqual([
      expect.objectContaining({
        file_name: "term1.csv",
        total_rows: 3,
        created_count: 1,
        failed_count: 2,
        created_by_email: "head@school-a.test",
      }),
    ]);
    expect((imports.rows[0] as { finished_at: unknown }).finished_at).not.toBeNull();
    const report = await as(db, ADMIN_A, () =>
      db.query<Result & { first_name: string | null }>(
        `SELECT * FROM public.learner_import_report($1)`,
        [id],
      ),
    );
    expect(report.rows.map((r) => [r.line, r.status, r.error_code, r.first_name])).toEqual([
      [2, "created", null, "Ayanda"],
      [3, "failed", "LBR79", null],
      [4, "failed", "LBR74", null],
    ]);
    const audit = await db.query<{ action: string }>(
      `SELECT action FROM public.audit_log WHERE action LIKE 'learner.import%' ORDER BY id`,
    );
    expect(audit.rows.map((a) => a.action)).toEqual([
      "learner.import_start",
      "learner.import_batch",
    ]);
  });

  it("can make a link code for each new learner, shown only in the results", async () => {
    const id = await start(ADMIN_A, schoolA, 1);
    const [r] = await send(ADMIN_A, id, [row(2, "Ayanda")], true);
    expect(r!.link_code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    const stored = JSON.stringify(
      (await db.query(`SELECT * FROM public.learner_import_rows`)).rows,
    );
    expect(stored).not.toContain(r!.link_code!);
  });

  it("matches parents by mobile when there's no email, and needs a name to add one", async () => {
    await as(db, ADMIN_A, () =>
      db.query(
        `SELECT public.add_guardian($1, 'Bongani', 'Khumalo', 'father', NULL, '+27821234567', 'en', false, true, false)`,
        [schoolA],
      ),
    );
    const id = await start(ADMIN_A, schoolA, 2);
    const results = await send(ADMIN_A, id, [
      row(2, "Ayanda", { guardian: { phone: "+27821234567" } }),
      row(3, "Lwazi", { guardian: { email: "new@example.test" } }),
    ]);
    expect(results.map((r) => [r.status, r.error_code, r.error_hint])).toEqual([
      ["created", null, null],
      ["failed", "LBR74", "guardian"],
    ]);
  });

  it("a retried batch doesn't import a line twice", async () => {
    const id = await start(ADMIN_A, schoolA, 2);
    await send(ADMIN_A, id, [row(2, "Ayanda")]);
    const again = await send(ADMIN_A, id, [
      row(2, "Ayanda"),
      row(3, "Lwazi", { date_of_birth: "2015-01-01" }),
    ]);
    expect(again.map((r) => r.line)).toEqual([3]);
  });

  it("only the school's admins can import or read imports", async () => {
    expect(await errorCode(start(ADMIN_B, schoolA, 1))).toBe("42501");
    const id = await start(ADMIN_A, schoolA, 1);
    expect(await errorCode(send(ADMIN_B, id, [row(2, "Ayanda")]))).toBe("LBR76");
    expect(
      await errorCode(
        as(db, ADMIN_B, () => db.query(`SELECT * FROM public.learner_import_report($1)`, [id])),
      ),
    ).toBe("LBR03");
    const direct = await as(db, ADMIN_B, () => db.query(`SELECT * FROM public.learner_imports`));
    expect(direct.rows).toHaveLength(0);
  });

  it("refuses imports that are too big and batches over 100 rows", async () => {
    expect(await errorCode(start(ADMIN_A, schoolA, 1001))).toBe("LBR76");
    const id = await start(ADMIN_A, schoolA, 200);
    const rows = Array.from({ length: 101 }, (_, i) => row(i + 2, `L${i}`));
    expect(await errorCode(send(ADMIN_A, id, rows))).toBe("LBR76");
  });
});
