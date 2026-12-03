/**
 * Offline resource access (P10-07): keep a learner's published resource files
 * on the device, re-check access whenever online, and send progress ticks made
 * offline later (db/pending/P10-07-offline-progress.sql).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  compactTicks,
  itemsToRemove,
  spaceProblem,
  type ProgressStatus,
  type ProgressTick,
} from "@/domain/offline";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";
import { learningFileLink } from "@/lib/files";
import type { MyResource } from "@/lib/resources";

import {
  addToOutbox,
  listOutbox,
  listSaved,
  markChecked,
  removeFromOutbox,
  removeItem,
  saveItem,
} from "./offline-store";

// Not in the generated types until Lovable applies the SQL.
// TODO(P10-07): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export class OfflineError extends Error {}

/** Downloads a resource's file into the offline library. */
export async function keepOffline(userId: string, resource: MyResource): Promise<void> {
  if (!resource.file) throw new OfflineError("This resource has no file to keep.");
  const saved = await listSaved(userId);
  const used = saved.reduce((sum, i) => sum + (i.resourceId === resource.id ? 0 : i.size), 0);
  const problem = spaceProblem(used, resource.file.size);
  if (problem) throw new OfflineError(problem);
  const response = await fetch(await learningFileLink(resource.file.path));
  if (!response.ok) throw new OfflineError("The file didn't download. Try again when online.");
  const blob = await response.blob();
  const now = new Date().toISOString();
  await saveItem(
    userId,
    {
      resourceId: resource.id,
      title: resource.title,
      subjectName: resource.subjectName,
      fileName: resource.file.name,
      fileType: resource.file.type,
      size: blob.size,
      savedAt: now,
      checkedAt: now,
    },
    blob,
  );
}

/**
 * Compares saved items with what the learner may see now (their resource
 * list, loaded online) and deletes the rest, or anything not checked for 30 days.
 * Pass `visible` = null when offline: only the age rule applies then.
 */
export async function recheckSaved(
  userId: string,
  visible: readonly MyResource[] | null,
): Promise<number> {
  const saved = await listSaved(userId);
  const ids = visible ? new Set(visible.filter((r) => r.file).map((r) => r.id)) : null;
  const remove = itemsToRemove(saved, ids);
  for (const item of remove) await removeItem(userId, item.resourceId);
  if (ids) {
    await markChecked(
      userId,
      saved.filter((i) => ids.has(i.resourceId)).map((i) => i.resourceId),
      new Date().toISOString(),
    );
  }
  return remove.length;
}

/** Records a tick now (queued on the device), then tries to send the queue. */
export async function tickProgress(
  userId: string,
  resourceId: string,
  status: ProgressStatus,
): Promise<void> {
  await addToOutbox(userId, { resourceId, status, at: new Date().toISOString() });
  await syncProgress(userId).catch(() => undefined);
}

/** Sends queued ticks; they stay queued if the connection fails. */
export async function syncProgress(userId: string): Promise<number> {
  const queued = await listOutbox(userId);
  if (!queued.length) return 0;
  const ticks = compactTicks(queued);
  if (isDemo()) {
    await demo.syncResourceProgress(ticks);
  } else {
    const { error } = await db.rpc("sync_resource_progress", {
      p_items: ticks.map((t) => ({ resource_id: t.resourceId, status: t.status, at: t.at })),
    });
    if (error) throw error;
  }
  await removeFromOutbox(queued.map((q) => q.id));
  return ticks.length;
}

/** Progress as the server has it, plus anything still waiting on this device. */
export async function loadProgress(userId: string): Promise<Map<string, ProgressTick>> {
  let server: ProgressTick[] = [];
  if (isDemo()) server = await demo.myResourceProgress();
  else {
    const { data, error } = await db.rpc("my_resource_progress");
    if (error && error.code !== "PGRST202") throw error;
    server = ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
      resourceId: String(r["resource_id"]),
      status: r["status"] === "done" ? "done" : "opened",
      at: String(r["happened_at"]),
    }));
  }
  const pending = await listOutbox(userId).catch(() => []);
  const merged = new Map<string, ProgressTick>();
  for (const t of compactTicks([...server, ...pending])) merged.set(t.resourceId, t);
  return merged;
}
