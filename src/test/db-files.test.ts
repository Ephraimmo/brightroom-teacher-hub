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

/** Security tests for db/pending/P5-02-file-storage.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const AMINA = "00000000-0000-4000-8000-0000000000a2";
const SIBU = "00000000-0000-4000-8000-0000000000a3";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const AYANDA = "00000000-0000-4000-8000-0000000000c1";
const LWAZI = "00000000-0000-4000-8000-0000000000c2";

const PDF = "application/pdf";

let db: TestDb;
let schoolA: string;
let schoolB: string;

const begin = (user: string, name = "notes.pdf", type = PDF, size = 1000, school = () => schoolA) =>
  as(db, user, () =>
    db.query<{ id: string; storage_path: string }>(
      `SELECT * FROM public.begin_file_upload($1, $2, $3, $4)`,
      [school(), name, type, size],
    ),
  ).then((r) => r.rows[0]!);

/** What the storage service does on upload: insert the object as the signed-in user. */
const putObject = (user: string, path: string, size = 1000, type = PDF) =>
  as(db, user, () =>
    db.query(
      `INSERT INTO storage.objects (bucket_id, name, owner, metadata) VALUES ('learning-files', $1, $2, $3)`,
      [path, user, JSON.stringify({ size, mimetype: type })],
    ),
  );

const finish = (user: string, id: string) =>
  as(db, user, () => db.query(`SELECT public.finish_file_upload($1)`, [id]));

/** Begin, upload and finish a file; returns its id and path. */
async function uploadFile(user: string, name = "notes.pdf") {
  const f = await begin(user, name);
  await putObject(user, f.storage_path);
  await finish(user, f.id);
  return f;
}

const canSee = (user: string, path: string) =>
  as(db, user, () =>
    db.query(`SELECT name FROM storage.objects WHERE bucket_id = 'learning-files' AND name = $1`, [
      path,
    ]),
  ).then((r) => r.rows.length === 1);

const newResource = (user: string, subject = "MATH", audience = "learners") =>
  as(db, user, () =>
    db.query<{ id: string }>(
      `SELECT public.save_resource($1, NULL, 'Algebra notes', NULL, 'notes', 'G09', $2, NULL, NULL, $3, NULL) AS id`,
      [schoolA, subject, audience],
    ),
  ).then((r) => r.rows[0]!.id);

const attach = (user: string, resource: string, file: string | null) =>
  as(db, user, () => db.query(`SELECT public.set_resource_file($1, $2)`, [resource, file]));

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P5-02-file-storage.sql"));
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
  const amina = (
    await db.query<{ id: string }>(
      `SELECT id FROM public.institution_memberships WHERE user_id = $1 AND institution_id = $2`,
      [AMINA, schoolA],
    )
  ).rows[0]!.id;
  await as(db, ADMIN_A, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G09'])`, [schoolA]);
    const year = new Date().getFullYear();
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, $2, $3, $4, true) AS id`,
      [schoolA, String(year), `${year}-01-01`, `${year}-12-31`],
    );
    const cls = await db.query<{ id: string }>(
      `SELECT public.save_class($1, NULL, $2, 'G09', '9A', NULL, NULL) AS id`,
      [schoolA, y.rows[0]!.id],
    );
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
    const ayanda = await reg("Ayanda", ["MATH"]);
    const lwazi = await reg("Lwazi", ["NS"]);
    await db.query(`SELECT public.assign_teacher($1, 'MATH', $2, 'lead', NULL, true)`, [
      cls.rows[0]!.id,
      amina,
    ]);
    await db.exec("RESET ROLE");
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [AYANDA, ayanda]);
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [LWAZI, lwazi]);
  });
}, 120_000);

const hint = async (p: Promise<unknown>) => {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as { code?: string; hint?: string };
    return `${err.code}:${err.hint ?? ""}`;
  }
};

describe("asking to upload", () => {
  it("allows only the listed types, up to 25 MB, with a plain file name", async () => {
    const f = await begin(AMINA);
    expect(f.storage_path).toBe(`${schoolA}/${f.id}/notes.pdf`);
    expect(await hint(begin(AMINA, "run.exe", "application/x-msdownload"))).toBe("LBRF1:type");
    expect(await hint(begin(AMINA, "page.html", "text/html"))).toBe("LBRF1:type");
    expect(await hint(begin(AMINA, "big.pdf", PDF, 26_214_401))).toBe("LBRF2:size");
    expect(await hint(begin(AMINA, "empty.pdf", PDF, 0))).toBe("LBRF2:size");
    expect(await hint(begin(AMINA, "../../etc/passwd.pdf"))).toBe("LBRF3:name");
    expect(await hint(begin(AMINA, "a/b.pdf"))).toBe("LBRF3:name");
    await begin(AMINA, "Algebra notes (week 3).pdf");
  });

  it("is only for the school's staff", async () => {
    expect(await errorCode(begin(AYANDA))).toBe("42501");
    expect(await errorCode(begin(ADMIN_B))).toBe("42501");
    expect(await errorCode(begin(PLATFORM))).toBe("42501");
    await begin(ADMIN_B, "notes.pdf", PDF, 1000, () => schoolB);
  });
});

describe("uploading", () => {
  it("stores bytes only at the path the database gave that person", async () => {
    const f = await begin(AMINA);
    expect(await errorCode(putObject(SIBU, f.storage_path))).toBe("42501");
    expect(await errorCode(putObject(AMINA, `${schoolA}/somewhere-else/notes.pdf`))).toBe("42501");
    await putObject(AMINA, f.storage_path);
  });

  it("finishes only when the stored file matches what was declared", async () => {
    const f = await begin(AMINA);
    expect(await hint(finish(AMINA, f.id))).toBe("LBRF4:");
    await putObject(AMINA, f.storage_path, 999);
    expect(await hint(finish(AMINA, f.id))).toBe("LBRF4:");
    const g = await begin(AMINA, "sheet.pdf");
    await putObject(AMINA, g.storage_path);
    expect(await errorCode(finish(SIBU, g.id))).toBe("LBR03");
    await finish(AMINA, g.id);
    // Once ready, the file can't be replaced.
    expect(await errorCode(putObject(AMINA, g.storage_path))).not.toBe(undefined);
    const { rows } = await db.query(
      `SELECT action FROM public.audit_log WHERE action = 'file.upload'`,
    );
    expect(rows).toHaveLength(1);
  });
});

describe("attaching and downloading", () => {
  it("staff and the right learners can read a file; nobody else", async () => {
    const f = await uploadFile(AMINA);
    // Ready but not attached: staff only.
    expect(await canSee(SIBU, f.storage_path)).toBe(true);
    expect(await canSee(AYANDA, f.storage_path)).toBe(false);

    const resource = await newResource(AMINA);
    await attach(AMINA, resource, f.id);
    expect(await canSee(AYANDA, f.storage_path)).toBe(true);
    expect(await canSee(LWAZI, f.storage_path)).toBe(false); // doesn't take Maths
    expect(await canSee(ADMIN_B, f.storage_path)).toBe(false);
    expect(await canSee(PLATFORM, f.storage_path)).toBe(false);

    const listed = await as(db, AYANDA, () =>
      db.query<{ file_name: string }>(`SELECT file_name FROM public.my_resources(NULL)`),
    );
    expect(listed.rows).toEqual([{ file_name: "notes.pdf" }]);
  });

  it("staff-only material stays away from learners", async () => {
    const f = await uploadFile(AMINA);
    const resource = await newResource(AMINA, "MATH", "staff");
    await attach(AMINA, resource, f.id);
    expect(await canSee(AYANDA, f.storage_path)).toBe(false);
  });

  it("only ready files from the same school, by their uploader or an admin", async () => {
    const resource = await newResource(AMINA);
    const pending = await begin(AMINA);
    expect(await hint(attach(AMINA, resource, pending.id))).toBe("LBRF5:");
    const other = await begin(ADMIN_B, "notes.pdf", PDF, 1000, () => schoolB);
    expect(await hint(attach(AMINA, resource, other.id))).toBe("LBRF5:");
    const sibus = await uploadFile(SIBU);
    expect(await hint(attach(AMINA, resource, sibus.id))).toBe("LBRF5:");
    await attach(ADMIN_A, resource, sibus.id);
    expect(await errorCode(attach(SIBU, resource, null))).toBe("LBR03");
    await attach(AMINA, resource, null);
  });

  it("an infected file is never served, not even to staff", async () => {
    const f = await uploadFile(AMINA);
    const resource = await newResource(AMINA);
    await attach(AMINA, resource, f.id);
    // What a scanning service would do with the service role.
    await db.query(`UPDATE public.file_uploads SET scan_status = 'infected' WHERE id = $1`, [f.id]);
    expect(await canSee(AMINA, f.storage_path)).toBe(false);
    expect(await canSee(AYANDA, f.storage_path)).toBe(false);
    const listed = await as(db, AYANDA, () =>
      db.query<{ file_path: string | null }>(`SELECT file_path FROM public.my_resources(NULL)`),
    );
    expect(listed.rows).toEqual([{ file_path: null }]);
    const staff = await as(db, AMINA, () =>
      db.query<{ file_blocked: boolean }>(`SELECT file_blocked FROM public.school_resources($1)`, [
        schoolA,
      ]),
    );
    expect(staff.rows).toEqual([{ file_blocked: true }]);
  });
});
