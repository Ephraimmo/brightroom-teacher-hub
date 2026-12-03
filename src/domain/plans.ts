/**
 * Subscription plans and entitlements (tracker P9-01). The database applies
 * the same rules (db/pending/P9-01-plans.sql); demo mode uses these directly.
 */

export type BillingInterval = "monthly" | "term" | "annual" | "custom";

export const INTERVALS: readonly { code: BillingInterval; label: string; per: string }[] = [
  { code: "monthly", label: "Monthly", per: "per month" },
  { code: "term", label: "Per term", per: "per term" },
  { code: "annual", label: "Annual", per: "per year" },
  { code: "custom", label: "Custom length", per: "per payment" },
];

/** What a plan can unlock. Must match valid_plan_features() in the SQL. */
export interface Features {
  live_lessons?: boolean;
  recordings?: boolean;
  assessments?: boolean;
  downloads?: boolean;
  /** AI study help questions per month; 0 or missing means none. */
  ai_questions_month?: number;
}

export const BOOLEAN_FEATURES = [
  { key: "live_lessons", label: "Live online lessons" },
  { key: "recordings", label: "Lesson recordings" },
  { key: "assessments", label: "Online tests and exams" },
  { key: "downloads", label: "Download resources for offline use" },
] as const;

export type FeatureKey = (typeof BOOLEAN_FEATURES)[number]["key"] | "ai_questions_month";

export interface Plan {
  id: string;
  /** null: a platform plan; otherwise that school's own package. */
  institutionId: string | null;
  name: string;
  description: string | null;
  interval: BillingInterval;
  durationDays: number | null;
  priceCents: number;
  /** null: every grade. */
  gradeCodes: string[] | null;
  features: Features;
  isActive: boolean;
}

export interface PlanForm {
  name: string;
  description: string;
  interval: BillingInterval;
  /** Days, only for custom plans. */
  durationDays: string;
  /** Rands, e.g. "299" or "299.50". */
  price: string;
  /** Empty: every grade. */
  gradeCodes: string[];
  liveLessons: boolean;
  recordings: boolean;
  assessments: boolean;
  downloads: boolean;
  aiQuestions: string;
  isActive: boolean;
}

export const EMPTY_PLAN: PlanForm = {
  name: "",
  description: "",
  interval: "monthly",
  durationDays: "",
  price: "",
  gradeCodes: [],
  liveLessons: true,
  recordings: true,
  assessments: true,
  downloads: true,
  aiQuestions: "0",
  isActive: true,
};

export type PlanField =
  "name" | "description" | "interval" | "duration" | "price" | "grades" | "features";
export type PlanErrors = Partial<Record<PlanField, string>>;

export const PLAN_MESSAGES: Record<PlanField, string> = {
  name: "Give the plan a name of 2 to 80 characters.",
  description: "Keep the description under 300 characters.",
  interval: "Choose how often the plan is paid.",
  duration: "A custom plan needs a length of 1 to 731 days; other plans don't use one.",
  price: "Enter a price from R0 to R100 000, for example 299 or 299.50.",
  grades: "Choose grades from the list, or leave them all unchecked for every grade.",
  features: "AI questions per month must be a whole number from 0 to 99 999.",
};

/** "299.50" or "299" → cents; null when it isn't a price. */
export function parsePriceCents(price: string): number | null {
  const m = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(price.trim());
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return cents <= 10_000_000 ? cents : null;
}

/** 29900 → "R299" and 29950 → "R299.50". */
export function formatPrice(cents: number): string {
  const rands = Math.floor(cents / 100);
  const rest = cents % 100;
  const grouped = rands.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `R${grouped}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

export function intervalLabel(interval: BillingInterval, durationDays: number | null): string {
  if (interval === "custom") return `every ${durationDays ?? "?"} days`;
  return INTERVALS.find((i) => i.code === interval)?.per ?? "";
}

export function validatePlan(form: PlanForm): PlanErrors {
  const errors: PlanErrors = {};
  const name = form.name.trim();
  if (name.length < 2 || name.length > 80) errors.name = PLAN_MESSAGES.name;
  if (form.description.trim().length > 300) errors.description = PLAN_MESSAGES.description;
  if (!INTERVALS.some((i) => i.code === form.interval)) errors.interval = PLAN_MESSAGES.interval;
  const days = form.durationDays.trim();
  const daysOk = /^\d{1,3}$/.test(days) && Number(days) >= 1 && Number(days) <= 731;
  if (form.interval === "custom" ? !daysOk : days !== "") errors.duration = PLAN_MESSAGES.duration;
  if (parsePriceCents(form.price) === null) errors.price = PLAN_MESSAGES.price;
  if (!/^\d{1,5}$/.test(form.aiQuestions.trim())) errors.features = PLAN_MESSAGES.features;
  return errors;
}

/** The form's entitlements as the database stores them. */
export function featuresOf(form: PlanForm): Features {
  return {
    live_lessons: form.liveLessons,
    recordings: form.recordings,
    assessments: form.assessments,
    downloads: form.downloads,
    ai_questions_month: Number(form.aiQuestions.trim() || "0"),
  };
}

export function formFromPlan(plan: Plan): PlanForm {
  const f = plan.features;
  return {
    name: plan.name,
    description: plan.description ?? "",
    interval: plan.interval,
    durationDays: plan.durationDays === null ? "" : String(plan.durationDays),
    price:
      plan.priceCents % 100 ? (plan.priceCents / 100).toFixed(2) : String(plan.priceCents / 100),
    gradeCodes: plan.gradeCodes ?? [],
    liveLessons: f.live_lessons ?? false,
    recordings: f.recordings ?? false,
    assessments: f.assessments ?? false,
    downloads: f.downloads ?? false,
    aiQuestions: String(f.ai_questions_month ?? 0),
    isActive: plan.isActive,
  };
}

/** Does the plan cover this grade (a plan with no grades covers all)? */
export const planCoversGrade = (plan: Pick<Plan, "gradeCodes">, grade: string): boolean =>
  plan.gradeCodes === null || plan.gradeCodes.length === 0 || plan.gradeCodes.includes(grade);

/** Short list of what a plan includes, for cards. */
export function featureSummary(f: Features): string[] {
  const out: string[] = BOOLEAN_FEATURES.filter((b) => f[b.key]).map((b) => b.label);
  const ai = f.ai_questions_month ?? 0;
  if (ai > 0) out.push(`${ai} AI study questions a month`);
  return out;
}

const SETUP_MISSING =
  "Plans aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

/** A message (and the form field it belongs to) for a plan error. */
export function planError(error: unknown): { field: PlanField | null; message: string } {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRB1": {
      const field: PlanField | null =
        hint === "name" || hint === "description" || hint === "interval" || hint === "price"
          ? hint
          : hint === "duration"
            ? "duration"
            : hint === "grades"
              ? "grades"
              : hint === "features"
                ? "features"
                : null;
      return {
        field,
        message: field ? PLAN_MESSAGES[field] : "Check the plan details and try again.",
      };
    }
    case "LBRB2":
      return {
        field: "name",
        message: "A plan with this name already exists. Choose another name.",
      };
    case "LBR03":
      return { field: null, message: "That plan couldn't be found." };
    case "42501":
      return { field: null, message: "You don't have permission to change plans." };
    case "PGRST202":
    case "42P01":
      return { field: null, message: SETUP_MISSING };
    default:
      return { field: null, message: "That didn't save. Please try again." };
  }
}

/** When a paid period that starts at `start` ends (same rule as plan_period_end() in SQL). */
export function nextPeriodEnd(
  interval: BillingInterval,
  durationDays: number | null,
  start: Date,
): Date {
  const end = new Date(start);
  if (interval === "monthly") end.setMonth(end.getMonth() + 1);
  else if (interval === "term") end.setMonth(end.getMonth() + 3);
  else if (interval === "annual") end.setMonth(end.getMonth() + 12);
  else end.setDate(end.getDate() + (durationDays ?? 30));
  return end;
}
