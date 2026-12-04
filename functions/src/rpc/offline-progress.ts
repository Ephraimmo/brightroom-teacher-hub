/**
 * Offline resource progress: port of P10-07-offline-progress.sql (in git
 * history before the F10 commit), with the same names, arguments and error codes.
 *
 * Learners keep published resources on their device and tick them off as
 * opened or done while offline; the app sends the ticks when it's back online.
 * Collection:
 *   resource_progress/{user_id}_{resource_id}   status, happened_at, synced_at
 * Rules, as in the SQL:
 *   - only resources the learner can see right now (learnerSees, resources.ts);
 *     anything else in a batch is skipped, not an error;
 *   - progress only moves forward: "done" is never replaced by "opened";
 *   - a device's clock can't put a tick in the future (capped at now).
 * Nothing about exams is stored here. Developed only, not tested.
 */
import { Timestamp } from "firebase-admin/firestore";

import {
  col,
  db,
  docId,
  getRow,
  isAccountActive,
  iso,
  millis,
  ref,
  rows,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { learnerSees, learnerView } from "./resources.js";
import type { RpcContext, RpcHandler } from "./types.js";

type Status = "opened" | "done";
const MAX_ITEMS = 500;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

async function activeUser(ctx: RpcContext): Promise<string> {
  if (!ctx.uid || !(await isAccountActive(ctx.uid))) fail("42501", "Sign in first");
  return ctx.uid!;
}

/** Which of these resources the caller may see now (one learner view for the whole batch). */
async function visibleResources(ctx: RpcContext, ids: string[]): Promise<Set<string>> {
  const visible = new Set<string>();
  if (ids.length === 0) return visible;
  const view = await learnerView(ctx);
  for (const id of ids) {
    const r = await getRow("resources", id);
    if (!r) continue;
    const pubs = await rows(col("resource_publications").where("resource_id", "==", id));
    if (learnerSees(view, r, pubs)) visible.add(id);
  }
  return visible;
}

/**
 * sync_resource_progress(p_items): [{ resource_id, status: "opened"|"done", at }]
 * (up to 500). Returns how many were accepted.
 */
const syncResourceProgress: RpcHandler = async (ctx) => {
  const uid = await activeUser(ctx);
  const items = ctx.args["p_items"];
  if (!Array.isArray(items) || items.length > MAX_ITEMS) fail("LBRO1", "Invalid progress");

  // Parse; a malformed entry is skipped.
  const nowMs = Date.now();
  const parsed: { resourceId: string; status: Status; at: number }[] = [];
  for (const item of items as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const v = item as Record<string, unknown>;
    const resourceId = typeof v["resource_id"] === "string" ? v["resource_id"] : "";
    const status = v["status"];
    if (!ID.test(resourceId) || (status !== "opened" && status !== "done")) continue;
    let at = nowMs;
    if (v["at"] !== undefined && v["at"] !== null) {
      at = typeof v["at"] === "string" ? Date.parse(v["at"]) : NaN;
      if (Number.isNaN(at)) continue;
    }
    parsed.push({ resourceId, status, at: Math.min(at, nowMs) });
  }

  const visible = await visibleResources(ctx, [...new Set(parsed.map((p) => p.resourceId))]);
  const accepted = parsed.filter((p) => visible.has(p.resourceId));
  if (accepted.length === 0) return 0;

  // Merge repeats of one resource in this batch first, as the SQL's row-by-row upsert did.
  const merged = new Map<string, { status: Status; at: number }>();
  for (const p of accepted) {
    const old = merged.get(p.resourceId);
    merged.set(p.resourceId, {
      status: old?.status === "done" ? "done" : p.status,
      at: Math.max(old?.at ?? 0, p.at),
    });
  }

  // One transaction: two devices syncing at once still can't step back from "done".
  await db().runTransaction(async (tx) => {
    const refs = [...merged.keys()].map((id) => ref("resource_progress", docId(uid, id)));
    const existing = await tx.getAll(...refs);
    existing.forEach((snap, i) => {
      const resourceId = [...merged.keys()][i]!;
      const next = merged.get(resourceId)!;
      const old = snap.exists ? snap.data()! : null;
      const status: Status = old?.["status"] === "done" ? "done" : next.status;
      const at = Math.max(millis(old?.["happened_at"]) ?? 0, next.at);
      tx.set(refs[i]!, {
        user_id: uid,
        resource_id: resourceId,
        status,
        happened_at: Timestamp.fromMillis(at),
        synced_at: Timestamp.now(),
      });
    });
  });
  return accepted.length;
};

/** my_resource_progress(): the caller's progress on resources they can still see. */
const myResourceProgress: RpcHandler = async (ctx) => {
  if (!ctx.uid) return [];
  const mine = await rows(col("resource_progress").where("user_id", "==", ctx.uid));
  const visible = await visibleResources(
    ctx,
    mine.map((p: Row) => String(p["resource_id"])),
  );
  return mine
    .filter((p) => visible.has(String(p["resource_id"])))
    .map((p) => ({
      resource_id: p["resource_id"],
      status: p["status"],
      happened_at: iso(p["happened_at"]),
    }));
};

export const OFFLINE_PROGRESS_HANDLERS: Record<string, RpcHandler> = {
  sync_resource_progress: syncResourceProgress,
  my_resource_progress: myResourceProgress,
};
