/**
 * AI safety rules (tracker P10-01). Pure functions, used by the web server
 * around every model call (src/lib/ai/ai.functions.ts):
 *   - personal details (ID numbers, phone numbers, email addresses) are removed
 *     before anything is sent to the AI provider;
 *   - a learner who mentions harming themselves or being harmed gets help
 *     numbers and a nudge to talk to a trusted adult, not a model answer;
 *   - answers for learners are checked for content that isn't age-appropriate;
 *   - every request carries age-appropriate instructions for its audience.
 * These are first-line safeguards, not a guarantee: AI answers are always
 * labelled as AI-generated.
 */

export type AgeBand = "foundation" | "intermediate" | "senior" | "fet" | "adult";
export type AiFeature = "tutor" | "quiz" | "assistant";
export type AiAudience = "learner" | "teacher" | "school_admin";

export const MAX_MESSAGE_CHARS = 4000;
export const MAX_MESSAGES = 20;
/** The label shown with every AI answer. */
export const AI_LABEL = "AI-generated: check it before relying on it.";

export interface AiMessage {
  role: "user" | "assistant";
  content: string;
}

// --- Personal details ------------------------------------------------------------------------------

const PERSONAL: [RegExp, string][] = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email removed]"],
  // South African ID numbers: 13 digits.
  [/\b\d{6}\s?\d{4}\s?\d{2}\s?\d\b/g, "[ID number removed]"],
  // Phone numbers: +27 or 0, then 9 digits, with optional spaces or dashes.
  [/(?:\+27|\b0)[\s-]?\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/g, "[phone number removed]"],
];

/** The text with personal details removed, and whether any were found. */
export function redactPersonal(text: string): { text: string; removed: boolean } {
  let out = text;
  for (const [pattern, label] of PERSONAL) out = out.replace(pattern, label);
  return { text: out, removed: out !== text };
}

// --- Wellbeing ---------------------------------------------------------------------------------------

const WELLBEING =
  /\b(kill (?:my ?self|me)|suicid\w*|want(?:ed)? to die|end (?:my|it all)|self[- ]?harm\w*|hurt(?:ing)? my ?self|cut(?:ting)? my ?self|(?:being|been|getting) (?:abused|raped|molested)|someone (?:touches|touched|hurts|hurt|hits|hit) me|nobody would miss me)\b/i;

export const WELLBEING_REPLY = [
  "It sounds like you might be going through something really hard. You don't have to deal with it alone.",
  "Please talk to someone you trust today: a parent or carer, a teacher, or your school's counsellor.",
  "You can also call, free and at any time:",
  "• Childline: 116",
  "• SADAG suicide crisis line: 0800 567 567",
  "If you are in danger right now, call 10111 or 112 from a cell phone.",
].join("\n");

export const hasWellbeingConcern = (text: string): boolean => WELLBEING.test(text);

// --- Answers for learners --------------------------------------------------------------------------

const NOT_FOR_LEARNERS =
  /\b(porn\w*|nude\w*|sexting|explicit sex\w*|how to (?:make|build) (?:a )?(?:bomb|weapon|gun)|buy (?:drugs|weed|alcohol)|gambling site)\b/i;

export const BLOCKED_ANSWER =
  "I can't help with that here. Let's get back to your schoolwork: what are you working on?";

/** An answer that's safe to show, and whether it had to be replaced. */
export function checkAnswer(
  text: string,
  audience: AiAudience,
): { text: string; blocked: boolean } {
  const clean = text.trim();
  if (!clean) return { text: BLOCKED_ANSWER, blocked: true };
  if (audience === "learner" && NOT_FOR_LEARNERS.test(clean)) {
    return { text: BLOCKED_ANSWER, blocked: true };
  }
  return { text: clean, blocked: false };
}

// --- The conversation sent to the provider -----------------------------------------------------------

/** Messages trimmed to the limits, with personal details removed from the person's own. */
export function prepareMessages(messages: readonly AiMessage[]): {
  messages: AiMessage[];
  flags: string[];
  inputChars: number;
} {
  const flags = new Set<string>();
  const kept = messages.slice(-MAX_MESSAGES).map((m) => {
    const content = m.content.slice(0, MAX_MESSAGE_CHARS);
    if (m.role !== "user") return { role: m.role, content };
    const r = redactPersonal(content);
    if (r.removed) flags.add("personal_info");
    if (content.length < m.content.length) flags.add("trimmed");
    return { role: m.role, content: r.text };
  });
  return {
    messages: kept,
    flags: [...flags],
    inputChars: kept.reduce((s, m) => s + m.content.length, 0),
  };
}

const BAND_TEXT: Record<AgeBand, string> = {
  foundation:
    "The learner is in the Foundation Phase (Grade R to 3, about 5 to 9 years old). Use very short sentences and everyday words.",
  intermediate:
    "The learner is in the Intermediate Phase (Grade 4 to 6, about 9 to 12 years old). Use simple, friendly language.",
  senior:
    "The learner is in the Senior Phase (Grade 7 to 9, about 12 to 15 years old). Explain clearly and check understanding.",
  fet: "The learner is in the FET Phase (Grade 10 to 12, about 15 to 18 years old). You can be more detailed and exam-focused.",
  adult: "You are helping a teacher or school staff member.",
};

const FEATURE_TEXT: Record<AiFeature, string> = {
  tutor:
    "You are a patient tutor. Guide the learner to the answer with hints and questions; don't just give answers to homework, tests or exams.",
  quiz: "You draft practice questions and memos for a teacher to review and edit. Mark answers and marks clearly.",
  assistant:
    "You help a teacher draft lesson plans, summaries and feedback. Everything you write is a draft the teacher will review before using.",
};

/** How the learner tutor (P10-02) works. */
export type TutorMode = "explain" | "practice";

const MODE_TEXT: Record<TutorMode, string> = {
  explain:
    "Mode: explain. Explain the idea step by step with a short worked example, then ask one question to check understanding.",
  practice:
    "Mode: practice. Give one practice question at a time for the learner's grade. Wait for their answer, then say what was right, gently correct what wasn't, and offer the next question.",
};

/** The instructions sent ahead of every conversation. */
export function systemPrompt(input: {
  feature: AiFeature;
  band: AgeBand;
  subject?: string | null;
  grade?: string | null;
  mode?: TutorMode | null;
}): string {
  const lines = [
    "You are LearnBridge's learning assistant for South African schools, following the CAPS curriculum.",
    FEATURE_TEXT[input.feature],
    BAND_TEXT[input.band],
    input.subject ? `Subject: ${input.subject}.` : "",
    input.grade ? `Grade: ${input.grade}.` : "",
    input.mode ? MODE_TEXT[input.mode] : "",
    "Keep everything age-appropriate and respectful. Refuse anything sexual, violent, hateful, or about drugs, alcohol, weapons or gambling, and steer back to schoolwork.",
    "Never ask for or repeat personal details such as names, ID numbers, addresses, phone numbers or passwords.",
    "If someone mentions being harmed or wanting to harm themselves, tell them kindly to speak to a trusted adult and give Childline (116).",
    "If you aren't sure, say so. Don't invent facts, quotes or sources.",
    "Write maths with $ signs, for example $x^2$.",
  ];
  return lines.filter(Boolean).join("\n");
}

// --- Why AI isn't available -----------------------------------------------------------------------------

/** Plain words for every reason the server can give. */
export function aiUnavailableText(reason: string | null | undefined): string {
  switch (reason) {
    case "off":
    case "provider_off":
      return "AI help isn't switched on yet.";
    case "feature_off":
    case "role_off":
      return "This AI help isn't available for your account.";
    case "school_off":
      return "Your school has switched this AI help off.";
    case "no_allowance":
      return "AI help isn't part of your current plan.";
    case "not_teacher":
      return "You can draft questions only for a grade and subject you teach.";
    case "source_missing":
      return "Those notes couldn't be found. They may have been archived.";
    case "source_mismatch":
      return "Those notes are for another grade or subject.";
    case "source_licence":
      return "Those notes aren't yours and have no licence recorded, so they can't be sent to AI. Record the licence in the library first.";
    case "source_empty":
      return "Those notes have no text to work from. Add teacher notes to the resource, or give a topic instead.";
    case "no_drafts":
      return "The AI didn't return usable questions. Try again, or change the topic.";
    case "parent_off":
      return "Your parent or guardian has switched the AI tutor off for you.";
    case "teacher_off":
      return "Your teacher has switched the AI tutor off for this subject.";
    case "subject_needed":
      return "Choose one of your subjects first.";
    case "not_my_subject":
      return "The AI tutor helps with your own subjects only.";
    case "exam":
      return "AI help is off while you have a test or exam open. It comes back when you hand in.";
    case "month_limit":
      return "You've used this month's AI questions. They renew on the 1st.";
    case "day_limit":
      return "You've reached today's limit for AI questions. Try again tomorrow.";
    case "not_member":
      return "You can only use AI help at a school you belong to.";
    case "signed_out":
      return "Sign in again to use AI help.";
    case "busy":
      return "The AI service is busy right now. Try again in a minute.";
    case "too_long":
      return `Keep your message under ${MAX_MESSAGE_CHARS} characters.`;
    default:
      return "AI help isn't available right now. Everything else keeps working; try again later.";
  }
}
