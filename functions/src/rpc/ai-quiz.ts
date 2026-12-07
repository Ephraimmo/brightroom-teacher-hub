/**
 * Source permissions for AI quiz drafts (tracker P10-03). The web server asks
 * ai_quiz_check as the teacher before every quiz request:
 *   - the teacher must be able to add to that grade and subject (they teach
 *     it, or they're the school's admin), the same rule as adding a resource;
 *   - notes to draft from must be a resource of that school, grade and
 *     subject, not archived, and either the teacher's own or one with a
 *     recorded licence (P5-11). Without a licence, someone else's material
 *     isn't sent to an AI service.
 * It returns the notes' text for the request; the drafts themselves are
 * never stored until the teacher saves them in the question bank.
 *
 * Not tested (developed only).
 */
import { requireUser } from "./auth.js";
import { getRow, str, trimmed } from "./core.js";
import { fail } from "./fail.js";
import { canAddResource } from "./resources.js";
import type { RpcHandler } from "./types.js";

/** The licences recorded in P5-11 (papers.ts LICENCES): all allow classroom use. */
const LICENSED = new Set([
  "own_work",
  "school_licensed",
  "dbe_published",
  "cc_by",
  "cc_by_sa",
  "cc_by_nc",
  "public_domain",
  "permission",
]);
const MAX_SOURCE_CHARS = 12_000;

/** ai_quiz_check(p_institution_id, p_grade, p_subject, p_resource_id) */
const aiQuizCheck: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const school = trimmed(ctx.args["p_institution_id"]);
  const grade = trimmed(ctx.args["p_grade"]);
  const subject = trimmed(ctx.args["p_subject"]);
  if (!school || !grade || !subject || !(await canAddResource(ctx, school, grade, subject))) {
    fail("42501", "Only teachers of this grade and subject can do this");
  }
  const resourceId = str(ctx.args["p_resource_id"]);
  if (!resourceId) return { source: null };
  const r = await getRow("resources", resourceId);
  if (!r || r["institution_id"] !== school || r["archived_at"]) fail("LBR03", "Notes not found");
  if (r["grade_code"] !== grade || r["subject_code"] !== subject) {
    fail("LBRA2", "Those notes are for another grade or subject");
  }
  if (r["owner_user_id"] !== uid && !LICENSED.has(String(r["licence"] ?? ""))) {
    fail("LBRA3", "Record the licence for those notes before using them with AI");
  }
  const parts = [r["description"], r["notes"]].map((v) => trimmed(v)).filter(Boolean);
  const text = parts.join("\n\n").slice(0, MAX_SOURCE_CHARS);
  if (text.length < 40) fail("LBRA4", "Those notes have no text to work from");
  return { source: { title: String(r["title"]), topic: r["topic"] ?? null, text } };
};

export const AI_QUIZ_HANDLERS: Record<string, RpcHandler> = {
  ai_quiz_check: aiQuizCheck,
};
