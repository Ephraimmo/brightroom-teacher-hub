/**
 * Bulk learner import: db/pending/P3-07-learner-import.sql (stage F2).
 *
 * Collections: learner_imports/{id}, learner_import_rows/{import_id_line}.
 * Each row goes through the same register_learner / add_guardian /
 * issue_link_code handlers, so every rule is checked again. A row that fails
 * is reported and the others carry on. A retried batch skips lines already done.
 */
import { emailsOf } from "./accounts.js";
import {
  blankNull,
  col,
  db,
  docId,
  getRow,
  iso,
  isPlatformAdmin,
  newId,
  now,
  ref,
  rows,
  str,
  trimmed,
  writeAudit,
} from "./core.js";
import { fail, RpcFailure } from "./fail.js";
import { GUARDIAN_HANDLERS } from "./guardians.js";
import { LEARNER_HANDLERS } from "./learners.js";
import { LINK_CHILDREN_HANDLERS } from "./link-children.js";
import { requireSchoolAdmin } from "./school-settings.js";
import { isSchoolAdmin } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const startLearnerImport: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  const actor = await requireSchoolAdmin(ctx, institutionId);
  const total = ctx.args["p_total_rows"];
  const rejected = [
    ...new Set(
      (Array.isArray(ctx.args["p_rejected_lines"]) ? ctx.args["p_rejected_lines"] : []).map(Number),
    ),
  ].filter(Number.isInteger);
  if (
    typeof total !== "number" ||
    !Number.isInteger(total) ||
    total < 1 ||
    total > 1000 ||
    rejected.length > total
  ) {
    fail("LBR76", "An import holds 1 to 1000 rows");
  }
  const id = newId();
  await db().runTransaction(async (tx) => {
    tx.create(ref("learner_imports", id), {
      id,
      institution_id: institutionId,
      file_name: (blankNull(ctx.args["p_file_name"]) ?? "learners.csv").slice(0, 200),
      total_rows: total,
      created_count: 0,
      failed_count: rejected.length,
      created_by: ctx.uid,
      created_at: now(),
      finished_at: null,
    });
    for (const line of rejected.filter((l) => l >= 2)) {
      tx.create(ref("learner_import_rows", docId(id, line)), {
        import_id: id,
        line,
        status: "failed",
        learner_id: null,
        error_code: "LBR79",
        error_hint: null,
      });
    }
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: actor,
        institution_id: institutionId,
        action: "learner.import_start",
        entity_type: "learner_import",
        entity_id: id,
        after: { rows: total, rejected: rejected.length },
      },
      tx,
    );
  });
  return id;
};

const call = (name: string, ctx: RpcContext, args: Record<string, unknown>) => {
  const handler = { ...GUARDIAN_HANDLERS, ...LEARNER_HANDLERS, ...LINK_CHILDREN_HANDLERS }[name];
  if (!handler) throw new Error(`Missing handler ${name}`);
  return handler({ ...ctx, args });
};

/** import_guardian(): match by email, then mobile; else add a new record. */
async function importGuardian(ctx: RpcContext, institutionId: string, g: Record<string, unknown>) {
  const email = trimmed(g["email"]).toLowerCase() || null;
  const phone = trimmed(g["phone"]) || null;
  const active = col("guardians")
    .where("institution_id", "==", institutionId)
    .where("status", "==", "active");
  if (email) {
    const found = await rows(active.where("email", "==", email).limit(1));
    if (found[0]) return String(found[0].id);
  }
  if (phone) {
    const found = (await rows(active.where("phone", "==", phone))).sort((a, b) =>
      String(iso(a["created_at"])).localeCompare(String(iso(b["created_at"]))),
    );
    if (found[0]) return String(found[0].id);
  }
  if (!trimmed(g["first_name"]) || !trimmed(g["last_name"]) || !str(g["relationship"])) {
    fail("LBR74", "New parent needs a name and relationship", "guardian");
  }
  return String(
    await call("add_guardian", ctx, {
      p_institution_id: institutionId,
      p_first_name: g["first_name"],
      p_last_name: g["last_name"],
      p_relationship: g["relationship"],
      p_email: email,
      p_phone: phone,
      p_language: "en",
      p_contact_email: email !== null,
      p_contact_sms: email === null,
      p_contact_whatsapp: false,
    }),
  );
}

const importLearnerRows: RpcHandler = async (ctx) => {
  const importId = trimmed(ctx.args["p_import_id"]);
  const imp = await getRow("learner_imports", importId);
  if (
    !imp ||
    imp["finished_at"] != null ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(imp["institution_id"]))))
  ) {
    fail("LBR76", "Import not found or finished");
  }
  const input = ctx.args["p_rows"];
  if (!Array.isArray(input) || input.length > 100) fail("LBR76", "Send at most 100 rows at a time");
  const institutionId = String(imp["institution_id"]);
  const makeCodes = ctx.args["p_make_codes"] === true;
  const results: Record<string, unknown>[] = [];
  let created = 0;
  let failed = 0;

  for (const raw of input as Record<string, unknown>[]) {
    const line = Number(raw?.["line"]);
    if (!Number.isInteger(line) || line < 2) continue;
    const rowRef = ref("learner_import_rows", docId(importId, line));
    if ((await rowRef.get()).exists) continue; // a retried batch
    try {
      const g = raw["guardian"];
      const guardianId =
        g && typeof g === "object" && !Array.isArray(g)
          ? await importGuardian(ctx, institutionId, g as Record<string, unknown>)
          : null;
      const reg = (await call("register_learner", ctx, {
        p_institution_id: institutionId,
        p_first_name: raw["first_name"],
        p_last_name: raw["last_name"],
        p_preferred_name: raw["preferred_name"],
        p_date_of_birth: raw["date_of_birth"],
        p_grade_code: raw["grade_code"],
        p_category: blankNull(raw["category"]) ?? "school_learner",
        p_learning_mode: blankNull(raw["learning_mode"]) ?? "in_person",
        p_home_language: blankNull(raw["home_language"]),
        p_guardian_ids: guardianId ? [guardianId] : [],
        p_primary_guardian: guardianId,
        p_subject_codes: Array.isArray(raw["subject_codes"]) ? raw["subject_codes"] : [],
        p_consent_confirmed: true,
      })) as { id: string; learner_number: string }[];
      const learner = reg[0]!;
      let code: string | null = null;
      if (makeCodes) {
        const issued = (await call("issue_link_code", ctx, {
          p_learner_id: learner.id,
          p_institution_id: institutionId,
        })) as { code: string }[];
        code = issued[0]?.code ?? null;
      }
      await rowRef.create({
        import_id: importId,
        line,
        status: "created",
        learner_id: learner.id,
        error_code: null,
        error_hint: null,
      });
      created++;
      results.push({
        line,
        status: "created",
        learner_number: learner.learner_number,
        link_code: code,
        error_code: null,
        error_hint: null,
      });
    } catch (e) {
      const errorCode = e instanceof RpcFailure ? e.code : "XX000";
      const errorHint = e instanceof RpcFailure ? e.hint : null;
      await rowRef.create({
        import_id: importId,
        line,
        status: "failed",
        learner_id: null,
        error_code: errorCode,
        error_hint: errorHint,
      });
      failed++;
      results.push({
        line,
        status: "failed",
        learner_number: null,
        link_code: null,
        error_code: errorCode,
        error_hint: errorHint,
      });
    }
  }

  const handled = (await rows(col("learner_import_rows").where("import_id", "==", importId)))
    .length;
  await db().runTransaction(async (tx) => {
    const fresh = await getRow("learner_imports", importId, tx);
    tx.update(ref("learner_imports", importId), {
      created_count: Number(fresh?.["created_count"] ?? 0) + created,
      failed_count: Number(fresh?.["failed_count"] ?? 0) + failed,
      finished_at: handled >= Number(imp["total_rows"]) ? now() : null,
    });
    writeAudit(
      {
        actor_user_id: ctx.uid,
        actor_role: (await isPlatformAdmin(ctx)) ? "platform_admin" : "school_admin",
        institution_id: institutionId,
        action: "learner.import_batch",
        entity_type: "learner_import",
        entity_id: importId,
        after: { created, failed },
      },
      tx,
    );
  });
  return results;
};

const schoolLearnerImports: RpcHandler = async (ctx) => {
  const institutionId = trimmed(ctx.args["p_institution_id"]);
  await requireSchoolAdmin(ctx, institutionId);
  const list = (await rows(col("learner_imports").where("institution_id", "==", institutionId)))
    .sort((a, b) => String(iso(b["created_at"])).localeCompare(String(iso(a["created_at"]))))
    .slice(0, 50);
  const emails = await emailsOf(list.map((i) => String(i["created_by"] ?? "")));
  return list.map((i) => ({
    id: i.id,
    file_name: i["file_name"],
    total_rows: i["total_rows"],
    created_count: i["created_count"],
    failed_count: i["failed_count"],
    created_at: iso(i["created_at"]),
    finished_at: iso(i["finished_at"]),
    created_by_email: emails.get(String(i["created_by"] ?? "")) ?? null,
  }));
};

const learnerImportReport: RpcHandler = async (ctx) => {
  const importId = trimmed(ctx.args["p_import_id"]);
  const imp = await getRow("learner_imports", importId);
  if (
    !imp ||
    !((await isPlatformAdmin(ctx)) || (await isSchoolAdmin(ctx, String(imp["institution_id"]))))
  ) {
    fail("LBR03", "Import not found");
  }
  const list = (await rows(col("learner_import_rows").where("import_id", "==", importId))).sort(
    (a, b) => Number(a["line"]) - Number(b["line"]),
  );
  const out = [];
  for (const r of list) {
    const l = r["learner_id"] ? await getRow("learners", String(r["learner_id"])) : null;
    out.push({
      line: r["line"],
      status: r["status"],
      learner_number: l?.["learner_number"] ?? null,
      first_name: l?.["first_name"] ?? null,
      last_name: l?.["last_name"] ?? null,
      error_code: r["error_code"] ?? null,
      error_hint: r["error_hint"] ?? null,
    });
  }
  return out;
};

export const LEARNER_IMPORT_HANDLERS: Record<string, RpcHandler> = {
  start_learner_import: startLearnerImport,
  import_learner_rows: importLearnerRows,
  school_learner_imports: schoolLearnerImports,
  learner_import_report: learnerImportReport,
};
