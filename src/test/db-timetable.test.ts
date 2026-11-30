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

/** Security tests for db/pending/P4-06-timetable.sql. Dates are fixed in 2026 (2 March is a Monday). */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const AMINA = "00000000-0000-4000-8000-0000000000a2";
const SIBU = "00000000-0000-4000-8000-0000000000a3";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const PARENT = "00000000-0000-4000-8000-0000000000d1";
const AYANDA = "00000000-0000-4000-8000-0000000000c1";
const LWAZI = "00000000-0000-4000-8000-0000000000c2";

let db: TestDb;
let schoolA: string;
let schoolB: string;
let yearA: string;
let nineA: string;
let nineB: string;
let tenB: string;
let amina: string;
let sibu: string;
let aminaAtB: string;

const membershipOf = async (user: string, school: string) =>
  (
    await db.query<{ id: string }>(
      `SELECT id FROM public.institution_memberships WHERE user_id = $1 AND institution_id = $2`,
      [user, school],
    )
  ).rows[0]!.id;

interface Slot {
  classId: string;
  subject: string;
  membership: string;
  weekday: number;
  start: string;
  end: string;
  room?: string | null;
  from?: string | null;
  to?: string | null;
  id?: string | null;
  school?: string;
  user?: string;
}

const save = (s: Slot) =>
  as(db, s.user ?? ADMIN_A, () =>
    db.query<{ id: string }>(
      `SELECT public.save_timetable_slot($1, $2, $3, $4, $5, $6, $7::time, $8::time, $9, $10::date, $11::date) AS id`,
      [
        s.school ?? schoolA,
        s.id ?? null,
        s.classId,
        s.subject,
        s.membership,
        s.weekday,
        s.start,
        s.end,
        s.room ?? null,
        s.from ?? null,
        s.to ?? null,
      ],
    ),
  ).then((r) => r.rows[0]!.id);

/** The error's code and hint, e.g. "LBRT2:teacher". */
const failure = async (p: Promise<unknown>) => {
  try {
    await p;
    return "no error";
  } catch (error) {
    const e = error as { code?: string; hint?: string; detail?: string };
    return `${e.code}:${e.hint ?? ""}`;
  }
};
const detailOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (error) {
    return (error as { detail?: string }).detail ?? null;
  }
};

interface Lesson {
  slot_id: string;
  on_date: string;
  starts_at: Date;
  relation: string;
  learner_name: string | null;
  class_name: string;
  subject_name: string;
  teacher_name: string;
  room: string | null;
  cancelled: boolean;
  cancel_reason: string | null;
  timezone: string;
}
const lessons = (user: string, from = "2026-03-02", to = "2026-03-15") =>
  as(db, user, () =>
    db.query<Lesson>(`SELECT * FROM public.my_lessons($1::date, $2::date)`, [from, to]),
  ).then((r) => r.rows);
const dayOf = (l: Lesson) =>
  typeof l.on_date === "string" ? l.on_date : (l.on_date as Date).toISOString().slice(0, 10);

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P4-06-timetable.sql"));
  for (const [id, email] of [
    [PLATFORM, "platform@example.test"],
    [ADMIN_A, "head@school-a.test"],
    [AMINA, "amina@school-a.test"],
    [SIBU, "sibu@school-a.test"],
    [ADMIN_B, "head@school-b.test"],
    [PARENT, "mpho@example.test"],
    [AYANDA, "ayanda@example.test"],
    [LWAZI, "lwazi@example.test"],
  ] as const) {
    await addUser(db, id, email);
  }
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Greenridge", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await addMember(db, ADMIN_A, schoolA, "amina@school-a.test", AMINA);
  await addMember(db, ADMIN_A, schoolA, "sibu@school-a.test", SIBU);
  // Amina also teaches at Riverside.
  await addMember(db, ADMIN_B, schoolB, "amina@school-a.test", AMINA);
  amina = await membershipOf(AMINA, schoolA);
  sibu = await membershipOf(SIBU, schoolA);
  aminaAtB = await membershipOf(AMINA, schoolB);

  const setUp = async (admin: string, school: string, grade: string, names: string[]) =>
    as(db, admin, async () => {
      await db.query(`SELECT public.set_institution_grades($1, ARRAY[$2])`, [school, grade]);
      const y = await db.query<{ id: string }>(
        `SELECT public.save_academic_year($1, NULL, '2026', '2026-01-01', '2026-12-31', true) AS id`,
        [school],
      );
      const ids: string[] = [];
      for (const name of names) {
        const c = await db.query<{ id: string }>(
          `SELECT public.save_class($1, NULL, $2, $3, $4, NULL, NULL) AS id`,
          [school, y.rows[0]!.id, grade, name],
        );
        ids.push(c.rows[0]!.id);
      }
      return { year: y.rows[0]!.id, ids };
    });
  const a = await setUp(ADMIN_A, schoolA, "G09", ["9A", "9B"]);
  yearA = a.year;
  [nineA, nineB] = a.ids as [string, string];
  const b = await setUp(ADMIN_B, schoolB, "G10", ["10B"]);
  tenB = b.ids[0]!;

  const assign = (admin: string, cls: string, subject: string, membership: string) =>
    as(db, admin, () =>
      db.query(`SELECT public.assign_teacher($1, $2, $3, 'lead', '2026-01-05', true)`, [
        cls,
        subject,
        membership,
      ]),
    );
  await assign(ADMIN_A, nineA, "MATH", amina);
  await assign(ADMIN_A, nineB, "MATH", amina);
  await assign(ADMIN_A, nineA, "NS", sibu);
  await assign(ADMIN_A, nineB, "NS", sibu);
  await assign(ADMIN_B, tenB, "MATH", aminaAtB);

  // Ayanda (9A, with a login and a parent account) and Lwazi (9B).
  const [ayanda, lwazi] = await as(db, ADMIN_A, async () => {
    const g = await db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [schoolA],
    );
    const guardian = g.rows[0]!.id;
    const reg = async (first: string, cls: string) => {
      const r = await db.query<{ id: string }>(
        `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', 'G09', 'school_learner', 'in_person', NULL, $3, $4, ARRAY[]::text[], true)`,
        [schoolA, first, [guardian], guardian],
      );
      await db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
        schoolA,
        [r.rows[0]!.id],
        cls,
      ]);
      return r.rows[0]!.id;
    };
    return [await reg("Ayanda", nineA), await reg("Lwazi", nineB)];
  });
  // Learner logins are issued in a later task; link them directly, as the owner.
  await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [AYANDA, ayanda]);
  await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [LWAZI, lwazi]);
  // Class placements date from today; backdate them to the start of the year.
  await db.query(`UPDATE public.class_memberships SET started_on = '2026-01-05'`);
  await as(db, PARENT, async () => {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM public.my_guardian_invitations()`,
    );
    await db.query(`SELECT public.claim_guardian_record($1)`, [rows[0]!.id]);
  });
}, 180_000);

const mondayMaths = (extra: Partial<Slot> = {}): Slot => ({
  classId: nineA,
  subject: "MATH",
  membership: amina,
  weekday: 1,
  start: "08:00",
  end: "09:00",
  room: "B14",
  ...extra,
});

describe("building the timetable", () => {
  it("adds a weekly lesson for the class's academic year, audited", async () => {
    const id = await save(mondayMaths());
    const { rows } = await as(db, ADMIN_A, () =>
      db.query<{ class_name: string; subject_name: string; starts_on: Date; ends_on: Date }>(
        `SELECT * FROM public.school_timetable($1)`,
        [schoolA],
      ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ class_name: "9A", subject_name: "Mathematics" });
    const audit = await db.query(
      `SELECT action FROM public.audit_log WHERE entity_type = 'timetable_slot' AND entity_id = $1`,
      [id],
    );
    expect(audit.rows).toEqual([{ action: "timetable.add" }]);
  });

  it("refuses the same class, the same teacher or the same room at once", async () => {
    await save(mondayMaths());
    // 9A already has maths then.
    expect(
      await failure(
        save(
          mondayMaths({
            subject: "NS",
            membership: sibu,
            start: "08:30",
            end: "09:30",
            room: null,
          }),
        ),
      ),
    ).toBe("LBRT2:class");
    expect(
      await detailOf(
        save(
          mondayMaths({
            subject: "NS",
            membership: sibu,
            start: "08:30",
            end: "09:30",
            room: null,
          }),
        ),
      ),
    ).toBe("9A Mathematics, 08:00-09:00 in B14");
    // Amina is teaching 9A then.
    expect(await failure(save(mondayMaths({ classId: nineB, room: "B15" })))).toBe("LBRT2:teacher");
    // Room B14 is taken.
    expect(
      await failure(
        save(mondayMaths({ classId: nineB, subject: "NS", membership: sibu, room: "b14 " })),
      ),
    ).toBe("LBRT2:room");
  });

  it("allows back-to-back lessons, other days and dates that don't overlap", async () => {
    await save(mondayMaths({ to: "2026-06-30" }));
    await save(mondayMaths({ classId: nineB, start: "09:00", end: "10:00", room: "B15" }));
    await save(mondayMaths({ weekday: 2 }));
    await save(mondayMaths({ classId: nineB, room: "B15", from: "2026-07-01" }));
  });

  it("a teacher's lesson at another school clashes, without revealing it", async () => {
    await save(mondayMaths());
    const clash = save(
      mondayMaths({
        school: schoolB,
        user: ADMIN_B,
        classId: tenB,
        membership: aminaAtB,
        room: "R1",
      }),
    );
    expect(await failure(clash)).toBe("LBRT2:teacher");
    expect(
      await detailOf(
        save(
          mondayMaths({
            school: schoolB,
            user: ADMIN_B,
            classId: tenB,
            membership: aminaAtB,
            room: "R1",
          }),
        ),
      ),
    ).toBe("a lesson at another school");
  });

  it("an edit doesn't clash with itself", async () => {
    const id = await save(mondayMaths());
    await save(mondayMaths({ id, start: "08:15", end: "09:15" }));
    const audit = await db.query(
      `SELECT action FROM public.audit_log WHERE entity_id = $1 ORDER BY id`,
      [id],
    );
    expect(audit.rows.map((r) => (r as { action: string }).action)).toEqual([
      "timetable.add",
      "timetable.update",
    ]);
  });

  it("checks the teacher, times and dates", async () => {
    // Sibu doesn't teach maths.
    expect(await failure(save(mondayMaths({ membership: sibu })))).toBe("LBRT3:teacher");
    expect(await failure(save(mondayMaths({ start: "09:00", end: "08:00" })))).toBe("LBRT1:times");
    expect(await failure(save(mondayMaths({ start: "08:00", end: "08:05" })))).toBe("LBRT1:times");
    expect(await failure(save(mondayMaths({ weekday: 8 })))).toBe("LBRT1:weekday");
    expect(await failure(save(mondayMaths({ from: "2025-12-01" })))).toBe("LBRT1:dates");
    expect(await failure(save(mondayMaths({ from: "2026-05-01", to: "2026-04-01" })))).toBe(
      "LBRT1:dates",
    );
  });

  it("only the school's admins can change it", async () => {
    expect(await errorCode(save(mondayMaths({ user: AMINA })))).toBe("42501");
    expect(await errorCode(save(mondayMaths({ user: ADMIN_B })))).toBe("42501");
    expect(
      await errorCode(
        as(db, AMINA, () => db.query(`SELECT * FROM public.school_timetable($1)`, [schoolA])),
      ),
    ).toBe("42501");
    expect(
      await errorCode(
        as(db, AMINA, () =>
          db.query(`INSERT INTO public.timetable_slots (institution_id) VALUES ($1)`, [schoolA]),
        ),
      ),
    ).toBe("42501");
  });
});

describe("who sees which lessons", () => {
  beforeEach(async () => {
    await save(mondayMaths());
    await save(mondayMaths({ classId: nineB, subject: "NS", membership: sibu, room: "B15" }));
  });

  it("the teacher sees what they teach, at the school's local time", async () => {
    const mine = await lessons(AMINA);
    expect(mine.map(dayOf)).toEqual(["2026-03-02", "2026-03-09"]);
    expect(mine[0]).toMatchObject({
      relation: "teaching",
      class_name: "9A",
      timezone: "Africa/Johannesburg",
      room: "B14",
      cancelled: false,
    });
    // 08:00 in Johannesburg (UTC+2) is 06:00 UTC.
    expect(new Date(mine[0]!.starts_at).toISOString()).toBe("2026-03-02T06:00:00.000Z");
    expect((await lessons(SIBU)).map((l) => l.class_name)).toEqual(["9B", "9B"]);
  });

  it("learners see their own class only; parents see their children's", async () => {
    expect((await lessons(AYANDA)).map((l) => `${l.relation} ${l.class_name}`)).toEqual([
      "learning 9A",
      "learning 9A",
    ]);
    expect((await lessons(LWAZI)).map((l) => l.class_name)).toEqual(["9B", "9B"]);
    const family = await lessons(PARENT);
    expect(family).toHaveLength(4);
    expect(new Set(family.map((l) => l.learner_name))).toEqual(
      new Set(["Ayanda Khumalo", "Lwazi Khumalo"]),
    );
    expect(await lessons(ADMIN_B)).toEqual([]);
  });

  it("a learner sees lessons only from the day they joined the class", async () => {
    await db.query(`UPDATE public.class_memberships SET started_on = '2026-03-05'`);
    expect((await lessons(AYANDA)).map(dayOf)).toEqual(["2026-03-09"]);
    expect((await lessons(AMINA)).map(dayOf)).toEqual(["2026-03-02", "2026-03-09"]);
  });

  it("lessons follow the terms and skip holidays", async () => {
    await as(db, ADMIN_A, async () => {
      await db.query(`SELECT public.save_term($1, 1::smallint, '2026-01-14', '2026-03-06')`, [
        yearA,
      ]);
      await db.query(`SELECT public.save_term($1, 2::smallint, '2026-03-16', '2026-06-26')`, [
        yearA,
      ]);
    });
    expect((await lessons(AMINA, "2026-03-02", "2026-03-22")).map(dayOf)).toEqual([
      "2026-03-02",
      "2026-03-16",
    ]);
    await as(db, ADMIN_A, () =>
      db.query(
        `SELECT public.save_calendar_event($1, NULL, 'Human Rights Day (observed)', 'holiday', '2026-03-16', NULL, true, NULL)`,
        [schoolA],
      ),
    );
    expect((await lessons(AMINA, "2026-03-02", "2026-03-22")).map(dayOf)).toEqual(["2026-03-02"]);
  });

  it("refuses ranges over 62 days and signed-out visitors", async () => {
    expect(await failure(lessons(AMINA, "2026-01-01", "2026-04-01"))).toBe("LBRT1:range");
    expect(
      await errorCode(
        as(db, null, () => db.query(`SELECT * FROM public.my_lessons('2026-03-02', '2026-03-08')`)),
      ),
    ).toBe("42501");
  });
});

describe("cancelling one lesson", () => {
  let slot: string;
  beforeEach(async () => {
    slot = await save(mondayMaths());
  });
  const cancel = (user: string, on: string, reason = "Teacher at a workshop") =>
    as(db, user, () => db.query(`SELECT public.cancel_lesson($1, $2, $3)`, [slot, on, reason]));

  it("the lesson's teacher cancels a date with a reason, and can restore it", async () => {
    await cancel(AMINA, "2026-03-09");
    const seen = await lessons(AYANDA);
    expect(seen.map((l) => [dayOf(l), l.cancelled, l.cancel_reason])).toEqual([
      ["2026-03-02", false, null],
      ["2026-03-09", true, "Teacher at a workshop"],
    ]);
    await as(db, AMINA, () => db.query(`SELECT public.restore_lesson($1, '2026-03-09')`, [slot]));
    expect((await lessons(AYANDA)).every((l) => !l.cancelled)).toBe(true);
    const audit = await db.query(
      `SELECT action, actor_role FROM public.audit_log WHERE action LIKE 'lesson.%' ORDER BY id`,
    );
    expect(audit.rows).toEqual([
      { action: "lesson.cancel", actor_role: "teacher" },
      { action: "lesson.restore", actor_role: "teacher" },
    ]);
  });

  it("other teachers can't; dates without a lesson and missing reasons are refused", async () => {
    expect(await errorCode(cancel(SIBU, "2026-03-09"))).toBe("LBR03");
    expect(await errorCode(cancel(AYANDA, "2026-03-09"))).toBe("LBR03");
    expect(await failure(cancel(AMINA, "2026-03-10"))).toBe("LBRT1:date");
    expect(await errorCode(cancel(AMINA, "2026-03-09", " "))).toBe("LBR02");
    await cancel(ADMIN_A, "2026-03-09");
  });

  it("ending a recurring lesson keeps the earlier dates", async () => {
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.end_timetable_slot($1, '2026-03-09')`, [slot]),
    );
    expect((await lessons(AMINA)).map(dayOf)).toEqual(["2026-03-02"]);
    // The freed time can be used again from that date.
    await save(mondayMaths({ classId: nineB, from: "2026-03-09" }));
  });
});

describe("the school calendar", () => {
  const event = (user: string, school = schoolA, title = "Sports day") =>
    as(db, user, () =>
      db.query<{ id: string }>(
        `SELECT public.save_calendar_event($1, NULL, $2, 'event', '2026-03-13', NULL, false, 'Main field') AS id`,
        [school, title],
      ),
    );
  const visible = (user: string) =>
    as(db, user, () =>
      db.query<{ title: string }>(
        `SELECT title FROM public.my_calendar_events('2026-03-01', '2026-03-31')`,
      ),
    ).then((r) => r.rows.map((x) => x.title));

  it("admins add events; staff, learners and parents of that school see them", async () => {
    await event(ADMIN_A);
    for (const user of [AMINA, AYANDA, PARENT, ADMIN_A])
      expect(await visible(user)).toEqual(["Sports day"]);
    expect(await visible(ADMIN_B)).toEqual([]);
  });

  it("only admins change it, and titles and kinds are checked", async () => {
    expect(await errorCode(event(AMINA))).toBe("42501");
    expect(await errorCode(event(ADMIN_B))).toBe("42501");
    expect(await failure(event(ADMIN_A, schoolA, "x"))).toBe("LBRT1:title");
    expect(
      await failure(
        as(db, ADMIN_A, () =>
          db.query(
            `SELECT public.save_calendar_event($1, NULL, 'Party', 'party', '2026-03-13', NULL, false, NULL)`,
            [schoolA],
          ),
        ),
      ),
    ).toBe("LBRT1:kind");
    const { rows } = await event(ADMIN_A);
    expect(
      await errorCode(
        as(db, ADMIN_B, () => db.query(`SELECT public.delete_calendar_event($1)`, [rows[0]!.id])),
      ),
    ).toBe("LBR03");
    await as(db, ADMIN_A, () => db.query(`SELECT public.delete_calendar_event($1)`, [rows[0]!.id]));
    expect(await visible(AMINA)).toEqual([]);
  });
});
