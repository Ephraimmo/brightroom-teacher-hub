/**
 * Offline resource access (tracker P10-07): what may be kept on a device and
 * how offline progress is merged. The database applies the same merge rule
 * (db/pending/P10-07-offline-progress.sql).
 */

/** Total space the offline library may use on a device. */
export const OFFLINE_LIMIT_BYTES = 200 * 1024 * 1024;
/** Saved files are deleted if access hasn't been re-checked for this long. */
export const OFFLINE_MAX_AGE_DAYS = 30;

export type ProgressStatus = "opened" | "done";

export interface ProgressTick {
  resourceId: string;
  status: ProgressStatus;
  /** When it happened on the device (ISO). */
  at: string;
}

const rank = (s: ProgressStatus) => (s === "done" ? 1 : 0);

/** Progress only moves forward: done stays done; the later time is kept. */
export function mergeProgress(a: ProgressTick | undefined, b: ProgressTick): ProgressTick {
  if (!a) return b;
  return {
    resourceId: b.resourceId,
    status: rank(a.status) >= rank(b.status) ? a.status : b.status,
    at: a.at > b.at ? a.at : b.at,
  };
}

/** Folds a queue of ticks into one per resource, for sending. */
export function compactTicks(ticks: readonly ProgressTick[]): ProgressTick[] {
  const by = new Map<string, ProgressTick>();
  for (const t of ticks) by.set(t.resourceId, mergeProgress(by.get(t.resourceId), t));
  return [...by.values()];
}

export interface SavedItem {
  resourceId: string;
  title: string;
  subjectName: string;
  fileName: string;
  fileType: string;
  size: number;
  savedAt: string;
  /** When access was last confirmed online. */
  checkedAt: string;
}

/** Saved items to delete: no longer visible to the learner, or not checked for too long. */
export function itemsToRemove(
  saved: readonly SavedItem[],
  visibleIds: ReadonlySet<string> | null,
  now: Date = new Date(),
): SavedItem[] {
  const oldest = now.getTime() - OFFLINE_MAX_AGE_DAYS * 86_400_000;
  return saved.filter(
    (item) =>
      (visibleIds !== null && !visibleIds.has(item.resourceId)) ||
      Date.parse(item.checkedAt) < oldest,
  );
}

export function spaceProblem(used: number, adding: number): string | null {
  if (used + adding <= OFFLINE_LIMIT_BYTES) return null;
  return "There isn't room for this in your offline library (200 MB). Remove something first.";
}
