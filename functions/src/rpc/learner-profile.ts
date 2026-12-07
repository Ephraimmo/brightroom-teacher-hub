/**
 * Learner profiles: db/pending/P3-11-learner-profiles.sql (stage F2).
 *
 * learner_profile() returns what one person may see about one learner:
 *   school  (school admin / platform admin) everything at their schools
 *   teacher learners in classes they teach now: no birth date, no parents
 *   parent  their own child, and only their own link
 *   self    the learner themself, without parents
 * Anyone else gets "not found". attendance, work and results stay empty
 * until P6-09, P7 and P8 fill them.
 */
import { col, getRow, isAccountActive, isPlatformAdmin, rows, type Row } from "./core.js";
import { fail } from "./fail.js";
import { enrolmentsOf, isLinkedParent, learnerRow, subjectRow } from "./learners.js";
import { taughtClassesOf } from "./teaching.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcHandler } from "./types.js";

type View = "school" | "teacher" | "parent" | "self";

const learnerProfile: RpcHandler = async (ctx) => {
  const learnerId = String(ctx.args["p_learner_id"] ?? "").trim();
  const l = learnerId ? await learnerRow(learnerId) : null;
  if (!l || !ctx.uid || !(await isAccountActive(ctx.uid))) fail("LBR03", "Learner not found");

  const enrolments = await enrolmentsOf(learnerId);
  let view: View;
  let schools: string[];
  let taught: Row[] = [];
  const adminSchools: string[] = [];
  for (const id of new Set(enrolments.map((e) => String(e["institution_id"])))) {
    if (await isSchoolAdmin(ctx, id)) adminSchools.push(id);
  }
  // Guardian links are needed for the parent view and its guardians list.
  const links = await rows(col("learner_guardians").where("learner_id", "==", learnerId));
  const linkGuardians = new Map<string, Row | null>();
  for (const link of links) {
    const gid = String(link["guardian_id"]);
    linkGuardians.set(gid, await getRow("guardians", gid));
  }

  if (await isPlatformAdmin(ctx)) {
    view = "school";
    schools = [...new Set(enrolments.map((e) => String(e["institution_id"])))];
  } else if (adminSchools.length > 0) {
    view = "school";
    schools = adminSchools;
  } else if (l["user_id"] === ctx.uid) {
    view = "self";
    schools = enrolments
      .filter((e) => e["status"] === "active")
      .map((e) => String(e["institution_id"]));
  } else if (await isLinkedParent(ctx, learnerId)) {
    view = "parent";
    schools = [
      ...new Set(
        [...linkGuardians.values()]
          .filter((g) => g && g["user_id"] === ctx.uid && g["status"] === "active")
          .map((g) => String(g!["institution_id"])),
      ),
    ];
  } else if ((taught = await taughtClassesOf(ctx, learnerId)).length > 0) {
    view = "teacher";
    schools = [...new Set(taught.map((a) => String(a["institution_id"])))];
  } else {
    return fail("LBR03", "Learner not found");
  }

  const memberships = await rows(col("class_memberships").where("learner_id", "==", learnerId));
  const classes = new Map<string, Row | null>();
  for (const m of memberships) {
    const id = String(m["class_id"]);
    if (!classes.has(id)) classes.set(id, await getRow("classes", id));
  }

  const schoolOut = [];
  for (const id of schools) {
    const inst = await getRow("institutions", id);
    if (!inst) continue;
    const here = memberships.filter((m) => m["institution_id"] === id);
    const current = here.find((m) => m["ended_on"] == null);
    let classHistory: unknown[] = [];
    if (view !== "teacher") {
      const hist = [];
      for (const m of here) {
        const c = classes.get(String(m["class_id"])) ?? null;
        const y = c ? await getRow("academic_years", String(c["academic_year_id"])) : null;
        hist.push({
          class: c?.["name"] ?? null,
          year: y?.["label"] ?? null,
          started_on: m["started_on"],
          ended_on: m["ended_on"] ?? null,
        });
      }
      classHistory = hist.sort((a, b) => String(b.started_on).localeCompare(String(a.started_on)));
    }
    let taughtByMe: string[] = [];
    if (view === "teacher") {
      const names = new Set<string>();
      for (const a of taught.filter((x) => x["institution_id"] === id)) {
        names.add((await subjectRow(String(a["subject_code"])))?.name ?? String(a["subject_code"]));
      }
      taughtByMe = [...names].sort();
    }
    schoolOut.push({
      institution_id: id,
      name: inst["name"],
      enrolled: enrolments.some((e) => e["institution_id"] === id && e["status"] === "active"),
      class: current ? (classes.get(String(current["class_id"]))?.["name"] ?? null) : null,
      enrolments:
        view === "school"
          ? enrolments
              .filter((e) => e["institution_id"] === id)
              .sort((a, b) => String(b["enrolled_on"]).localeCompare(String(a["enrolled_on"])))
              .map((e) => ({
                status: e["status"],
                enrolled_on: e["enrolled_on"],
                ended_on: e["ended_on"] ?? null,
                ended_reason: e["ended_reason"] ?? null,
              }))
          : [],
      class_history: classHistory,
      taught_by_me: taughtByMe,
    });
  }
  schoolOut.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  const subjectList = [];
  for (const ls of await rows(col("learner_subjects").where("learner_id", "==", learnerId))) {
    const s = await subjectRow(String(ls["subject_code"]));
    if (s && (s.institution_id === null || schools.includes(s.institution_id))) subjectList.push(s);
  }
  subjectList.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

  let guardians: unknown[] = [];
  if (view === "school" || view === "parent") {
    const list = links
      .map((link) => ({ link, g: linkGuardians.get(String(link["guardian_id"])) ?? null }))
      .filter(({ g }) =>
        g && view === "school"
          ? schools.includes(String(g["institution_id"]))
          : g?.["user_id"] === ctx.uid && g?.["status"] === "active",
      )
      .map(({ link, g }) => ({
        name: `${g!["first_name"]} ${g!["last_name"]}`,
        relationship: link["relationship"] ?? g!["relationship"],
        is_primary: link["is_primary"] === true,
        last: String(g!["last_name"]),
      }));
    if (view === "school") {
      list.sort(
        (a, b) => Number(b.is_primary) - Number(a.is_primary) || a.last.localeCompare(b.last),
      );
    }
    guardians = list.map(({ last: _l, ...rest }) => rest);
  }

  return {
    view,
    id: l.id,
    learner_number: l["learner_number"],
    first_name: l["first_name"],
    last_name: l["last_name"],
    preferred_name: l["preferred_name"] ?? null,
    grade_code: l["grade_code"],
    learning_mode: l["learning_mode"],
    date_of_birth: view === "teacher" ? null : (l["date_of_birth"] ?? null),
    home_language: view === "teacher" ? null : (l["home_language"] ?? null),
    schools: schoolOut,
    subjects: subjectList.map((s) => s.name),
    guardians,
    attendance: [],
    work: [],
    results: [],
  };
};

const myLearnerId: RpcHandler = async (ctx) => {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) return null;
  const mine = await rows(col("learners").where("user_id", "==", ctx.uid).limit(1));
  return mine[0]?.id ?? null;
};

export const LEARNER_PROFILE_HANDLERS: Record<string, RpcHandler> = {
  learner_profile: learnerProfile,
  my_learner_id: myLearnerId,
};
