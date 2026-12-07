/**
 * Dashboards: db/pending/P4-01 .. P4-05 (stage F3).
 *
 *   admin_platform_summary    P4-01  platform admins (MFA): counts only
 *   school_dashboard_summary  P4-02  one school's admins: counts only
 *   my_teaching_alerts        P4-03  a teacher's classes: joined / left / missing subject
 *   my_learning_overview      P4-04  the signed-in learner's own learning
 *   my_family_overview        P4-05  the signed-in parent's linked children
 *
 * No person's details leave the platform and school summaries; the learner and
 * parent views show teachers by name only.
 */
import { getAuth, type UserRecord } from "firebase-admin/auth";
import { Timestamp, type Query } from "firebase-admin/firestore";

import { col, getRow, isAccountActive, iso, requirePlatformAdmin, rows, type Row } from "./core.js";
import { subjectRow } from "./learners.js";
import { GRADE_LEVELS, requireSchoolAdmin, schoolToday } from "./school-settings.js";
import { dayBefore } from "./teaching.js";
import type { RpcContext, RpcHandler } from "./types.js";

const DAY = 86_400_000;
const ago = (ms: number) => Timestamp.fromMillis(Date.now() - ms);
const count = async (q: Query) => (await q.count().get()).data().count;
const daysAgo = (n: number) => {
  let d = schoolToday();
  for (let i = 0; i < n; i++) d = dayBefore(d);
  return d;
};
const millisOf = (v: unknown) => Date.parse(iso(v) ?? "") || 0;

async function allAuthUsers(): Promise<UserRecord[]> {
  const out: UserRecord[] = [];
  let token: string | undefined;
  do {
    const page = await getAuth().listUsers(1000, token);
    out.push(...page.users);
    token = page.pageToken;
  } while (token);
  return out;
}

async function usersWithMfa(uids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < uids.length; i += 100) {
    const res = await getAuth().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
    for (const u of res.users) if ((u.multiFactor?.enrolledFactors.length ?? 0) > 0) out.add(u.uid);
  }
  return out;
}

const openInvitationCounts = async (institutionId: string | null) => {
  let q: Query = col("invitations")
    .where("accepted_at", "==", null)
    .where("revoked_at", "==", null);
  if (institutionId) q = q.where("institution_id", "==", institutionId);
  const open = (await rows(q)).filter((v) => millisOf(v["expires_at"]) > Date.now());
  return {
    open: open.length,
    expiring_soon: open.filter((v) => millisOf(v["expires_at"]) < Date.now() + 3 * DAY).length,
  };
};

// --- P4-01 ---------------------------------------------------------------------------------

const adminPlatformSummary: RpcHandler = async (ctx) => {
  await requirePlatformAdmin(ctx);
  const [users, states, profiles, userRoles, memberships, guardians, learners, institutions] =
    await Promise.all([
      allAuthUsers(),
      rows(col("account_states")),
      rows(col("profiles")),
      rows(col("user_roles")),
      rows(col("institution_memberships").where("status", "==", "active")),
      rows(col("guardians").where("status", "==", "active")),
      rows(col("learners")),
      rows(col("institutions")),
    ]);
  const status = new Map(states.map((s) => [String(s.id), String(s["status"] ?? "active")]));
  const created = new Map(profiles.map((p) => [String(p.id), millisOf(p["created_at"])]));
  const activeSchools = new Set(
    institutions.filter((i) => i["status"] === "active").map((i) => String(i.id)),
  );

  // Who holds which role, as my_roles() works it out.
  const holders: [string, string][] = [
    ...userRoles.map((r) => [String(r["user_id"]), String(r["role"])] as [string, string]),
    ...memberships
      .filter((m) => activeSchools.has(String(m["institution_id"])))
      .map((m) => [String(m["user_id"]), String(m["role"])] as [string, string]),
    ...guardians
      .filter((g) => g["user_id"] && activeSchools.has(String(g["institution_id"])))
      .map((g) => [String(g["user_id"]), "parent"] as [string, string]),
    ...learners
      .filter((l) => l["user_id"])
      .map((l) => [String(l["user_id"]), "learner"] as [string, string]),
  ];
  const statusOf = (uid: string) => status.get(uid) ?? "active";
  const anyRole = new Set(holders.map(([u]) => u));
  const activeHolders = holders.filter(([u]) => statusOf(u) === "active");
  const privileged = [
    ...new Set(
      activeHolders
        .filter(([, r]) => r === "platform_admin" || r === "school_admin")
        .map(([u]) => u),
    ),
  ];
  const withMfa = await usersWithMfa(privileged);

  const monthAgo = Date.now() - 30 * DAY;
  const [enrolments, links, classes, audit24, audit7, lastAudit] = await Promise.all([
    rows(col("enrolments").where("status", "==", "active")),
    rows(col("learner_guardians")),
    rows(col("classes").where("status", "==", "active")),
    count(col("audit_log").where("occurred_at", ">=", ago(DAY))),
    count(col("audit_log").where("occurred_at", ">=", ago(7 * DAY))),
    rows(col("audit_log").orderBy("occurred_at", "desc").limit(1)),
  ]);
  const enrolled = new Set(enrolments.map((e) => String(e["learner_id"])));
  const linked = new Set(links.map((l) => String(l["learner_id"])));
  const byStatus = (s: string) => users.filter((u) => statusOf(u.uid) === s).length;
  const schoolsBy = (s: string) => institutions.filter((i) => i["status"] === s).length;

  return {
    generated_at: new Date().toISOString(),
    accounts: {
      total: users.length,
      active: byStatus("active"),
      suspended: byStatus("suspended"),
      deactivated: byStatus("deactivated"),
      new_last_30_days: users.filter(
        (u) => (created.get(u.uid) || Date.parse(u.metadata.creationTime)) >= monthAgo,
      ).length,
      without_role: users.filter((u) => statusOf(u.uid) === "active" && !anyRole.has(u.uid)).length,
    },
    roles: Object.fromEntries(
      ["platform_admin", "school_admin", "teacher", "parent", "learner"].map((r) => [
        r,
        new Set(activeHolders.filter(([, x]) => x === r).map(([u]) => u)).size,
      ]),
    ),
    security: {
      privileged: privileged.length,
      privileged_without_mfa: privileged.filter((u) => !withMfa.has(u)).length,
    },
    schools: {
      total: institutions.length,
      pending: schoolsBy("pending"),
      active: schoolsBy("active"),
      suspended: schoolsBy("suspended"),
      closed: schoolsBy("closed"),
      new_last_30_days: institutions.filter((i) => millisOf(i["created_at"]) >= monthAgo).length,
    },
    invitations: await openInvitationCounts(null),
    learners: {
      total: learners.length,
      enrolled: learners.filter((l) => enrolled.has(String(l.id))).length,
      with_login: learners.filter((l) => l["user_id"]).length,
      without_parent: learners.filter((l) => !linked.has(String(l.id))).length,
    },
    classes: classes.length,
    activity: {
      last_24_hours: audit24,
      last_7_days: audit7,
      last_change_at: lastAudit[0] ? iso(lastAudit[0]["occurred_at"]) : null,
    },
    institutions: institutions
      .map((i) => ({
        id: i.id,
        name: i["name"],
        type: i["type"],
        status: i["status"],
        province: i["province"] ?? null,
        created_at: iso(i["created_at"]),
        staff: new Set(
          memberships.filter((m) => m["institution_id"] === i.id).map((m) => m["user_id"]),
        ).size,
        learners: enrolments.filter((e) => e["institution_id"] === i.id).length,
        classes: classes.filter((c) => c["institution_id"] === i.id).length,
      }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
  };
};

// --- P4-02 ---------------------------------------------------------------------------------

const schoolDashboardSummary: RpcHandler = async (ctx) => {
  const id = String(ctx.args["p_institution_id"] ?? "").trim();
  await requireSchoolAdmin(ctx, id);
  const at = (table: string) => col(table).where("institution_id", "==", id);
  const [
    years,
    enrolments,
    memberships,
    classesAll,
    staff,
    guardians,
    links,
    offered,
    grades,
    audit7,
    lastAudit,
  ] = await Promise.all([
    rows(at("academic_years").where("is_current", "==", true).limit(1)),
    rows(at("enrolments")),
    rows(at("class_memberships").where("ended_on", "==", null)),
    rows(at("classes").where("status", "==", "active")),
    rows(at("institution_memberships")),
    rows(at("guardians").where("status", "==", "active")),
    rows(at("learner_guardians")),
    rows(at("institution_subjects")),
    rows(at("institution_grades")),
    count(at("audit_log").where("occurred_at", ">=", ago(7 * DAY))),
    rows(at("audit_log").orderBy("occurred_at", "desc").limit(1)),
  ]);
  const year = years[0] ?? null;
  const monthAgo = daysAgo(30);
  const active = enrolments.filter((e) => e["status"] === "active");
  const learners: Row[] = [];
  for (const e of active) {
    const l = await getRow("learners", String(e["learner_id"]));
    if (l) learners.push({ ...l, enrolled_on: e["enrolled_on"] });
  }
  const placed = new Set(memberships.map((m) => String(m["learner_id"])));
  const activeGuardians = new Set(guardians.map((g) => String(g.id)));
  const withParent = new Set(
    links
      .filter((l) => activeGuardians.has(String(l["guardian_id"])))
      .map((l) => String(l["learner_id"])),
  );
  const withSubjects = new Set<string>();
  for (const l of learners) {
    if ((await count(col("learner_subjects").where("learner_id", "==", l.id).limit(1))) > 0) {
      withSubjects.add(String(l.id));
    }
  }
  const classes = classesAll
    .filter((c) => !year || c["academic_year_id"] === year.id)
    .map((c) => ({
      id: String(c.id),
      grade_code: String(c["grade_code"]),
      capacity: c["capacity"] == null ? null : Number(c["capacity"]),
      size: memberships.filter((m) => m["class_id"] === c.id).length,
    }));
  let withoutSubjects = 0;
  for (const c of classes) {
    if ((await count(col("class_subjects").where("class_id", "==", c.id).limit(1))) === 0)
      withoutSubjects++;
  }
  const staffWhere = (f: (m: Row) => boolean) =>
    new Set(staff.filter(f).map((m) => String(m["user_id"])));
  const admins = staffWhere((m) => m["role"] === "school_admin" && m["status"] === "active");
  const withMfa = await usersWithMfa([...admins]);
  const gradeCodes = new Set([
    ...grades.map((g) => String(g["grade_code"])),
    ...learners.map((l) => String(l["grade_code"])),
  ]);

  return {
    generated_at: new Date().toISOString(),
    academic_year: year?.["label"] ?? null,
    learners: {
      enrolled: learners.length,
      new_last_30_days: learners.filter((l) => String(l["enrolled_on"]) >= monthAgo).length,
      not_in_class: learners.filter((l) => !placed.has(String(l.id))).length,
      without_parent: learners.filter((l) => !withParent.has(String(l.id))).length,
      without_subjects: learners.filter((l) => !withSubjects.has(String(l.id))).length,
      with_login: learners.filter((l) => l["user_id"]).length,
      left_last_30_days: enrolments.filter(
        (e) =>
          e["status"] !== "active" && e["ended_on"] != null && String(e["ended_on"]) >= monthAgo,
      ).length,
    },
    grades: GRADE_LEVELS.filter((g) => gradeCodes.has(g.code)).map((g) => ({
      grade_code: g.code,
      label: g.label,
      learners: learners.filter((l) => l["grade_code"] === g.code).length,
      classes: classes.filter((c) => c.grade_code === g.code).length,
    })),
    staff: {
      teachers: staffWhere((m) => m["role"] === "teacher" && m["status"] === "active").size,
      admins: admins.size,
      suspended: staffWhere((m) => m["status"] === "suspended").size,
      admins_without_mfa: [...admins].filter((u) => !withMfa.has(u)).length,
    },
    invitations: await openInvitationCounts(id),
    classes: {
      active: classes.length,
      without_subjects: withoutSubjects,
      full: classes.filter((c) => c.capacity !== null && c.size >= c.capacity).length,
      learners_placed: classes.reduce((n, c) => n + c.size, 0),
    },
    parents: {
      records: guardians.length,
      with_account: guardians.filter((g) => g["user_id"]).length,
    },
    subjects_offered: new Set(offered.map((o) => String(o["subject_code"]))).size,
    activity: {
      last_7_days: audit7,
      last_change_at: lastAudit[0] ? iso(lastAudit[0]["occurred_at"]) : null,
    },
  };
};

// --- P4-03 ---------------------------------------------------------------------------------

/** My current assignments at active schools: [{class_id, subject_code}]. */
async function myCurrentTeaching(ctx: RpcContext): Promise<Row[]> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  const today = schoolToday();
  const out: Row[] = [];
  const mine = await rows(
    col("institution_memberships").where("user_id", "==", ctx.uid).where("status", "==", "active"),
  );
  for (const m of mine) {
    const inst = await getRow("institutions", String(m["institution_id"]));
    if (inst?.["status"] !== "active") continue;
    const list = await rows(col("teaching_assignments").where("membership_id", "==", m.id));
    out.push(
      ...list.filter(
        (a) =>
          String(a["starts_on"]) <= today &&
          (a["ends_on"] == null || String(a["ends_on"]) >= today),
      ),
    );
  }
  return out;
}

const learnerName = (l: Row) =>
  `${(l["preferred_name"] as string | null) || l["first_name"]} ${l["last_name"]}`;

const myTeachingAlerts: RpcHandler = async (ctx) => {
  const days = Math.max(Number(ctx.args["p_days"] ?? 14) || 14, 1);
  const since = daysAgo(days);
  const mine = await myCurrentTeaching(ctx);
  const classIds = [...new Set(mine.map((a) => String(a["class_id"])))];
  const out: Record<string, unknown>[] = [];
  for (const classId of classIds) {
    const c = await getRow("classes", classId);
    if (!c) continue;
    const members = await rows(col("class_memberships").where("class_id", "==", classId));
    for (const m of members) {
      const l = await getRow("learners", String(m["learner_id"]));
      if (!l) continue;
      const base = {
        learner_id: l.id,
        learner_name: learnerName(l),
        learner_number: l["learner_number"],
        class_id: classId,
        class_name: c["name"],
      };
      if (m["ended_on"] == null && String(m["started_on"]) >= since) {
        out.push({ kind: "joined", on_date: m["started_on"], ...base, subject_name: null });
      }
      if (m["ended_on"] != null && String(m["ended_on"]) >= since) {
        out.push({ kind: "left", on_date: m["ended_on"], ...base, subject_name: null });
      }
      if (m["ended_on"] == null) {
        const taken = new Set(
          (await rows(col("learner_subjects").where("learner_id", "==", l.id))).map((s) =>
            String(s["subject_code"]),
          ),
        );
        const codes = new Set(
          mine.filter((a) => a["class_id"] === classId).map((a) => String(a["subject_code"])),
        );
        for (const code of codes) {
          if (taken.has(code)) continue;
          const s = await subjectRow(code);
          out.push({
            kind: "missing_subject",
            on_date: null,
            ...base,
            subject_name: s?.name ?? code,
          });
        }
      }
    }
  }
  return out.sort(
    (a, b) =>
      (b["on_date"] == null ? -1 : 0) - (a["on_date"] == null ? -1 : 0) ||
      String(b["on_date"] ?? "").localeCompare(String(a["on_date"] ?? "")) ||
      String(a["class_name"]).localeCompare(String(b["class_name"])) ||
      String(a["learner_name"]).localeCompare(String(b["learner_name"])),
  );
};

// --- P4-04 / P4-05: one school's view of a learner (shared) --------------------------------

const termJson = (t: Row | undefined) =>
  t ? { number: t["number"], starts_on: t["starts_on"], ends_on: t["ends_on"] } : null;

async function learnerSchoolView(learner: Row, inst: Row, teacherFallback: string) {
  const today = schoolToday();
  const year = (
    await rows(
      col("academic_years")
        .where("institution_id", "==", inst.id)
        .where("is_current", "==", true)
        .limit(1),
    )
  )[0];
  const terms = await rows(col("terms").where("institution_id", "==", inst.id));
  const current = year
    ? terms.find(
        (t) =>
          t["academic_year_id"] === year.id &&
          String(t["starts_on"]) <= today &&
          String(t["ends_on"]) >= today,
      )
    : undefined;
  const next = terms
    .filter((t) => String(t["starts_on"]) > today)
    .sort((a, b) => String(a["starts_on"]).localeCompare(String(b["starts_on"])))[0];
  const cm = (
    await rows(
      col("class_memberships")
        .where("learner_id", "==", learner.id)
        .where("institution_id", "==", inst.id)
        .where("ended_on", "==", null)
        .limit(1),
    )
  )[0];
  const cls = cm ? await getRow("classes", String(cm["class_id"])) : null;
  const assignments = cls
    ? (await rows(col("teaching_assignments").where("class_id", "==", cls.id))).filter(
        (a) =>
          String(a["starts_on"]) <= today &&
          (a["ends_on"] == null || String(a["ends_on"]) >= today),
      )
    : [];

  const subjects = [];
  for (const ls of await rows(col("learner_subjects").where("learner_id", "==", learner.id))) {
    const s = await subjectRow(String(ls["subject_code"]));
    if (!s || (s.institution_id !== null && s.institution_id !== inst.id)) continue;
    const teachers: { role: string; name: string }[] = [];
    for (const a of assignments.filter((x) => x["subject_code"] === s.code)) {
      const m = await getRow("institution_memberships", String(a["membership_id"]));
      if (m?.["status"] !== "active") continue;
      const p = await getRow("profiles", String(m["user_id"]));
      teachers.push({
        role: String(a["role"]),
        name: String(p?.["full_name"] ?? "").trim() || teacherFallback,
      });
    }
    teachers.sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
    subjects.push({
      code: s.code,
      name: s.name,
      teachers: teachers.map((t) => t.name),
      _o: s.sort_order,
    });
  }
  subjects.sort((a, b) => a._o - b._o || a.name.localeCompare(b.name));

  return {
    institution_id: inst.id,
    name: inst["name"],
    class_name: cls?.["name"] ?? null,
    academic_year: year?.["label"] ?? null,
    term: termJson(current),
    next_term: termJson(next),
    subjects: subjects.map(({ _o, ...rest }) => rest),
  };
}

const learnerHeader = (l: Row) => ({
  first_name: l["first_name"],
  preferred_name: l["preferred_name"] ?? null,
  learner_number: l["learner_number"],
  grade_label: GRADE_LEVELS.find((g) => g.code === l["grade_code"])?.label ?? l["grade_code"],
});

const myLearningOverview: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  const l = (await rows(col("learners").where("user_id", "==", ctx.uid).limit(1)))[0];
  if (!l) return null;
  const schools = [];
  for (const e of await rows(
    col("enrolments").where("learner_id", "==", l.id).where("status", "==", "active"),
  )) {
    const inst = await getRow("institutions", String(e["institution_id"]));
    if (inst?.["status"] === "active")
      schools.push(await learnerSchoolView(l, inst, "Your teacher"));
  }
  schools.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { generated_at: new Date().toISOString(), learner: learnerHeader(l), schools };
};

const myFamilyOverview: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return [];
  // My active, claimed parent records at active schools.
  const mine = [];
  for (const g of await rows(
    col("guardians").where("user_id", "==", ctx.uid).where("status", "==", "active"),
  )) {
    const inst = await getRow("institutions", String(g["institution_id"]));
    if (inst?.["status"] === "active") mine.push({ g, inst });
  }
  // Each child: the links through my records, and the schools of those records.
  const children = new Map<string, { links: Row[]; schools: Map<string, Row> }>();
  for (const { g, inst } of mine) {
    for (const link of await rows(col("learner_guardians").where("guardian_id", "==", g.id))) {
      const id = String(link["learner_id"]);
      const entry = children.get(id) ?? { links: [], schools: new Map<string, Row>() };
      entry.links.push({ ...link, guardian_relationship: g["relationship"] });
      entry.schools.set(String(inst.id), inst);
      children.set(id, entry);
    }
  }
  const out = [];
  for (const [learnerId, { links, schools }] of children) {
    const l = await getRow("learners", learnerId);
    if (!l) continue;
    const primary = [...links].sort(
      (a, b) => Number(b["is_primary"] === true) - Number(a["is_primary"] === true),
    )[0];
    const views = [];
    for (const inst of schools.values()) {
      const view = await learnerSchoolView(l, inst, "Teacher");
      const enrolled =
        (
          await rows(
            col("enrolments")
              .where("learner_id", "==", learnerId)
              .where("institution_id", "==", inst.id)
              .where("status", "==", "active")
              .limit(1),
          )
        ).length > 0;
      const { institution_id, name, ...rest } = view;
      views.push({ institution_id, name, enrolled, ...rest });
    }
    views.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    out.push({
      learner_id: learnerId,
      relationship: primary?.["relationship"] ?? primary?.["guardian_relationship"] ?? null,
      learner: learnerHeader(l),
      schools: views,
    });
  }
  return out.sort(
    (a, b) =>
      String(a.learner.first_name).localeCompare(String(b.learner.first_name)) ||
      a.learner_id.localeCompare(b.learner_id),
  );
};

export const DASHBOARD_HANDLERS: Record<string, RpcHandler> = {
  admin_platform_summary: adminPlatformSummary,
  school_dashboard_summary: schoolDashboardSummary,
  my_teaching_alerts: myTeachingAlerts,
  my_learning_overview: myLearningOverview,
  my_family_overview: myFamilyOverview,
};
