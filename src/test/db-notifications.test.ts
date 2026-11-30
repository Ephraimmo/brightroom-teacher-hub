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

/** Security tests for db/pending/P4-07-notifications.sql. */

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
const TEACHER_A = "00000000-0000-4000-8000-0000000000a2";
const ADMIN_B = "00000000-0000-4000-8000-0000000000b1";
const TEACHER_B = "00000000-0000-4000-8000-0000000000b2";
const PARENT = "00000000-0000-4000-8000-0000000000d1";
const LEARNER = "00000000-0000-4000-8000-0000000000c1";

interface Row {
  id: string;
  category: string;
  title: string;
  link_path: string | null;
  entity_type: string | null;
  entity_id: string | null;
  institution_name: string | null;
  read_at: string | null;
}

let db: TestDb;
let schoolA: string;
let schoolB: string;
let guardian: string;

const inbox = (user: string, unreadOnly = false) =>
  as(db, user, () =>
    db.query<Row>(`SELECT * FROM public.my_notifications($1)`, [unreadOnly]).then((r) => r.rows),
  );
const unread = (user: string) =>
  as(db, user, () =>
    db
      .query<{ n: number }>(`SELECT public.my_unread_notification_count() AS n`)
      .then((r) => r.rows[0]!.n),
  );
const deliveries = (notificationId: string) =>
  db
    .query<{ channel: string; status: string; reason: string | null }>(
      `SELECT channel, status, reason FROM public.notification_deliveries WHERE notification_id = $1 ORDER BY channel`,
      [notificationId],
    )
    .then((r) => Object.fromEntries(r.rows.map((d) => [d.channel, [d.status, d.reason]])));
const send = (
  user: string,
  school: string | null,
  roles: string[],
  title = "Sports day on Friday",
  body = "Wear house colours.",
  link: string | null = null,
) =>
  as(db, user, () =>
    db.query<{ notice_id: string; recipient_count: number }>(
      `SELECT * FROM public.send_notice($1, $2::text[]::public.app_role[], $3, $4, $5)`,
      [school, roles, title, body, link],
    ),
  );
const notifyDirect = (user: string, category = "announcements") =>
  db
    .query<{ id: string }>(`SELECT public.notify_user($1, $2, 'Test', 'Body') AS id`, [
      user,
      category,
    ])
    .then((r) => r.rows[0]!.id);

beforeEach(async () => {
  db = await createTestDatabase(pendingThrough("db/pending/P4-07-notifications.sql"));
  for (const [id, email] of [
    [PLATFORM, "platform@example.test"],
    [ADMIN_A, "head@school-a.test"],
    [TEACHER_A, "teacher@school-a.test"],
    [ADMIN_B, "head@school-b.test"],
    [TEACHER_B, "teacher@school-b.test"],
    [PARENT, "mpho@example.test"],
    [LEARNER, "ayanda@example.test"],
  ] as const) {
    await addUser(db, id, email);
  }
  await seedRole(db, PLATFORM, "platform_admin");
  schoolA = await registerSchool(db, PLATFORM, "Greenridge", "head@school-a.test");
  schoolB = await registerSchool(db, PLATFORM, "Riverside", "head@school-b.test");
  await acceptInvitations(db, ADMIN_A);
  await acceptInvitations(db, ADMIN_B);
  await addMember(db, ADMIN_A, schoolA, "teacher@school-a.test", TEACHER_A);
  await addMember(db, ADMIN_B, schoolB, "teacher@school-b.test", TEACHER_B);
  await as(db, ADMIN_A, () =>
    db.query(`SELECT public.set_institution_grades($1, ARRAY['G09'])`, [schoolA]),
  );
  const g = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(
      `SELECT public.add_guardian($1, 'Mpho', 'Khumalo', 'mother', 'mpho@example.test', NULL, 'en', true, false, false) AS id`,
      [schoolA],
    ),
  );
  guardian = g.rows[0]!.id;
}, 90_000);

async function claimAndRegisterChild(): Promise<string> {
  await as(db, PARENT, () => db.query(`SELECT public.claim_guardian_record($1)`, [guardian]));
  const { rows } = await as(db, ADMIN_A, () =>
    db.query<{ id: string }>(
      `SELECT id FROM public.register_learner($1, 'Ayanda', 'Khumalo', NULL, '2012-04-04', 'G09', 'school_learner', 'in_person', NULL, $2, $3, ARRAY[]::text[], true)`,
      [schoolA, [guardian], guardian],
    ),
  );
  return rows[0]!.id;
}

describe("notifications from existing events", () => {
  it("a new role tells the person, with a link to that area", async () => {
    const rows = await inbox(PLATFORM);
    const role = rows.find((r) => r.entity_type === "role");
    expect(role).toMatchObject({
      category: "account",
      title: "You now have the platform administrator role",
      link_path: "/admin",
      entity_id: "platform_admin",
    });
  });

  it("a school invitation tells the invited account, linked to the invitation", async () => {
    const rows = await inbox(TEACHER_A);
    const invite = rows.find((r) => r.entity_type === "invitation");
    expect(invite).toMatchObject({
      category: "school",
      title: "Invitation to join Greenridge",
      link_path: "/account",
      institution_name: "Greenridge",
    });
    const { rows: inv } = await db.query<{ id: string }>(
      `SELECT id FROM public.invitations WHERE email = 'teacher@school-a.test'`,
    );
    expect(invite?.entity_id).toBe(inv[0]!.id);
  });

  it("an invitation for an email with no account notifies nobody and still works", async () => {
    const before = (await db.query(`SELECT count(*)::int AS n FROM public.notifications`)).rows;
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.create_invitation($1, 'nobody@example.test', 'teacher')`, [schoolA]),
    );
    const after = (await db.query(`SELECT count(*)::int AS n FROM public.notifications`)).rows;
    expect(after).toEqual(before);
  });

  it("a parent record for your email, then a child linked by the school", async () => {
    const parentRecord = (await inbox(PARENT)).find((r) => r.entity_type === "guardian");
    expect(parentRecord).toMatchObject({
      category: "family",
      title: "Greenridge added you as a parent or guardian",
    });
    const learner = await claimAndRegisterChild();
    const linked = (await inbox(PARENT)).find((r) => r.entity_type === "learner");
    expect(linked).toMatchObject({
      title: "Ayanda is now linked to your account",
      link_path: "/family",
      entity_id: learner,
    });
    // Saving the learner again keeps the link, so the parent isn't told twice.
    await db.query(`SELECT public.replace_learner_links($1, $2, $3, ARRAY[]::text[])`, [
      learner,
      [guardian],
      guardian,
    ]);
    const links = (await inbox(PARENT)).filter((r) => r.entity_type === "learner");
    expect(links).toHaveLength(1);
  });

  it("a learner with a login is told about their class", async () => {
    const learner = await claimAndRegisterChild();
    // Learner logins are issued in a later task; link one directly here.
    await db.query(`UPDATE public.learners SET user_id = $1 WHERE id = $2`, [LEARNER, learner]);
    const year = await as(db, ADMIN_A, () =>
      db.query<{ id: string }>(
        `SELECT public.save_academic_year($1, NULL, '2026', '2026-01-14', '2026-12-09', true) AS id`,
        [schoolA],
      ),
    );
    const cls = await as(db, ADMIN_A, () =>
      db.query<{ id: string }>(
        `SELECT public.save_class($1, NULL, $2, 'G09', '9A', 30, NULL) AS id`,
        [schoolA, year.rows[0]!.id],
      ),
    );
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.assign_learners_to_class($1, $2, $3, NULL)`, [
        schoolA,
        [learner],
        cls.rows[0]!.id,
      ]),
    );
    const placed = (await inbox(LEARNER)).find((r) => r.entity_type === "class");
    expect(placed).toMatchObject({ category: "learning", title: "You're in class 9A" });
  });
});

describe("only your own notifications", () => {
  it("reading the table directly shows only your own rows", async () => {
    const { rows } = await as(db, TEACHER_A, () =>
      db.query<{ user_id: string }>(`SELECT user_id FROM public.notifications`),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.user_id))).toEqual(new Set([TEACHER_A]));
    expect(await inbox(TEACHER_B)).not.toContainEqual(
      expect.objectContaining({ title: "Invitation to join Greenridge" }),
    );
  });

  it("nobody can write notifications or call notify_user themselves", async () => {
    expect(
      await errorCode(
        as(db, ADMIN_A, () =>
          db.query(
            `INSERT INTO public.notifications (user_id, category, title) VALUES ($1, 'account', 'Fake')`,
            [TEACHER_A],
          ),
        ),
      ),
    ).toBe("42501");
    expect(
      await errorCode(
        as(db, ADMIN_A, () =>
          db.query(`SELECT public.notify_user($1, 'account', 'Fake')`, [TEACHER_A]),
        ),
      ),
    ).toBe("42501");
    expect(
      await errorCode(
        as(db, TEACHER_A, () => db.query(`UPDATE public.notifications SET read_at = now()`)),
      ),
    ).toBe("42501");
    expect(
      await errorCode(as(db, null, () => db.query(`SELECT * FROM public.my_notifications()`))),
    ).toBe("42501");
  });

  it("links can only point inside LearnBridge", async () => {
    expect(
      await errorCode(
        db.query(
          `INSERT INTO public.notifications (user_id, category, title, link_path) VALUES ($1, 'account', 'x', '//evil.example')`,
          [TEACHER_A],
        ),
      ),
    ).toBe("23514");
    expect(
      await errorCode(
        db.query(
          `INSERT INTO public.notifications (user_id, category, title, link_path) VALUES ($1, 'account', 'x', 'https://evil.example')`,
          [TEACHER_A],
        ),
      ),
    ).toBe("23514");
  });
});

describe("read, unread and archived", () => {
  it("marks one, then all, read; unread count follows", async () => {
    await notifyDirect(TEACHER_A);
    await notifyDirect(TEACHER_A);
    const start = await unread(TEACHER_A);
    expect(start).toBeGreaterThanOrEqual(3);
    const [first] = await inbox(TEACHER_A);
    const one = await as(db, TEACHER_A, () =>
      db.query<{ n: number }>(`SELECT public.mark_notifications_read($1) AS n`, [[first!.id]]),
    );
    expect(one.rows[0]!.n).toBe(1);
    expect(await unread(TEACHER_A)).toBe(start - 1);
    expect((await inbox(TEACHER_A, true)).map((r) => r.id)).not.toContain(first!.id);

    await as(db, TEACHER_A, () =>
      db.query(`SELECT public.mark_notification_unread($1)`, [first!.id]),
    );
    expect(await unread(TEACHER_A)).toBe(start);

    await as(db, TEACHER_A, () => db.query(`SELECT public.mark_notifications_read(NULL)`));
    expect(await unread(TEACHER_A)).toBe(0);
  });

  it("can't mark or archive someone else's notification", async () => {
    const theirs = await notifyDirect(TEACHER_B);
    const marked = await as(db, TEACHER_A, () =>
      db.query<{ n: number }>(`SELECT public.mark_notifications_read($1) AS n`, [[theirs]]),
    );
    expect(marked.rows[0]!.n).toBe(0);
    const archived = await as(db, TEACHER_A, () =>
      db.query<{ n: number }>(`SELECT public.archive_notifications($1) AS n`, [[theirs]]),
    );
    expect(archived.rows[0]!.n).toBe(0);
    expect(
      await errorCode(
        as(db, TEACHER_A, () => db.query(`SELECT public.mark_notification_unread($1)`, [theirs])),
      ),
    ).toBe("LBR03");
    const { rows } = await db.query<{ read_at: string | null; archived_at: string | null }>(
      `SELECT read_at, archived_at FROM public.notifications WHERE id = $1`,
      [theirs],
    );
    expect(rows[0]).toEqual({ read_at: null, archived_at: null });
  });

  it("archived notifications leave the inbox but stay on record", async () => {
    const id = await notifyDirect(TEACHER_A);
    await as(db, TEACHER_A, () => db.query(`SELECT public.archive_notifications($1)`, [[id]]));
    expect((await inbox(TEACHER_A)).map((r) => r.id)).not.toContain(id);
    const { rows } = await db.query(`SELECT 1 FROM public.notifications WHERE id = $1`, [id]);
    expect(rows).toHaveLength(1);
  });

  it("pages newest first", async () => {
    for (let i = 0; i < 4; i++) await notifyDirect(TEACHER_A);
    const all = await inbox(TEACHER_A);
    const page1 = await as(db, TEACHER_A, () =>
      db.query<Row & { created_at: string }>(
        `SELECT * FROM public.my_notifications(false, NULL, NULL, 2)`,
      ),
    );
    expect(page1.rows.map((r) => r.id)).toEqual(all.slice(0, 2).map((r) => r.id));
    const last = page1.rows[1]!;
    const page2 = await as(db, TEACHER_A, () =>
      db.query<Row>(`SELECT * FROM public.my_notifications(false, $1, $2, 2)`, [
        last.created_at,
        last.id,
      ]),
    );
    expect(page2.rows.map((r) => r.id)).toEqual(all.slice(2, 4).map((r) => r.id));
  });
});

describe("preferences and delivery events", () => {
  const setPref = (user: string, category: string, channel: string, enabled: boolean) =>
    as(db, user, () =>
      db.query(`SELECT public.set_notification_preference($1, $2, $3)`, [
        category,
        channel,
        enabled,
      ]),
    );

  it("shows defaults for every category and channel", async () => {
    const { rows } = await as(db, TEACHER_A, () =>
      db.query<{ category: string; channel: string; enabled: boolean; mandatory: boolean }>(
        `SELECT * FROM public.my_notification_preferences()`,
      ),
    );
    expect(rows).toHaveLength(5 * 4);
    const pick = (c: string, ch: string) =>
      rows.find((r) => r.category === c && r.channel === ch)?.enabled;
    expect(pick("account", "in_app")).toBe(true);
    expect(pick("announcements", "email")).toBe(true);
    expect(pick("learning", "email")).toBe(false);
    expect(pick("school", "sms")).toBe(false);
    expect(rows.find((r) => r.category === "account")?.mandatory).toBe(true);
  });

  it("in-app is delivered; email queued by default; SMS and WhatsApp skipped", async () => {
    const id = await notifyDirect(TEACHER_A);
    expect(await deliveries(id)).toEqual({
      email: ["queued", null],
      in_app: ["delivered", null],
      sms: ["skipped", "preference_off"],
      whatsapp: ["skipped", "preference_off"],
    });
  });

  it("turning a channel off skips it; turning in-app off keeps it out of the inbox", async () => {
    await setPref(TEACHER_A, "announcements", "email", false);
    await setPref(TEACHER_A, "announcements", "in_app", false);
    const id = await notifyDirect(TEACHER_A);
    expect(await deliveries(id)).toMatchObject({
      email: ["skipped", "preference_off"],
      in_app: ["skipped", "preference_off"],
    });
    expect((await inbox(TEACHER_A)).map((r) => r.id)).not.toContain(id);
  });

  it("SMS needs the profile's SMS choice and a number; email needs the email choice", async () => {
    await setPref(TEACHER_A, "announcements", "sms", true);
    let id = await notifyDirect(TEACHER_A);
    expect((await deliveries(id))["sms"]).toEqual(["skipped", "contact_off"]);
    await db.query(
      `UPDATE public.profiles SET phone = '+27821234567', contact_sms = true, contact_email = false WHERE id = $1`,
      [TEACHER_A],
    );
    id = await notifyDirect(TEACHER_A);
    expect(await deliveries(id)).toMatchObject({
      sms: ["queued", null],
      email: ["skipped", "contact_off"],
    });
  });

  it("nothing is queued outside the app for a suspended account", async () => {
    await as(db, PLATFORM, () =>
      db.query(`SELECT public.admin_set_account_status($1, 'suspended', 'Testing suspension')`, [
        TEACHER_A,
      ]),
    );
    const id = await notifyDirect(TEACHER_A);
    expect((await deliveries(id))["email"]).toEqual(["skipped", "account_inactive"]);
  });

  it("account notices always show in the app; unknown kinds are refused", async () => {
    expect(await errorCode(setPref(TEACHER_A, "account", "in_app", false))).toBe("LBRN3");
    await setPref(TEACHER_A, "account", "email", false);
    expect(await errorCode(setPref(TEACHER_A, "gossip", "email", true))).toBe("LBRN4");
    expect(await errorCode(setPref(TEACHER_A, "school", "pigeon", true))).toBe("LBRN4");
    expect(
      await errorCode(
        as(db, null, () =>
          db.query(`SELECT public.set_notification_preference('school', 'email', true)`),
        ),
      ),
    ).toBe("42501");
  });

  it("people can't read someone else's preferences or deliveries", async () => {
    await setPref(TEACHER_B, "school", "email", false);
    const prefs = await as(db, TEACHER_A, () =>
      db.query(`SELECT * FROM public.notification_preferences`),
    );
    expect(prefs.rows).toHaveLength(0);
    const theirs = await notifyDirect(TEACHER_B);
    const seen = await as(db, TEACHER_A, () =>
      db.query(`SELECT * FROM public.notification_deliveries WHERE notification_id = $1`, [theirs]),
    );
    expect(seen.rows).toHaveLength(0);
  });
});

describe("notices to roles", () => {
  it("a school admin reaches the chosen roles at their school only", async () => {
    await claimAndRegisterChild();
    const { rows } = await send(ADMIN_A, schoolA, ["teacher", "parent"]);
    expect(rows[0]!.recipient_count).toBe(2);
    const titleIn = async (user: string) =>
      (await inbox(user)).some((r) => r.title === "Sports day on Friday");
    expect(await titleIn(TEACHER_A)).toBe(true);
    expect(await titleIn(PARENT)).toBe(true);
    expect(await titleIn(TEACHER_B)).toBe(false);
    expect(await titleIn(ADMIN_B)).toBe(false);
    expect(await titleIn(ADMIN_A)).toBe(false); // not the sender

    const notice = (await inbox(TEACHER_A)).find((r) => r.entity_type === "notice");
    expect(notice).toMatchObject({
      category: "announcements",
      entity_id: rows[0]!.notice_id,
      institution_name: "Greenridge",
    });
    const audit = await db.query(
      `SELECT actor_role, after FROM public.audit_log WHERE action = 'notice.send' AND entity_id = $1`,
      [rows[0]!.notice_id],
    );
    expect(audit.rows[0]).toEqual({
      actor_role: "school_admin",
      after: { roles: ["teacher", "parent"], recipients: 2 },
    });
  });

  it("teachers, other schools and signed-out visitors can't send", async () => {
    expect(await errorCode(send(TEACHER_A, schoolA, ["parent"]))).toBe("42501");
    expect(await errorCode(send(ADMIN_B, schoolA, ["parent"]))).toBe("42501");
    expect(await errorCode(send(ADMIN_A, null, ["teacher"]))).toBe("42501");
    expect(
      await errorCode(
        as(db, null, () =>
          db.query(
            `SELECT * FROM public.send_notice($1, ARRAY['teacher']::public.app_role[], 'Hello', 'Hi')`,
            [schoolA],
          ),
        ),
      ),
    ).toBe("42501");
  });

  it("checks the audience, title, message and link", async () => {
    const hint = async (p: Promise<unknown>) => {
      try {
        await p;
        return undefined;
      } catch (error) {
        const e = error as { code?: string; hint?: string };
        return `${e.code}:${e.hint}`;
      }
    };
    expect(await hint(send(ADMIN_A, schoolA, ["platform_admin"]))).toBe("LBRN1:audience");
    expect(await hint(send(ADMIN_A, schoolA, []))).toBe("LBRN1:audience");
    expect(await hint(send(ADMIN_A, schoolA, ["teacher"], "Hi"))).toBe("LBRN1:title");
    expect(await hint(send(ADMIN_A, schoolA, ["teacher"], "Hello all", "  "))).toBe("LBRN1:body");
    expect(
      await hint(send(ADMIN_A, schoolA, ["teacher"], "Hello all", "Hi", "https://evil.example")),
    ).toBe("LBRN1:link");
    expect(
      await hint(send(ADMIN_A, schoolA, ["teacher"], "Hello all", "Hi", "//evil.example")),
    ).toBe("LBRN1:link");
    const ok = await send(ADMIN_A, schoolA, ["teacher"], "Hello all", "Hi", "/teach/timetable");
    expect(ok.rows[0]!.recipient_count).toBe(1);
  });

  it("stops after 10 notices an hour from one sender", async () => {
    for (let i = 0; i < 10; i++) await send(ADMIN_A, schoolA, ["teacher"], `Notice ${i + 1}`);
    expect(await errorCode(send(ADMIN_A, schoolA, ["teacher"], "Notice 11"))).toBe("LBRN2");
  });

  it("a notice to a role disappears when the person loses that role", async () => {
    await send(ADMIN_A, schoolA, ["teacher"]);
    expect((await inbox(TEACHER_A)).some((r) => r.entity_type === "notice")).toBe(true);
    const before = await unread(TEACHER_A);
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM public.institution_memberships WHERE user_id = $1`,
      [TEACHER_A],
    );
    await as(db, ADMIN_A, () =>
      db.query(`SELECT public.set_staff_status($1, 'removed', 'Left the school')`, [rows[0]!.id]),
    );
    expect((await inbox(TEACHER_A)).some((r) => r.entity_type === "notice")).toBe(false);
    expect(await unread(TEACHER_A)).toBe(before - 1);
    const direct = await as(db, TEACHER_A, () =>
      db.query(`SELECT 1 FROM public.notifications WHERE entity_type = 'notice'`),
    );
    expect(direct.rows).toHaveLength(0);
    // Notices meant for the person whatever their role (the invitation) stay.
    expect((await inbox(TEACHER_A)).some((r) => r.entity_type === "invitation")).toBe(true);
  });

  it("a platform notice reaches a role at every school", async () => {
    const { rows } = await send(PLATFORM, null, ["school_admin"], "Maintenance on Sunday");
    expect(rows[0]!.recipient_count).toBe(2);
    for (const admin of [ADMIN_A, ADMIN_B]) {
      expect((await inbox(admin)).some((r) => r.title === "Maintenance on Sunday")).toBe(true);
    }
    expect((await inbox(TEACHER_A)).some((r) => r.title === "Maintenance on Sunday")).toBe(false);
  });

  it("admins see what they sent and how many read it; nobody else does", async () => {
    const { rows } = await send(ADMIN_A, schoolA, ["teacher"]);
    const [notice] = (await inbox(TEACHER_A)).filter((r) => r.entity_type === "notice");
    await as(db, TEACHER_A, () =>
      db.query(`SELECT public.mark_notifications_read($1)`, [[notice!.id]]),
    );
    const list = await as(db, ADMIN_A, () =>
      db.query<{ id: string; recipient_count: number; read_count: number; sent_by_email: string }>(
        `SELECT * FROM public.sent_notices($1)`,
        [schoolA],
      ),
    );
    expect(list.rows[0]).toMatchObject({
      id: rows[0]!.notice_id,
      recipient_count: 1,
      read_count: 1,
      sent_by_email: "head@school-a.test",
    });
    expect(
      await errorCode(
        as(db, ADMIN_B, () => db.query(`SELECT * FROM public.sent_notices($1)`, [schoolA])),
      ),
    ).toBe("42501");
    expect(
      await errorCode(
        as(db, TEACHER_A, () => db.query(`SELECT * FROM public.sent_notices($1)`, [schoolA])),
      ),
    ).toBe("42501");
    expect(
      await errorCode(as(db, ADMIN_A, () => db.query(`SELECT * FROM public.sent_notices(NULL)`))),
    ).toBe("42501");
    const table = await as(db, ADMIN_B, () =>
      db.query(`SELECT * FROM public.notification_broadcasts`),
    );
    expect(table.rows).toHaveLength(0);
  });
});
