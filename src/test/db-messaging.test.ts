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

/** Security tests for db/pending/P7-05-messaging.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const AMINA = "00000000-0000-4000-8000-0000000000a2";
const SIBU = "00000000-0000-4000-8000-0000000000a3";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const PARENT = "00000000-0000-4000-8000-0000000000d1";
const OTHER_PARENT = "00000000-0000-4000-8000-0000000000d2";
const AYANDA = "00000000-0000-4000-8000-0000000000c1";
const LWAZI = "00000000-0000-4000-8000-0000000000c2";

let db: TestDb;
let schoolA: string;
let nineA: string;
let nineB: string;
let amina: string;
let ayanda: string;
let lwazi: string;

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
    return "no error";
  } catch (error) {
    const e = error as { code?: string; hint?: string };
    return e.hint ? `${e.code}:${e.hint}` : String(e.code);
  }
};

const start = (user: string, learner: string, membership: string, other: string) =>
  as(db, user, () =>
    db.query<{ id: string }>(`SELECT public.start_conversation($1, $2, $3) AS id`, [
      learner,
      membership,
      other,
    ]),
  ).then((r) => r.rows[0]!.id);
const send = (user: string, conversation: string, body: string) =>
  as(db, user, () =>
    db.query<{ id: string }>(`SELECT public.send_message($1, $2) AS id`, [conversation, body]),
  ).then((r) => r.rows[0]!.id);
const thread = (user: string, conversation: string) =>
  as(db, user, () =>
    db.query<{ body: string | null; mine: boolean; hidden: boolean; sender_name: string }>(
      `SELECT * FROM public.conversation_messages($1)`,
      [conversation],
    ),
  ).then((r) => r.rows);
const setPolicy = (key: string, value: boolean) =>
  as(db, ADMIN_A, () =>
    db.query(`SELECT public.update_institution_policies($1, $2)`, [
      schoolA,
      JSON.stringify({ [key]: value }),
    ]),
  );

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P7-05-messaging.sql"));
  for (const [id, email, name] of [
    [PLATFORM, "platform@example.test", "Platform"],
    [ADMIN_A, "head@school-a.test", "Lerato Mokoena"],
    [AMINA, "amina@school-a.test", "Amina Dlamini"],
    [SIBU, "sibu@school-a.test", "Sibusiso Ndlovu"],
    [ADMIN_B, "head@school-b.test", "Nomsa Zulu"],
    [PARENT, "mpho@example.test", "Mpho Khumalo"],
    [OTHER_PARENT, "zanele@example.test", "Zanele Mahlangu"],
    [AYANDA, "ayanda@example.test", "Ayanda Khumalo"],
    [LWAZI, "lwazi@example.test", "Lwazi Mahlangu"],
  ] as const) {
    await addUser(db, id, email, name);
  }
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Greenridge", "head@school-a.test");
  const schoolB = await registerSchool(db, PLATFORM, "Riverside", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  void schoolB;
  await addMember(db, ADMIN_A, schoolA, "amina@school-a.test", AMINA);
  await addMember(db, ADMIN_A, schoolA, "sibu@school-a.test", SIBU);
  const membership = async (user: string) =>
    (
      await db.query<{ id: string }>(
        `SELECT id FROM public.institution_memberships WHERE user_id = $1 AND institution_id = $2`,
        [user, schoolA],
      )
    ).rows[0]!.id;
  amina = await membership(AMINA);
  const sibu = await membership(SIBU);

  [ayanda, lwazi] = await as(db, ADMIN_A, async () => {
    await db.query(`SELECT public.set_institution_grades($1, ARRAY['G09'])`, [schoolA]);
    const y = await db.query<{ id: string }>(
      `SELECT public.save_academic_year($1, NULL, '2026', '2026-06-01', '2027-05-31', true) AS id`,
      [schoolA],
    );
    const cls = async (name: string) =>
      (
        await db.query<{ id: string }>(
          `SELECT public.save_class($1, NULL, $2, 'G09', $3, NULL, NULL) AS id`,
          [schoolA, y.rows[0]!.id, name],
        )
      ).rows[0]!.id;
    nineA = await cls("9A");
    nineB = await cls("9B");
    await db.query(`SELECT public.assign_teacher($1, 'MATH', $2, 'lead', '2026-06-02', true)`, [
      nineA,
      amina,
    ]);
    await db.query(`SELECT public.assign_teacher($1, 'MATH', $2, 'lead', '2026-06-02', true)`, [
      nineB,
      sibu,
    ]);
    const guardian = async (first: string, email: string) =>
      (
        await db.query<{ id: string }>(
          `SELECT public.add_guardian($1, $2, 'Parent', 'mother', $3, NULL, 'en', true, false, false) AS id`,
          [schoolA, first, email],
        )
      ).rows[0]!.id;
    const g1 = await guardian("Mpho", "mpho@example.test");
    const g2 = await guardian("Zanele", "zanele@example.test");
    const reg = async (first: string, g: string, cls: string) => {
      const r = await db.query<{ id: string }>(
        `SELECT id FROM public.register_learner($1, $2, 'Khumalo', NULL, '2012-04-04', 'G09', 'school_learner', 'in_person', NULL, $3, $4, ARRAY[]::text[], true)`,
        [schoolA, first, [g], g],
      );
      await db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
        schoolA,
        [r.rows[0]!.id],
        cls,
      ]);
      return r.rows[0]!.id;
    };
    return [await reg("Ayanda", g1, nineA), await reg("Lwazi", g2, nineB)];
  });
  await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [AYANDA, ayanda]);
  await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [LWAZI, lwazi]);
  for (const parent of [PARENT, OTHER_PARENT]) {
    await as(db, parent, async () => {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM public.my_guardian_invitations()`,
      );
      await db.query(`SELECT public.claim_guardian_record($1)`, [rows[0]!.id]);
    });
  }
}, 180_000);

describe("who can message whom", () => {
  it("a parent sees their child's teacher as a contact, and nobody else", async () => {
    const { rows } = await as(db, PARENT, () =>
      db.query<{ teacher_name: string; learner_name: string; kind: string }>(
        `SELECT * FROM public.message_contacts()`,
      ),
    );
    expect(rows).toEqual([
      expect.objectContaining({
        teacher_name: "Amina Dlamini",
        learner_name: "Ayanda Khumalo",
        kind: "parent",
      }),
    ]);
  });

  it("a teacher sees the parents of learners they teach; learners only if the school allows", async () => {
    const contacts = () =>
      as(db, AMINA, () =>
        db.query<{ other_name: string; kind: string }>(`SELECT * FROM public.message_contacts()`),
      ).then((r) => r.rows.map((x) => `${x.kind} ${x.other_name}`));
    expect(await contacts()).toEqual(["parent Mpho Khumalo"]);
    await setPolicy("learner_messaging", true);
    expect((await contacts()).sort()).toEqual(["learner Ayanda Khumalo", "parent Mpho Khumalo"]);
  });

  it("parent and teacher exchange messages; the other party is notified", async () => {
    const c = await start(PARENT, ayanda, amina, PARENT);
    await send(PARENT, c, "Ayanda will be late on Friday.");
    await send(AMINA, c, "Thanks for letting me know.");
    const seen = await thread(PARENT, c);
    expect(seen.map((m) => [m.sender_name, m.mine, m.body])).toEqual([
      ["Mpho Khumalo", true, "Ayanda will be late on Friday."],
      ["Amina Dlamini", false, "Thanks for letting me know."],
    ]);
    const note = await db.query(
      `SELECT title, link_path FROM public.notifications WHERE user_id = $1 AND category = 'messages'`,
      [AMINA],
    );
    expect(note.rows).toEqual([
      { title: "New message from Mpho Khumalo", link_path: "/teach/messages" },
    ]);
    const list = await as(db, AMINA, () =>
      db.query<{ with_name: string; unread_count: number; can_send: boolean }>(
        `SELECT * FROM public.my_conversations()`,
      ),
    );
    expect(list.rows[0]).toMatchObject({
      with_name: "Mpho Khumalo",
      unread_count: 0,
      can_send: true,
    });
  });

  it("refuses other parents, other teachers, learner-to-learner and outsiders", async () => {
    // Zanele's child isn't in Amina's class.
    expect(await failure(start(OTHER_PARENT, lwazi, amina, OTHER_PARENT))).toBe("LBRM2");
    // A parent can't open a conversation for someone else's child.
    expect(await failure(start(PARENT, lwazi, amina, PARENT))).toBe("LBRM2");
    // Learners never talk to learners: there's no teacher membership for them.
    expect(await failure(start(AYANDA, ayanda, amina, LWAZI))).toBe("LBRM2");
    // Learner messages are off by default.
    expect(await failure(start(AMINA, ayanda, amina, AYANDA))).toBe("LBRM2");
    const c = await start(PARENT, ayanda, amina, PARENT);
    expect(await errorCode(send(OTHER_PARENT, c, "hi"))).toBe("LBR03");
    expect(await errorCode(thread(SIBU, c))).toBe("LBR03");
    expect(await errorCode(as(db, PARENT, () => db.query(`SELECT * FROM public.messages`)))).toBe(
      "42501",
    );
  });

  it("when the school switches parent messages off, history stays but sending stops", async () => {
    const c = await start(PARENT, ayanda, amina, PARENT);
    await send(PARENT, c, "Hello");
    await setPolicy("parent_messaging", false);
    expect(await failure(send(AMINA, c, "Hi"))).toBe("LBRM2");
    expect(await thread(PARENT, c)).toHaveLength(1);
  });

  it("messages with learners can't carry contact details or links", async () => {
    await setPolicy("learner_messaging", true);
    const c = await start(AMINA, ayanda, amina, AYANDA);
    await send(AMINA, c, "Remember page 12 for homework.");
    for (const body of [
      "WhatsApp me on 082 123 4567",
      "mail me: amina@example.com",
      "see www.example.com",
    ]) {
      expect(await failure(send(AMINA, c, body))).toBe("LBRM3:body");
    }
    expect(await failure(send(AYANDA, c, "my number is +27 82 123 4567"))).toBe("LBRM3:body");
    await send(AYANDA, c, "Thank you, Ma'am!");
  });

  it("limits bursts and empty messages", async () => {
    const c = await start(PARENT, ayanda, amina, PARENT);
    expect(await failure(send(PARENT, c, "   "))).toBe("LBRM1:body");
    for (let i = 0; i < 30; i++) await send(PARENT, c, `Message ${i}`);
    expect(await failure(send(PARENT, c, "one more"))).toBe("LBRM4");
  });
});

describe("reports and safeguarding", () => {
  it("a parent reports a message; the school's admin reviews, reads (audited) and removes it", async () => {
    const c = await start(PARENT, ayanda, amina, PARENT);
    const m = await send(AMINA, c, "Something inappropriate");
    expect(
      await errorCode(
        as(db, AMINA, () => db.query(`SELECT public.report_message($1, 'mine')`, [m])),
      ),
    ).toBe("LBR03");
    const r = await as(db, PARENT, () =>
      db.query<{ id: string }>(`SELECT public.report_message($1, 'Not appropriate') AS id`, [m]),
    );
    const alert = await db.query(
      `SELECT title FROM public.notifications WHERE user_id = $1 AND entity_type = 'message_report'`,
      [ADMIN_A],
    );
    expect(alert.rows).toEqual([{ title: "A message was reported" }]);
    const reports = await as(db, ADMIN_A, () =>
      db.query<{ status: string; message_body: string; sender_name: string }>(
        `SELECT * FROM public.school_message_reports($1)`,
        [schoolA],
      ),
    );
    expect(reports.rows[0]).toMatchObject({
      status: "open",
      message_body: "Something inappropriate",
      sender_name: "Amina Dlamini",
    });
    expect((await thread(ADMIN_A, c)).map((x) => x.body)).toEqual(["Something inappropriate"]);
    const viewed = await db.query(
      `SELECT 1 FROM public.audit_log WHERE action = 'conversation.view'`,
    );
    expect(viewed.rows).toHaveLength(1);

    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.resolve_message_report($1, 'remove', 'Breaks the staff code')`, [
        r.rows[0]!.id,
      ]),
    );
    expect(await thread(PARENT, c)).toEqual([
      expect.objectContaining({ body: null, hidden: true }),
    ]);
    expect(
      await errorCode(
        as(db, ADMIN_B, () =>
          db.query(`SELECT * FROM public.school_message_reports($1)`, [schoolA]),
        ),
      ),
    ).toBe("42501");
    expect(await errorCode(thread(ADMIN_B, c))).toBe("LBR03");
  });
});

describe("class announcements", () => {
  it("a class's teacher posts to parents and learners of that class only", async () => {
    const post = (user: string, cls: string, audience = "both") =>
      as(db, user, () =>
        db.query<{ recipient_count: number }>(
          `SELECT * FROM public.post_class_announcement($1, 'Test on Friday', 'Chapter 4 to 6.', $2)`,
          [cls, audience],
        ),
      );
    const r = await post(AMINA, nineA);
    expect(r.rows[0]!.recipient_count).toBe(2); // Ayanda and Mpho
    const seen = (user: string) =>
      as(db, user, () =>
        db.query<{ title: string }>(`SELECT title FROM public.my_class_announcements()`),
      ).then((x) => x.rows.map((y) => y.title));
    for (const user of [AMINA, AYANDA, PARENT])
      expect(await seen(user)).toEqual(["Test on Friday"]);
    for (const user of [SIBU, LWAZI, OTHER_PARENT]) expect(await seen(user)).toEqual([]);

    await post(AMINA, nineA, "parents");
    expect(await seen(AYANDA)).toHaveLength(1);
    expect(await seen(PARENT)).toHaveLength(2);

    expect(await errorCode(post(AMINA, nineB))).toBe("LBR03");
    expect(await errorCode(post(PARENT, nineA))).toBe("LBR03");
    expect(await failure(post(AMINA, nineA, "everyone"))).toBe("LBRM1:audience");
    await post(ADMIN_A, nineB, "learners");
    expect(await seen(LWAZI)).toEqual(["Test on Friday"]);
  });

  it("the author or an admin removes an announcement with a reason", async () => {
    await as(db, AMINA, () =>
      db.query(`SELECT * FROM public.post_class_announcement($1, 'Wrong date', 'Oops', 'both')`, [
        nineA,
      ]),
    );
    const { rows } = await as(db, AMINA, () =>
      db.query<{ id: string }>(`SELECT id FROM public.my_class_announcements()`),
    );
    expect(
      await errorCode(
        as(db, SIBU, () =>
          db.query(`SELECT public.remove_class_announcement($1, 'x y z')`, [rows[0]!.id]),
        ),
      ),
    ).toBe("LBR03");
    await as(db, AMINA, () =>
      db.query(`SELECT public.remove_class_announcement($1, 'Posted the wrong date')`, [
        rows[0]!.id,
      ]),
    );
    const left = await as(db, PARENT, () =>
      db.query(`SELECT 1 FROM public.my_class_announcements()`),
    );
    expect(left.rows).toHaveLength(0);
  });
});
