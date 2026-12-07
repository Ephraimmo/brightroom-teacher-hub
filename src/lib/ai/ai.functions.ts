/**
 * AI server functions (tracker P10-01 to P10-03). They run on the web server,
 * where the provider key lives, and every one goes through runAi()
 * (run.server.ts): provider switch, ai_begin policy and allowance checks,
 * safety rules, the model call and the ai_finish log. Anything that goes
 * wrong comes back as { ok: false, reason }, never as a crash, so pages can
 * say AI help isn't available and carry on.
 */
import { createServerFn } from "@tanstack/react-start";

import {
  parseQuizDrafts,
  QUIZ_INSTRUCTIONS,
  QUIZ_TYPES,
  quizMessage,
  validateQuizRequest,
  type QuizRequest,
} from "@/domain/ai-quiz";
import {
  ASSISTANT_INSTRUCTIONS,
  ASSISTANT_TOOLS,
  assistantMessage,
  MAX_PASTED_CHARS,
  validateAssistantRequest,
  type AssistantRequest,
} from "@/domain/ai-assistant";
import {
  MAX_MESSAGE_CHARS,
  MAX_MESSAGES,
  type AiAudience,
  type AiFeature,
  type AiMessage,
  type TutorMode,
} from "@/domain/ai-safety";
import { DIFFICULTIES, type QuestionForm } from "@/domain/questions";
import { requireFirebaseAuth, serverRpc } from "@/integrations/firebase/auth-middleware";
import { withSafeErrors } from "@/lib/safe-error";

import type { ProviderSetup } from "./providers.server";

export interface AskAiInput {
  feature: AiFeature;
  audience: AiAudience;
  institutionId: string;
  messages: AiMessage[];
  /** Shown to the model as context, e.g. "Mathematics". */
  subject?: string | null;
  /** The subject's code: the tutor's teacher switches are per subject (P10-02). */
  subjectCode?: string | null;
  /** The tutor's mode (P10-02). */
  mode?: TutorMode | null;
  /** Upper bound on the answer's length. */
  maxTokens?: number;
}

export type AskAiResult =
  | {
      ok: true;
      text: string;
      /** "answer" from the model, or "safety" when the safety rules answered. */
      kind: "answer" | "safety";
      label: string;
      monthRemaining: number | null;
    }
  | { ok: false; reason: string };

const FEATURES: readonly AiFeature[] = ["tutor", "quiz", "assistant"];
const AUDIENCES: readonly AiAudience[] = ["learner", "teacher", "school_admin"];

export function validateAskAi(input: unknown): AskAiInput {
  const v = (input ?? {}) as Record<string, unknown>;
  const feature = FEATURES.find((f) => f === v["feature"]);
  const audience = AUDIENCES.find((a) => a === v["audience"]);
  const institutionId = typeof v["institutionId"] === "string" ? v["institutionId"] : "";
  const raw = Array.isArray(v["messages"]) ? (v["messages"] as unknown[]) : [];
  const messages: AiMessage[] = raw
    .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === "object")
    .filter(
      (m) =>
        (m["role"] === "user" || m["role"] === "assistant") && typeof m["content"] === "string",
    )
    .map((m) => ({ role: m["role"] as AiMessage["role"], content: String(m["content"]) }));
  if (!feature || !audience || !institutionId || messages.length === 0) {
    throw Object.assign(new Error("Invalid AI request"), { code: "LBR02" });
  }
  const maxTokens = typeof v["maxTokens"] === "number" ? v["maxTokens"] : 800;
  return {
    feature,
    audience,
    institutionId,
    messages: messages.slice(-MAX_MESSAGES),
    subject: typeof v["subject"] === "string" ? v["subject"].slice(0, 80) : null,
    subjectCode: typeof v["subjectCode"] === "string" ? v["subjectCode"].slice(0, 40) : null,
    mode: v["mode"] === "explain" || v["mode"] === "practice" ? v["mode"] : null,
    maxTokens: Math.min(Math.max(Math.round(maxTokens), 50), 2000),
  };
}

export const askAi = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(validateAskAi)
  .handler(({ data, context }) =>
    withSafeErrors("ai.ask", async (): Promise<AskAiResult> => {
      const last = data.messages[data.messages.length - 1]!;
      if (last.role !== "user" || !last.content.trim()) return { ok: false, reason: "empty" };
      if (last.content.length > MAX_MESSAGE_CHARS) return { ok: false, reason: "too_long" };
      const { runAi } = await import("./run.server");
      return runAi(context.idToken, data);
    }),
  );

// --- P10-03: quiz and revision drafts -------------------------------------------------------------

export type DraftQuizResult =
  | {
      ok: true;
      drafts: QuestionForm[];
      dropped: number;
      label: string;
      monthRemaining: number | null;
    }
  | { ok: false; reason: string };

export function validateDraftQuiz(input: unknown): QuizRequest {
  const v = (input ?? {}) as Record<string, unknown>;
  const s = (k: string, max: number) =>
    typeof v[k] === "string" ? (v[k] as string).slice(0, max) : "";
  const types = Array.isArray(v["types"])
    ? QUIZ_TYPES.map((t) => t.value).filter((t) => (v["types"] as unknown[]).includes(t))
    : [];
  const difficulty = DIFFICULTIES.find((d) => d.value === v["difficulty"])?.value ?? "medium";
  const r: QuizRequest = {
    institutionId: s("institutionId", 80),
    gradeCode: s("gradeCode", 20),
    gradeLabel: s("gradeLabel", 40),
    subjectCode: s("subjectCode", 40),
    subjectName: s("subjectName", 80),
    topic: s("topic", 200),
    resourceId: typeof v["resourceId"] === "string" && v["resourceId"] ? v["resourceId"] : null,
    count: typeof v["count"] === "number" ? Math.round(v["count"]) : 0,
    types,
    difficulty,
  };
  if (!r.institutionId || Object.keys(validateQuizRequest(r)).length > 0) {
    throw Object.assign(new Error("Invalid quiz request"), { code: "LBR02" });
  }
  return r;
}

/**
 * Drafts quiz questions for a teacher. Checks the teacher teaches that grade
 * and subject and may use the chosen notes (ai_quiz_check), then makes one AI
 * request. Nothing is saved: the teacher reviews each draft and saves it to
 * the question bank.
 */
export const draftQuiz = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(validateDraftQuiz)
  .handler(({ data, context }) =>
    withSafeErrors("ai.draft_quiz", async (): Promise<DraftQuizResult> => {
      const check = await serverRpc<{ source: { title: string; text: string } | null }>(
        context.idToken,
        "ai_quiz_check",
        {
          p_institution_id: data.institutionId,
          p_grade: data.gradeCode,
          p_subject: data.subjectCode,
          p_resource_id: data.resourceId,
        },
      );
      if (check.error || !check.data) {
        return { ok: false, reason: sourceReason(check.error?.code) };
      }
      const { runAi } = await import("./run.server");
      const result = await runAi(context.idToken, {
        feature: "quiz",
        audience: "teacher",
        institutionId: data.institutionId,
        subject: data.subjectName,
        messages: [{ role: "user", content: quizMessage(data, check.data.source) }],
        maxTokens: 2000,
        extraSystem: QUIZ_INSTRUCTIONS,
      });
      if (!result.ok) return result;
      if (result.kind !== "answer") return { ok: false, reason: "unavailable" };
      const parsed = parseQuizDrafts(
        result.text,
        {
          gradeCode: data.gradeCode,
          subjectCode: data.subjectCode,
          topic: data.topic.trim() || check.data.source?.title || "",
          difficulty: data.difficulty,
        },
        data.types,
      );
      if (parsed.drafts.length === 0) return { ok: false, reason: "no_drafts" };
      return {
        ok: true,
        drafts: parsed.drafts,
        dropped: parsed.dropped,
        label: result.label,
        monthRemaining: result.monthRemaining,
      };
    }),
  );

// --- P10-04: the teacher assistant ---------------------------------------------------------------

export type AssistTeacherResult =
  | { ok: true; text: string; label: string; monthRemaining: number | null }
  | { ok: false; reason: string };

export function validateAssistTeacher(input: unknown): AssistantRequest {
  const v = (input ?? {}) as Record<string, unknown>;
  const s = (k: string, max: number) =>
    typeof v[k] === "string" ? (v[k] as string).slice(0, max) : "";
  const tool = ASSISTANT_TOOLS.find((t) => t.value === v["tool"])?.value;
  const r: AssistantRequest = {
    tool: tool ?? "summary",
    institutionId: s("institutionId", 80),
    gradeCode: s("gradeCode", 20),
    gradeLabel: s("gradeLabel", 40),
    subjectCode: s("subjectCode", 40),
    subjectName: s("subjectName", 80),
    topic: s("topic", 200),
    minutes: typeof v["minutes"] === "number" ? Math.round(v["minutes"]) : null,
    resourceId: typeof v["resourceId"] === "string" && v["resourceId"] ? v["resourceId"] : null,
    work: s("work", MAX_PASTED_CHARS),
    criteria: s("criteria", 2000),
  };
  if (!tool || !r.institutionId || Object.keys(validateAssistantRequest(r)).length > 0) {
    throw Object.assign(new Error("Invalid assistant request"), { code: "LBR02" });
  }
  return r;
}

/**
 * Lesson plans, summaries and draft feedback for teachers. The same grade,
 * subject and notes checks as quiz drafts (ai_quiz_check); no learner data is
 * looked up or sent. The result is a draft the teacher edits and keeps.
 */
export const assistTeacher = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(validateAssistTeacher)
  .handler(({ data, context }) =>
    withSafeErrors("ai.assist_teacher", async (): Promise<AssistTeacherResult> => {
      const check = await serverRpc<{ source: { title: string; text: string } | null }>(
        context.idToken,
        "ai_quiz_check",
        {
          p_institution_id: data.institutionId,
          p_grade: data.gradeCode,
          p_subject: data.subjectCode,
          p_resource_id: data.tool === "feedback" ? null : data.resourceId,
        },
      );
      if (check.error || !check.data) return { ok: false, reason: sourceReason(check.error?.code) };
      const { runAi } = await import("./run.server");
      const result = await runAi(context.idToken, {
        feature: "assistant",
        audience: "teacher",
        institutionId: data.institutionId,
        subject: data.subjectName,
        messages: [{ role: "user", content: assistantMessage(data, check.data.source) }],
        maxTokens: data.tool === "lesson_plan" ? 1800 : 1000,
        extraSystem: ASSISTANT_INSTRUCTIONS[data.tool],
      });
      if (!result.ok) return result;
      return {
        ok: true,
        text: result.text,
        label: result.label,
        monthRemaining: result.monthRemaining,
      };
    }),
  );

/** ai_quiz_check's refusal, as a reason the page can explain. */
function sourceReason(code: string | undefined): string {
  switch (code) {
    case "LBRA2":
      return "source_mismatch";
    case "LBRA3":
      return "source_licence";
    case "LBRA4":
      return "source_empty";
    case "42501":
      return "not_teacher";
    case "LBR03":
      return "source_missing";
    default:
      return "unavailable";
  }
}

/** Platform admins: which provider the server is set to, and whether its key is there. */
export const aiProviderStatus = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(({ context }) =>
    withSafeErrors("ai.provider_status", async (): Promise<ProviderSetup> => {
      const { data, error } = await serverRpc<boolean>(context.idToken, "is_platform_admin");
      if (error || data !== true) {
        throw Object.assign(new Error("Only platform administrators can do this"), { status: 403 });
      }
      const { providerSetup } = await import("./providers.server");
      return providerSetup();
    }),
  );
