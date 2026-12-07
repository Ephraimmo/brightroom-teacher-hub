/**
 * AI help from the browser (tracker P10-01). Model calls go through the
 * askAi server function only; the browser never holds a provider key and
 * never calls a provider. The rest are the settings and usage calls.
 *
 * Demo mode answers from memory and never contacts a provider.
 */
import {
  AI_LABEL,
  type AiAudience,
  type AiFeature,
  type AiMessage,
  type TutorMode,
} from "@/domain/ai-safety";
import { draftTitle, type AssistantRequest } from "@/domain/ai-assistant";
import type { QuizRequest, QuizType } from "@/domain/ai-quiz";
import { EMPTY_QUESTION, type QuestionForm } from "@/domain/questions";
import { EMPTY_RESOURCE, targetKey } from "@/domain/resources";
import type { AskAiResult, AssistTeacherResult, DraftQuizResult } from "@/lib/ai/ai.functions";
import { setResourceNotes } from "@/lib/publishing";
import { saveResource } from "@/lib/resources";
import { rpc } from "@/lib/rpc";

export const AI_FEATURE_LIST: { id: AiFeature; label: string; who: string }[] = [
  { id: "tutor", label: "Learner tutor", who: "Learners" },
  { id: "quiz", label: "Quiz and revision drafts", who: "Teachers" },
  { id: "assistant", label: "Teacher assistant", who: "Teachers" },
];
export const AI_AUDIENCE_LIST: { id: AiAudience; label: string }[] = [
  { id: "learner", label: "Learners" },
  { id: "teacher", label: "Teachers" },
  { id: "school_admin", label: "School admins" },
];

export interface AiSwitches {
  enabled: boolean;
  features: Record<AiFeature, boolean>;
  roles: Record<AiAudience, boolean>;
}

export interface PlatformAiSettings extends AiSwitches {
  staffMonthLimit: number;
  dailyLimit: number;
}

export interface AiUsage {
  month: string;
  requests: number;
  answered: number;
  people: number;
  byFeature: Record<string, number>;
  byAudience: Record<string, number>;
  byOutcome: Record<string, number>;
  refused: Record<string, number>;
  flagged: Record<string, number>;
  tokens: number;
}

export interface AiAccess {
  allowed: boolean;
  reason: string | null;
  monthLimit: number;
  monthUsed: number;
}

export interface ProviderStatus {
  provider: "off" | "lovable";
  model: string | null;
  keyPresent: boolean;
}

type Row = Record<string, unknown>;
const PARAGRAPH = "\n\n";
const allOn = <K extends string>(keys: K[]) =>
  Object.fromEntries(keys.map((k) => [k, true])) as Record<K, boolean>;
const FEATURE_IDS = AI_FEATURE_LIST.map((f) => f.id);
const AUDIENCE_IDS = AI_AUDIENCE_LIST.map((a) => a.id);

const switchesOf = (r: Row): AiSwitches => ({
  enabled: r["enabled"] === true,
  features: { ...allOn(FEATURE_IDS), ...((r["features"] as Record<AiFeature, boolean>) ?? {}) },
  roles: { ...allOn(AUDIENCE_IDS), ...((r["roles"] as Record<AiAudience, boolean>) ?? {}) },
});

// --- Asking -------------------------------------------------------------------------------------

export async function askAi(input: {
  feature: AiFeature;
  audience: AiAudience;
  institutionId: string;
  messages: AiMessage[];
  subject?: string | null;
  subjectCode?: string | null;
  mode?: TutorMode | null;
  maxTokens?: number;
}): Promise<AskAiResult> {
  try {
    const { askAi: ask } = await import("@/lib/ai/ai.functions");
    return await ask({ data: input });
  } catch {
    // Offline, signed out or the server failed: AI help degrades, the page doesn't.
    return { ok: false, reason: "unavailable" };
  }
}

export async function getMyAiAccess(
  feature: AiFeature,
  institutionId: string,
  audience: AiAudience,
  subjectCode: string | null = null,
): Promise<AiAccess> {
  const { data, error } = await rpc("my_ai_access", {
    p_feature: feature,
    p_institution_id: institutionId,
    p_audience: audience,
    p_subject: subjectCode,
  });
  if (error) return { allowed: false, reason: "unavailable", monthLimit: 0, monthUsed: 0 };
  const d = (data as Row | null) ?? {};
  return {
    allowed: d["allowed"] === true,
    reason: (d["reason"] as string | null) ?? null,
    monthLimit: Number(d["month_limit"] ?? 0),
    monthUsed: Number(d["month_used"] ?? 0),
  };
}

// --- Settings -------------------------------------------------------------------------------------

export async function getPlatformAiSettings(): Promise<PlatformAiSettings> {
  const { data, error } = await rpc("ai_settings", {});
  if (error) throw error;
  const d = (data as Row | null) ?? {};
  return {
    ...switchesOf(d),
    staffMonthLimit: Number(d["staff_month_limit"] ?? 300),
    dailyLimit: Number(d["daily_limit"] ?? 40),
  };
}

export async function savePlatformAiSettings(s: PlatformAiSettings): Promise<void> {
  const { error } = await rpc("set_ai_settings", {
    p_enabled: s.enabled,
    p_features: s.features,
    p_roles: s.roles,
    p_staff_month_limit: s.staffMonthLimit,
    p_daily_limit: s.dailyLimit,
  });
  if (error) throw error;
}

export async function getSchoolAiSettings(
  institutionId: string,
): Promise<{ school: AiSwitches; platform: AiSwitches }> {
  const { data, error } = await rpc("school_ai_settings", { p_institution_id: institutionId });
  if (error) throw error;
  const d = (data as Row | null) ?? {};
  return {
    school: switchesOf((d["school"] as Row) ?? {}),
    platform: switchesOf((d["platform"] as Row) ?? {}),
  };
}

export async function saveSchoolAiSettings(institutionId: string, s: AiSwitches): Promise<void> {
  const { error } = await rpc("set_school_ai_settings", {
    p_institution_id: institutionId,
    p_enabled: s.enabled,
    p_features: s.features,
    p_roles: s.roles,
  });
  if (error) throw error;
}

export async function getAiUsage(institutionId: string | null): Promise<AiUsage> {
  const { data, error } = await rpc("ai_usage_summary", { p_institution_id: institutionId });
  if (error) throw error;
  const d = (data as Row | null) ?? {};
  const rec = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, number>) : {});
  return {
    month: String(d["month"] ?? ""),
    requests: Number(d["requests"] ?? 0),
    answered: Number(d["answered"] ?? 0),
    people: Number(d["people"] ?? 0),
    byFeature: rec(d["by_feature"]),
    byAudience: rec(d["by_audience"]),
    byOutcome: rec(d["by_outcome"]),
    refused: rec(d["refused"]),
    flagged: rec(d["flagged"]),
    tokens: Number(d["tokens"] ?? 0),
  };
}

export async function getAiProviderStatus(): Promise<ProviderStatus> {
  const { aiProviderStatus } = await import("@/lib/ai/ai.functions");
  return aiProviderStatus();
}

export function aiSettingsError(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  if (code === "42501") return "Only administrators can change AI settings.";
  if (code === "LBRA1") return "Check the settings: limits must be whole numbers in range.";
  if (code === "PGRST202")
    return "AI settings aren't switched on yet: the Cloud Functions need to be deployed.";
  return "That didn't work. Please try again.";
}

// --- The learner tutor's switches (P10-02) --------------------------------------------------------

/** The class subjects where a teacher has switched the tutor off. Key: "classId|subject". */
export async function getTutorClassPolicies(classIds: string[]): Promise<Map<string, boolean>> {
  if (classIds.length === 0) return new Map();
  const { data, error } = await rpc("tutor_class_policies", { p_class_ids: classIds });
  if (error) throw error;
  return new Map(
    ((data as Row[] | null) ?? []).map((r) => [
      `${String(r["class_id"])}|${String(r["subject_code"])}`,
      r["enabled"] !== false,
    ]),
  );
}

export async function setTutorClassPolicy(
  classId: string,
  subjectCode: string,
  enabled: boolean,
): Promise<void> {
  const { error } = await rpc("set_tutor_class_policy", {
    p_class_id: classId,
    p_subject: subjectCode,
    p_enabled: enabled,
  });
  if (error) throw error;
}

export async function getChildTutor(learnerId: string): Promise<boolean> {
  const { data, error } = await rpc("child_tutor", { p_learner_id: learnerId });
  if (error) throw error;
  return (data as Row | null)?.["enabled"] !== false;
}

export async function setChildTutor(learnerId: string, enabled: boolean): Promise<void> {
  const { error } = await rpc("set_child_tutor", { p_learner_id: learnerId, p_enabled: enabled });
  if (error) throw error;
}

// --- Quiz and revision drafts (P10-03) ------------------------------------------------------------

/** Draft questions for the teacher to check. Nothing is saved until they save a draft to the bank. */
export async function draftQuizQuestions(request: QuizRequest): Promise<DraftQuizResult> {
  try {
    const { draftQuiz } = await import("@/lib/ai/ai.functions");
    return await draftQuiz({ data: request });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

// --- Teacher assistant (P10-04) -------------------------------------------------------------------

/** A lesson plan, summary or feedback draft. Nothing is saved or sent until the teacher does it. */
export async function assistTeacher(request: AssistantRequest): Promise<AssistTeacherResult> {
  try {
    const { assistTeacher: run } = await import("@/lib/ai/ai.functions");
    return await run({ data: request });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/**
 * Keep a checked draft as staff-only teacher notes in the resource library.
 * Learners never see it unless the teacher later changes who it's for.
 */
export async function saveDraftAsNotes(request: AssistantRequest, text: string): Promise<string> {
  const id = await saveResource(request.institutionId, null, {
    ...EMPTY_RESOURCE,
    title: draftTitle(request),
    description: "Drafted with AI, checked by the teacher.",
    kind: "notes",
    target: targetKey(request.gradeCode, request.subjectCode),
    topic: request.topic.trim().slice(0, 100),
    audience: "staff",
  });
  await setResourceNotes(id, text);
  return id;
}
