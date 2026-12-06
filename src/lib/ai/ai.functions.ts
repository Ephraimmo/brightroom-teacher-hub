/**
 * The only way the app reaches an AI model (tracker P10-01). Runs on the web
 * server, where the provider key lives.
 *
 *   1. Is a provider switched on? (AI_PROVIDER; off by default)
 *   2. ai_begin, as the signed-in person: platform, school, role, plan,
 *      exam-in-progress and allowance checks; counts the request.
 *   3. Safety: personal details removed; a wellbeing concern gets help
 *      numbers instead of a model answer.
 *   4. The model call, with age-appropriate instructions.
 *   5. The answer is checked for learners, then ai_finish records the outcome
 *      (numbers only: no question or answer text is stored).
 * Anything that goes wrong comes back as { ok: false, reason }, never as a
 * crash, so pages can say AI help isn't available and carry on.
 */
import { createServerFn } from "@tanstack/react-start";

import {
  AI_LABEL,
  checkAnswer,
  hasWellbeingConcern,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGES,
  prepareMessages,
  systemPrompt,
  WELLBEING_REPLY,
  type AgeBand,
  type AiAudience,
  type AiFeature,
  type AiMessage,
  type TutorMode,
} from "@/domain/ai-safety";
import { requireFirebaseAuth, serverRpc } from "@/integrations/firebase/auth-middleware";
import { logger } from "@/lib/logging/logger";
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

interface Begin {
  allowed: boolean;
  reason: string | null;
  request_id?: string;
  age_band?: AgeBand;
  grade_code?: string | null;
  month_remaining?: number;
}

async function finish(
  idToken: string,
  requestId: string,
  outcome: string,
  extra: {
    flags: string[];
    inputChars: number;
    outputChars?: number;
    tokens?: number | null;
    provider?: string;
    model?: string;
  },
) {
  const { error } = await serverRpc(idToken, "ai_finish", {
    p_request_id: requestId,
    p_outcome: outcome,
    p_flags: extra.flags,
    p_input_chars: extra.inputChars,
    p_output_chars: extra.outputChars ?? 0,
    p_tokens: extra.tokens ?? null,
    p_provider: extra.provider ?? null,
    p_model: extra.model ?? null,
  });
  // The answer still goes back; the log entry just stays "started".
  if (error) logger.warn("ai.finish_failed", { outcome });
}

export const askAi = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(validateAskAi)
  .handler(({ data, context }) =>
    withSafeErrors("ai.ask", async (): Promise<AskAiResult> => {
      const last = data.messages[data.messages.length - 1]!;
      if (last.role !== "user" || !last.content.trim()) return { ok: false, reason: "empty" };
      if (last.content.length > MAX_MESSAGE_CHARS) return { ok: false, reason: "too_long" };

      const { AiProviderError, pickProvider } = await import("./providers.server");
      const provider = pickProvider();
      if (!provider) return { ok: false, reason: "provider_off" };

      const begin = await serverRpc<Begin>(context.idToken, "ai_begin", {
        p_feature: data.feature,
        p_institution_id: data.institutionId,
        p_audience: data.audience,
        p_subject: data.subjectCode ?? null,
      });
      if (begin.error || !begin.data) return { ok: false, reason: "unavailable" };
      const b = begin.data;
      if (!b.allowed || !b.request_id) return { ok: false, reason: b.reason ?? "unavailable" };
      const requestId = b.request_id;

      const prepared = prepareMessages(data.messages);
      const flags = [...prepared.flags];
      const userText = data.messages
        .filter((m) => m.role === "user")
        .map((m) => m.content)
        .join("\n");
      if (hasWellbeingConcern(userText)) {
        await finish(context.idToken, requestId, "safety_redirect", {
          flags: [...flags, "wellbeing"],
          inputChars: prepared.inputChars,
        });
        return {
          ok: true,
          text: WELLBEING_REPLY,
          kind: "safety",
          label: "From LearnBridge's safety rules, not the AI.",
          monthRemaining: (b.month_remaining ?? 0) + 1,
        };
      }

      let completion;
      try {
        completion = await provider.complete({
          system: systemPrompt({
            feature: data.feature,
            band: b.age_band ?? "adult",
            subject: data.subject ?? null,
            grade: b.grade_code ?? null,
            mode: data.mode ?? null,
          }),
          messages: prepared.messages,
          maxTokens: data.maxTokens ?? 800,
        });
      } catch (e) {
        const reason = e instanceof AiProviderError ? e.reason : "unavailable";
        logger.warn("ai.provider_failed", { provider: provider.name, reason });
        await finish(context.idToken, requestId, "provider_failed", {
          flags: [...flags, reason],
          inputChars: prepared.inputChars,
          provider: provider.name,
        });
        return { ok: false, reason };
      }

      const checked = checkAnswer(completion.text, data.audience);
      await finish(context.idToken, requestId, checked.blocked ? "output_blocked" : "answered", {
        flags: checked.blocked ? [...flags, "output_blocked"] : flags,
        inputChars: prepared.inputChars,
        outputChars: checked.text.length,
        tokens: completion.tokens,
        provider: provider.name,
        model: completion.model,
      });
      return {
        ok: true,
        text: checked.text,
        kind: "answer",
        label: AI_LABEL,
        monthRemaining: b.month_remaining ?? null,
      };
    }),
  );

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
