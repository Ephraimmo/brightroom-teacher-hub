/**
 * The parent dashboard (tracker P4-05). The data comes from
 * my_family_overview() (db/pending/P4-05-parent-dashboard.sql), which only
 * returns children linked to the signed-in parent's verified records. Each
 * child has the same shape as a learner's own overview (P4-04).
 */
import type { Relationship } from "./guardians";
import { parseLearningOverview, type LearningOverview } from "./learner-dashboard";

export interface FamilyChild {
  learnerId: string;
  relationship: Relationship | null;
  overview: LearningOverview;
}

/** Sections a parent will see once those parts of LearnBridge exist. */
export const FAMILY_COMING = [
  {
    id: "attendance",
    title: "Attendance",
    text: "Days present, absent and late, from class registers and online lessons.",
    task: "P6-09",
  },
  {
    id: "homework",
    title: "Homework",
    text: "What's set, what's handed in, and what's late.",
    task: "P7-04",
  },
  {
    id: "results",
    title: "Results",
    text: "Marks and feedback once teachers release them.",
    task: "P8-08",
  },
  {
    id: "subscription",
    title: "Subscription",
    text: "This child's own plan, payments and receipts. Each child is billed separately.",
    task: "P9-06",
  },
] as const;

/** The child the dashboard opens on: the one asked for, else the first. */
export function chooseChild(
  children: readonly FamilyChild[],
  wanted: string | null,
): FamilyChild | null {
  return children.find((c) => c.learnerId === wanted) ?? children[0] ?? null;
}

/** Null-safe: anything that isn't a list becomes an empty family. */
export function parseFamilyOverview(raw: unknown): FamilyChild[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const o = item as Record<string, unknown>;
    const overview = parseLearningOverview(o);
    if (!overview) return [];
    return [
      {
        learnerId: String(o["learner_id"] ?? ""),
        relationship: (o["relationship"] as Relationship | null | undefined) ?? null,
        overview,
      },
    ];
  });
}
