/**
 * Parent dashboard data (P4-05, db/pending/P4-05-parent-dashboard.sql). The
 * database only returns children linked to the signed-in parent.
 */
import { parseFamilyOverview, type FamilyChild } from "@/domain/family-dashboard";
import { rpc } from "@/lib/rpc";

// The Firebase rpc function (docs/plan/13-firebase-migration.md).
const db = { rpc };

/** The signed-in parent's children, or null before the database update is applied. */
export async function loadFamilyOverview(): Promise<FamilyChild[] | null> {
  const { data, error } = await db.rpc("my_family_overview");
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  return parseFamilyOverview(data);
}
