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

/** Security tests for db/pending/P5-01-resource-library.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const AMINA = "00000000-0000-4000-8000-0000000000a2";
const SIBU = "00000000-0000-4000-8000-0000000000a3";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const AYANDA = "00000000-0000-4000-8000-0000000000c1";
const LWAZI = "00000000-0000-4000-8000-0000000000c2";

let db: TestDb;
let schoolA: string;
let schoolB: string;

interface Draft {
  id?: string | null;
  title?: string;
  kind?: string;
  grade?: string;
  subject?: string;
  topic?: string | null;
  url?: string | null;
  audience?: "staff" | "learners";
  folder?: string | null;
  school?: string;
}

const save = (user: string, d: Draft = {}) =>
  as(db, user, () =>
    db.query<{ id: string }>(
      `SELECT public.save_resource($1, $2, $3, 'A short description', $4, $5, $6, $7, $8, $9, $10) AS id`,
      [
        d.school ?? schoolA,
        d.id ?? null,
        d.title ?? "Quadratic functions notes",
        d.kind ?? "notes",
        d.grade ?? "G09",
        d.subject ?? "MATH",
        d.topic === undefined ? "Functions" : d.topic,
        d.url === undefined ? "https://example.test/notes.pdf" : d.url,
        d.audience ?? "learners",
        d.folder ?? null,
      ],
    ),
  ).then((r) => r.rows[0]!.id);

const folder = (user: string, name: string, grade: string | null, subject: string | null) =>
  as(db, user, () =>
    db.query<{ id: string }>(`SELECT public.save_resource_folder($1, NULL, $2, $3, $4) AS id`, [
      schoolA,
      name,
      grade,
      subject,
    ]),
  ).then((r) => r.rows[0]!.id);

const library = (user: string, extra: { query?: string; archived?: boolean } = {}) =>
  as(db, user, () =>
    db.query<{ title: string; can_edit: boolean; owner_name: string }>(
      `SELECT title, can_edit, owner_name FROM public.school_resources($1, $2, NULL, NULL, NULL, $3)`,
      [schoolA, extra.query ?? null, extra.archived ?? false],
    ),
  ).then((r) => r.rows);

const mine = (user: string, query: string | null = null) =>
  as(db, user, () =>
    db.query<{ title: string; subject_code: string }>(
      `SELECT title, subject_code FROM public.my_resources($1)`,
      [query],
    ),
  ).then((r) => r.rows.map((x) => x.title).sort());

const hint = async (p: Promise<unknown>) => {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as { code?: string; hint?: string };
    return `${err.code}:${err.hint ?? ""}`;
  }
};

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P5-01-resource-library.sql"));
  for (const [id, email, name] of [
    [PLATFORM, "platform@example.test", "Thandi Nkosi"],
    [ADMIN_A, "head@school-a.test", "Lerato Mokoena"],
    [AMINA, "amina@school-a.test", "Amina Dlamini"],
    [SIBU, "sibu@school-a.test", "Sibusiso Ndlovu"],
    [ADMIN_B, "head@school-b.test", "Nomsa Zulu"],
    [AYANDA, "ayanda@example.test", "Ayanda Khumalo"],
    [LWAZI, "lwazi@example.test", "Lwazi Khumalo"],
  ] as const) {
    await addUser(db, id, email, name);
  }
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Greenridge", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await addMember(db, ADMIN_A, schoolA, "amina@school-a.test", AMINA);
  await addMember(db, ADMIN_A, schoolA, "sibu@school-a.test", SIBU);
  const membership = async (user: string) =>
    (
      await db.query<{ id: string }>(
        `SELECT id FROM public.institution_memberships WHERE user_id = $1 AND institution_id = $2`,
        [user, schoolA],
      )
    ).rows[0]!.id;
  const amina = await membership(AMINA);
  const sibu = await membership(SIBU);

  await as(db, ADMIN_A, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G09','G10'])`, [schoolA]);
    const year = new Date().getFullYear();
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, $2, $3, $4, true) AS id`,
      [schoolA, String(year), `${year}-01-01`, `${year}-12-31`],
    );
    const cls = (name: string) =>
      db
        .query<{ id: string }>(
          `SELECT public.save_class($1, NULL, $2, 'G09', $3, NULL, NULL) AS id`,
          [schoolA, y.rows[0]!.id, name],
        )
        .then((r) => r.rows[0]!.id);
    const nineA = await cls("9A");
    const nineB = await cls("9B");
    const g = await db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [schoolA],
    );
    const reg = (first: string, subjects: string[]) =>
      db
        .query<{ id: string }>(
          `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', 'G09', 'school_learner', 'in_person', NULL, $3, $4, $5, true)`,
          [schoolA, first, [g.rows[0]!.id], g.rows[0]!.id, subjects],
        )
        .then((r) => r.rows[0]!.id);
    const ayanda = await reg("Ayanda", ["MATH", "NS"]);
    const lwazi = await reg("Lwazi", ["MATH"]);
    await db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
      schoolA,
      [ayanda, lwazi],
      nineA,
    ]);
    // Amina teaches Grade 9 Maths; Sibu teaches Grade 9 Natural Sciences.
    await db.query(`SELECT public.assign_teacher($1, 'MATH', $2, 'lead', NULL, true)`, [
      nineA,
      amina,
    ]);
    await db.query(`SELECT public.assign_teacher($1, 'NS', $2, 'lead', NULL, true)`, [nineB, sibu]);
    await db.exec("RESET ROLE");
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [AYANDA, ayanda]);
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [LWAZI, lwazi]);
  });
}, 120_000);

describe("adding resources", () => {
  it("teachers add material only for the grade and subject they teach", async () => {
    await save(AMINA);
    expect(await hint(save(AMINA, { subject: "NS" }))).toBe("LBRR2:subject");
    expect(await hint(save(AMINA, { grade: "G10" }))).toBe("LBRR2:subject");
    await save(SIBU, { subject: "NS", title: "Energy worksheet", kind: "worksheet" });
  });

  it("school admins add material for anything the school offers", async () => {
    await save(ADMIN_A, { grade: "G10", subject: "MATH", title: "Grade 10 functions" });
    expect(await hint(save(ADMIN_A, { grade: "G04" }))).toBe("LBRR2:subject");
    // Riverside hasn't chosen its grades yet.
    expect(await hint(save(ADMIN_B, { school: schoolB }))).toBe("LBRR2:subject");
  });

  it("checks the details", async () => {
    expect(await hint(save(AMINA, { title: "ab" }))).toBe("LBRR1:title");
    expect(await hint(save(AMINA, { url: "javascript:alert(1)" }))).toBe("LBRR1:link_url");
    expect(await hint(save(AMINA, { url: "ftp://example.test/x" }))).toBe("LBRR1:link_url");
    await save(AMINA, { url: null, topic: null, title: "No link yet" });
  });

  it("other schools, parents, learners and platform admins can't add", async () => {
    expect(await errorCode(save(ADMIN_B))).toBe("42501");
    expect(await errorCode(save(AYANDA))).toBe("42501");
    expect(await errorCode(save(PLATFORM))).toBe("42501");
  });

  it("writes the audit log", async () => {
    await save(AMINA);
    const { rows } = await db.query<{ action: string; actor_role: string }>(
      `SELECT action, actor_role FROM public.audit_log WHERE entity_type = 'resource'`,
    );
    expect(rows).toEqual([{ action: "resource.create", actor_role: "teacher" }]);
  });
});

describe("folders", () => {
  it("teachers tie folders to what they teach; names are unique per school", async () => {
    expect(await hint(folder(AMINA, "My folder", null, null))).toBe("LBRR2:subject");
    expect(await hint(folder(AMINA, "Science", "G09", "NS"))).toBe("LBRR2:subject");
    const maths = await folder(AMINA, "Grade 9 Maths", "G09", "MATH");
    expect(await hint(folder(ADMIN_A, "grade 9 maths ", null, null))).toBe("LBRR4:name");
    await folder(ADMIN_A, "Exam papers", null, null);
    // Material in a grade-and-subject folder must match it.
    await save(AMINA, { folder: maths });
    expect(await hint(save(ADMIN_A, { folder: maths, grade: "G10" }))).toBe("LBRR3:folder");
  });
});

describe("editing and archiving", () => {
  it("only the owner or a school admin can change a resource", async () => {
    const id = await save(AMINA);
    expect(await errorCode(save(SIBU, { id, subject: "NS" }))).toBe("LBR03");
    await save(AMINA, { id, title: "Quadratic functions notes (v2)" });
    await save(ADMIN_A, { id, title: "Quadratic functions notes (v2)", audience: "staff" });
    const archive = (user: string, archived: boolean) =>
      as(db, user, () =>
        db.query<{ ok: boolean }>(`SELECT public.set_resource_archived($1, $2) AS ok`, [
          id,
          archived,
        ]),
      ).then((r) => r.rows[0]!.ok);
    expect(await errorCode(archive(SIBU, true))).toBe("LBR03");
    expect(await archive(AMINA, true)).toBe(true);
    expect(await archive(AMINA, true)).toBe(false);
    // Archived material is hidden from colleagues, and listed for its owner and admins.
    expect(await library(SIBU)).toEqual([]);
    expect(await library(SIBU, { archived: true })).toEqual([]);
    expect((await library(AMINA, { archived: true })).map((r) => r.title)).toEqual([
      "Quadratic functions notes (v2)",
    ]);
    expect(await archive(ADMIN_A, false)).toBe(true);
  });
});

describe("browsing", () => {
  it("staff see the whole school library, with who added it and what they may edit", async () => {
    await save(AMINA);
    await save(SIBU, { subject: "NS", title: "Energy worksheet", audience: "staff" });
    const forSibu = await library(SIBU);
    expect(forSibu).toEqual(
      expect.arrayContaining([
        { title: "Quadratic functions notes", can_edit: false, owner_name: "Amina Dlamini" },
        { title: "Energy worksheet", can_edit: true, owner_name: "Sibusiso Ndlovu" },
      ]),
    );
    expect((await library(ADMIN_A)).every((r) => r.can_edit)).toBe(true);
  });

  it("search matches plain text, not patterns", async () => {
    await save(AMINA, { title: "Percentages: 100% practice" });
    await save(AMINA, { title: "Fractions practice", topic: "Fractions" });
    expect((await library(AMINA, { query: "100%" })).map((r) => r.title)).toEqual([
      "Percentages: 100% practice",
    ]);
    expect((await library(AMINA, { query: "%" })).map((r) => r.title)).toEqual([
      "Percentages: 100% practice",
    ]);
    expect((await library(AMINA, { query: "FRACTIONS" })).map((r) => r.title)).toEqual([
      "Fractions practice",
    ]);
  });

  it("other schools, learners and platform admins can't browse the staff library", async () => {
    await save(AMINA);
    expect(await errorCode(library(ADMIN_B))).toBe("42501");
    expect(await errorCode(library(AYANDA))).toBe("42501");
    expect(await errorCode(library(PLATFORM))).toBe("42501");
    for (const user of [ADMIN_B, AYANDA, PLATFORM]) {
      const direct = await as(db, user, () => db.query(`SELECT * FROM public.resources`));
      expect(direct.rows).toEqual([]);
    }
  });
});

describe("learners", () => {
  it("see only material for learners, in their grade and subjects", async () => {
    await save(AMINA, { title: "Maths notes" });
    await save(AMINA, { title: "Maths memo", kind: "memo", audience: "staff" });
    await save(SIBU, { subject: "NS", title: "Energy worksheet" });
    await save(ADMIN_A, { grade: "G10", title: "Grade 10 functions" });
    const archived = await save(AMINA, { title: "Old notes" });
    await as(db, AMINA, () =>
      db.query(`SELECT public.set_resource_archived($1, true)`, [archived]),
    );

    expect(await mine(AYANDA)).toEqual(["Energy worksheet", "Maths notes"]);
    // Lwazi doesn't take Natural Sciences.
    expect(await mine(LWAZI)).toEqual(["Maths notes"]);
    expect(await mine(AYANDA, "energy")).toEqual(["Energy worksheet"]);
    // Teachers, admins and other people get nothing here.
    expect(await mine(AMINA)).toEqual([]);
    expect(await mine(ADMIN_B)).toEqual([]);
  });

  it("lose access when they leave the school", async () => {
    await save(AMINA, { title: "Maths notes" });
    const learner = await db.query<{ id: string }>(
      `SELECT id FROM public.learners WHERE user_id = $1`,
      [AYANDA],
    );
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_learner_enrolment($1, $2, false, 'Moved away')`, [
        learner.rows[0]!.id,
        schoolA,
      ]),
    );
    expect(await mine(AYANDA)).toEqual([]);
  });
});
