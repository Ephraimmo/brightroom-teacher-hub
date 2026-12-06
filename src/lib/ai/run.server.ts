/**
 * One AI request, start to finish (tracker P10-01). Server only; every AI
 * feature's server function calls this, so the checks can't be skipped:
 *
 *   1. Is a provider switched on? (AI_PROVIDER; off by default)
 *   2. ai_begin, as the signed-in person: platform, school, role, plan,
 *      exam-in-progress, teacher/parent tutor switches (P10-02) and allowance
 *      checks; counts the request.
 *   3. Safety: personal details removed; for learners, a wellbeing concern
 *      gets help numbers instead of a model answer.
 *   4. The model call, with age-appropriate instructions.
 *   5. The answer is checked for learners, then ai_finish records the outcome
 *      (numbers only: no question or answer text is stored).
 * Anything that goes wrong comes back as { ok: false, reason }.
 */
import {
  AI_LABEL,
  checkAnswer,
  hasWellbeingConcern,
  prepareMessages,
  systemPrompt,
  WELLBEING_REPLY,
  type AgeBand,
} from "@/domain/ai-safety";
import { serverRpc } from "@/integrations/firebase/auth-middleware";
import { logger } from "@/lib/logging/logger";

import type { AskAiInput, AskAiResult } from "./ai.functions";
import { AiProviderError, pickProvider } from "./providers.server";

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

export async function runAi(
  idToken: string,
  data: AskAiInput & {
    /** Extra instructions for this feature, added to the safety instructions. */
    extraSystem?: string;
  },
): Promise<AskAiResult> {
  const provider = pickProvider();
  if (!provider) return { ok: false, reason: "provider_off" };

  const begin = await serverRpc<Begin>(idToken, "ai_begin", {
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
  // Learners only: staff may be preparing lessons about these very topics.
  if (data.audience === "learner" && hasWellbeingConcern(userText)) {
    await finish(idToken, requestId, "safety_redirect", {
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
    const system = systemPrompt({
      feature: data.feature,
      band: b.age_band ?? "adult",
      subject: data.subject ?? null,
      grade: b.grade_code ?? null,
      mode: data.mode ?? null,
    });
    completion = await provider.complete({
      system: data.extraSystem ? `${system}\n${data.extraSystem}` : system,
      messages: prepared.messages,
      maxTokens: data.maxTokens ?? 800,
    });
  } catch (e) {
    const reason = e instanceof AiProviderError ? e.reason : "unavailable";
    logger.warn("ai.provider_failed", { provider: provider.name, reason });
    await finish(idToken, requestId, "provider_failed", {
      flags: [...flags, reason],
      inputChars: prepared.inputChars,
      provider: provider.name,
    });
    return { ok: false, reason };
  }

  const checked = checkAnswer(completion.text, data.audience);
  await finish(idToken, requestId, checked.blocked ? "output_blocked" : "answered", {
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
}
