/**
 * AI help from the browser (tracker P10-01). Model calls go through the
 * askAi server function only; the browser never holds a provider key and
 * never calls a provider. The rest are the settings and usage calls.
 *
 * Demo mode answers from memory and never contacts a provider.
 */
import { isDemo } from "@/demo/demo-session";
import {
  AI_LABEL,
  type AiAudience,
  type AiFeature,
  type AiMessage,
  type TutorMode,
} from "@/domain/ai-safety";
import type { QuizRequest, QuizType } from "@/domain/ai-quiz";
import { EMPTY_QUESTION, type QuestionForm } from "@/domain/questions";
import type { AskAiResult, DraftQuizResult } from "@/lib/ai/ai.functions";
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

// --- Demo ---------------------------------------------------------------------------------------

const demoState = {
  platform: {
    enabled: true,
    features: allOn(FEATURE_IDS),
    roles: allOn(AUDIENCE_IDS),
    staffMonthLimit: 300,
    dailyLimit: 40,
  } as PlatformAiSettings,
  schools: new Map<string, AiSwitches>(),
  used: 0,
  /** P10-02: class|subject -> tutor on, and learner -> tutor on. */
  classes: new Map<string, boolean>(),
  family: new Map<string, boolean>(),
};

const demoSchool = (id: string): AiSwitches =>
  demoState.schools.get(id) ?? {
    enabled: true,
    features: allOn(FEATURE_IDS),
    roles: allOn(AUDIENCE_IDS),
  };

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
  if (isDemo()) {
    demoState.used += 1;
    if (input.feature === "tutor") {
      return {
        ok: true,
        kind: "answer",
        label: AI_LABEL,
        text:
          input.mode === "practice"
            ? [
                "Demo practice question (nothing is sent to an AI service in demo mode):",
                "Solve for $x$: $3x + 4 = 19$.",
                "Type your answer and I'll check it.",
              ].join(PARAGRAPH)
            : [
                "Demo explanation (nothing is sent to an AI service in demo mode):",
                "To solve $2x + 3 = 11$, undo each step: subtract 3 from both sides to get $2x = 8$, then divide both sides by 2, so $x = 4$.",
                "Your turn: what is $x$ if $2x + 5 = 13$?",
              ].join(PARAGRAPH),
        monthRemaining: Math.max(50 - demoState.used, 0),
      };
    }
    return {
      ok: true,
      kind: "answer",
      label: AI_LABEL,
      text: "This is a demo answer: in demo mode nothing is sent to an AI service. With AI switched on, the answer to your question would appear here, written for your grade.",
      monthRemaining: Math.max(50 - demoState.used, 0),
    };
  }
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
  if (isDemo()) {
    const child = [...demoState.family.values()].some((on) => !on);
    if (feature === "tutor" && child) {
      return { allowed: false, reason: "parent_off", monthLimit: 50, monthUsed: demoState.used };
    }
    return { allowed: true, reason: null, monthLimit: 50, monthUsed: demoState.used };
  }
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
  if (isDemo()) return structuredClone(demoState.platform);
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
  if (isDemo()) {
    demoState.platform = structuredClone(s);
    return;
  }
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
  if (isDemo()) {
    return { school: structuredClone(demoSchool(institutionId)), platform: demoState.platform };
  }
  const { data, error } = await rpc("school_ai_settings", { p_institution_id: institutionId });
  if (error) throw error;
  const d = (data as Row | null) ?? {};
  return {
    school: switchesOf((d["school"] as Row) ?? {}),
    platform: switchesOf((d["platform"] as Row) ?? {}),
  };
}

export async function saveSchoolAiSettings(institutionId: string, s: AiSwitches): Promise<void> {
  if (isDemo()) {
    demoState.schools.set(institutionId, structuredClone(s));
    return;
  }
  const { error } = await rpc("set_school_ai_settings", {
    p_institution_id: institutionId,
    p_enabled: s.enabled,
    p_features: s.features,
    p_roles: s.roles,
  });
  if (error) throw error;
}

export async function getAiUsage(institutionId: string | null): Promise<AiUsage> {
  if (isDemo()) {
    return {
      month: new Date().toISOString().slice(0, 7),
      requests: 128 + demoState.used,
      answered: 119 + demoState.used,
      people: 37,
      byFeature: { tutor: 96 + demoState.used, quiz: 21, assistant: 11 },
      byAudience: { learner: 96 + demoState.used, teacher: 29, school_admin: 3 },
      byOutcome: {
        answered: 119 + demoState.used,
        provider_failed: 4,
        safety_redirect: 2,
        output_blocked: 3,
      },
      refused: { exam: 6, month_limit: 9, no_allowance: 14 },
      flagged: { personal_info: 5, wellbeing: 2, output_blocked: 3 },
      tokens: 184_300,
    };
  }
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
  if (isDemo()) return { provider: "off", model: null, keyPresent: false };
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
  if (isDemo()) return new Map(demoState.classes);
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
  if (isDemo()) {
    demoState.classes.set(`${classId}|${subjectCode}`, enabled);
    return;
  }
  const { error } = await rpc("set_tutor_class_policy", {
    p_class_id: classId,
    p_subject: subjectCode,
    p_enabled: enabled,
  });
  if (error) throw error;
}

export async function getChildTutor(learnerId: string): Promise<boolean> {
  if (isDemo()) return demoState.family.get(learnerId) ?? true;
  const { data, error } = await rpc("child_tutor", { p_learner_id: learnerId });
  if (error) throw error;
  return (data as Row | null)?.["enabled"] !== false;
}

export async function setChildTutor(learnerId: string, enabled: boolean): Promise<void> {
  if (isDemo()) {
    demoState.family.set(learnerId, enabled);
    return;
  }
  const { error } = await rpc("set_child_tutor", { p_learner_id: learnerId, p_enabled: enabled });
  if (error) throw error;
}

// --- Quiz and revision drafts (P10-03) ------------------------------------------------------------

/** Draft questions for the teacher to check. Nothing is saved until they save a draft to the bank. */
export async function draftQuizQuestions(request: QuizRequest): Promise<DraftQuizResult> {
  if (isDemo()) {
    demoState.used += 1;
    const base = {
      ...EMPTY_QUESTION,
      gradeCode: request.gradeCode,
      subjectCode: request.subjectCode,
      topic: (request.topic.trim() || "Demo topic").slice(0, 100),
      difficulty: request.difficulty,
    };
    const samples: QuestionForm[] = [
      {
        ...base,
        type: "multiple_choice",
        prompt: "Demo draft: which of these is a prime number?",
        marks: "1",
        options: [
          { text: "9", correct: false },
          { text: "15", correct: false },
          { text: "17", correct: true },
          { text: "21", correct: false },
        ],
      },
      {
        ...base,
        type: "true_false",
        prompt: "Demo draft: every even number greater than 2 is a prime number.",
        marks: "1",
        answer: false,
      },
      {
        ...base,
        type: "short_answer",
        prompt: "Demo draft: what is the lowest common multiple of 4 and 6?",
        marks: "2",
        accepted: "12\ntwelve",
      },
      {
        ...base,
        type: "long_answer",
        prompt:
          "Demo draft: explain, with an example, how to find the highest common factor of two numbers.",
        marks: "4",
        guide:
          "Lists the factors of both numbers, picks the largest shared one, and gives a correct example.",
      },
    ];
    const drafts = samples.filter((q) => request.types.includes(q.type as QuizType));
    return {
      ok: true,
      drafts: drafts.slice(0, request.count),
      dropped: 0,
      label: AI_LABEL,
      monthRemaining: Math.max(50 - demoState.used, 0),
    };
  }
  try {
    const { draftQuiz } = await import("@/lib/ai/ai.functions");
    return await draftQuiz({ data: request });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
