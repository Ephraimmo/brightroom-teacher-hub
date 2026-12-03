/**
 * Demo mode's sample subscription plans (P9-01): the platform's three
 * starting plans and one custom package at Greenridge. Spread into the seed
 * by createDemoSeed().
 */
import type { Plan } from "@/domain/plans";

const ALL = { live_lessons: true, recordings: true, assessments: true, downloads: true };

export function demoPlans(): { plans: Plan[] } {
  return {
    plans: [
      {
        id: "demo-plan-monthly",
        institutionId: null,
        name: "Monthly",
        description: "Pay month by month. Cancel any time.",
        interval: "monthly",
        durationDays: null,
        priceCents: 29900,
        gradeCodes: null,
        features: { ...ALL, ai_questions_month: 100 },
        isActive: true,
      },
      {
        id: "demo-plan-term",
        institutionId: null,
        name: "Term",
        description: "One payment for a school term (about three months).",
        interval: "term",
        durationDays: null,
        priceCents: 79900,
        gradeCodes: null,
        features: { ...ALL, ai_questions_month: 150 },
        isActive: true,
      },
      {
        id: "demo-plan-annual",
        institutionId: null,
        name: "Annual",
        description: "One payment for the whole school year.",
        interval: "annual",
        durationDays: null,
        priceCents: 249000,
        gradeCodes: null,
        features: { ...ALL, ai_questions_month: 200 },
        isActive: true,
      },
      {
        id: "demo-plan-greenridge-maths",
        institutionId: "demo-school-greenridge",
        name: "Maths booster",
        description: "Extra maths practice for Grades 8 to 10 at Greenridge.",
        interval: "custom",
        durationDays: 42,
        priceCents: 15000,
        gradeCodes: ["G08", "G09", "G10"],
        features: {
          live_lessons: true,
          recordings: true,
          assessments: true,
          downloads: false,
          ai_questions_month: 50,
        },
        isActive: true,
      },
    ],
  };
}
