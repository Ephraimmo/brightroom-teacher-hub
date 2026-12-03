/**
 * Joining live lessons (P6-03, db/pending/P6-03-join-lessons.sql). The
 * database decides who may come in; the LiveKit token is issued on the server
 * only to someone admitted (src/lib/video.functions.ts).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import type { HandState, JoinRole, JoinState, JoinStatus, RosterEntry } from "@/domain/join-lesson";
import { supabase } from "@/integrations/supabase/client";
import { rpcOrThrow } from "@/lib/rpc";

// Not in the generated types until Lovable applies the SQL.
// TODO(P6-03): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

type Row = Record<string, unknown>;
const first = (data: unknown) => ((data as Row[] | null) ?? [])[0];

/** Ask to join. Hosts go straight in; learners wait or are admitted per the lesson's waiting room. */
export async function joinLesson(lessonId: string): Promise<JoinState> {
  if (isDemo()) return demo.joinLiveLesson(lessonId);
  const { data, error } = await db.rpc("join_live_lesson", { p_lesson_id: lessonId });
  if (error) throw error;
  const r = first(data);
  return {
    status: String(r?.["status"]) as JoinStatus,
    role: String(r?.["role"]) as JoinRole,
    waitingRoom: Boolean(r?.["waiting_room"]),
    late: Boolean(r?.["late"]),
  };
}

/** Where I stand now, or null if I haven't asked (or the lesson is over). */
export async function getJoinStatus(lessonId: string): Promise<JoinState | null> {
  if (isDemo()) return demo.getLiveJoinStatus(lessonId);
  const { data, error } = await db.rpc("live_lesson_join_status", { p_lesson_id: lessonId });
  if (error) {
    if (error.code === "PGRST202") return null;
    throw error;
  }
  const r = first(data);
  if (!r) return null;
  return {
    status: String(r["status"]) as JoinStatus,
    role: String(r["role"]) as JoinRole,
    waitingRoom: true,
    late: false,
  };
}

export async function leaveLesson(lessonId: string): Promise<void> {
  if (isDemo()) return demo.leaveLiveLesson(lessonId);
  const { error } = await db.rpc("leave_live_lesson", { p_lesson_id: lessonId });
  if (error) throw error;
}

/** Host only: who's waiting and who's in. */
export async function getRoster(lessonId: string): Promise<RosterEntry[]> {
  if (isDemo()) return demo.liveLessonRoster(lessonId);
  const { data, error } = await db.rpc("live_lesson_roster", { p_lesson_id: lessonId });
  if (error) throw error;
  return ((data as Row[] | null) ?? []).map((r) => ({
    userId: String(r["user_id"]),
    name: String(r["name"]),
    role: String(r["role"]) as JoinRole,
    status: String(r["status"]) as JoinStatus,
    requestedAt: String(r["requested_at"]),
    late: Boolean(r["late"]),
    canSpeak: Boolean(r["can_speak"]),
    muted: Boolean(r["muted"]),
    handRaisedAt: r["hand_raised_at"] ? String(r["hand_raised_at"]) : null,
    queuePosition:
      r["queue_position"] === null || r["queue_position"] === undefined
        ? null
        : Number(r["queue_position"]),
  }));
}

/** Host only: let one person in, or everyone waiting when userId is null. Returns how many. */
export async function admitToLesson(lessonId: string, userId: string | null): Promise<number> {
  if (isDemo()) return demo.admitToLiveLesson(lessonId, userId);
  const { data, error } = await db.rpc("admit_to_live_lesson", {
    p_lesson_id: lessonId,
    p_user_id: userId,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function removeFromLesson(
  lessonId: string,
  userId: string,
  reason: string,
): Promise<void> {
  if (isDemo()) return demo.removeFromLiveLesson(lessonId, userId, reason);
  const { error } = await db.rpc("remove_from_live_lesson", {
    p_lesson_id: lessonId,
    p_user_id: userId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

export async function endLesson(lessonId: string): Promise<void> {
  if (isDemo()) return demo.endLiveLesson(lessonId);
  const { error } = await db.rpc("end_live_lesson", { p_lesson_id: lessonId });
  if (error) throw error;
}

export interface LessonRoomAccess {
  url: string;
  room: string;
  token: string;
  expiresAt: string;
  /** Demo mode: nothing real was issued. */
  simulated: boolean;
}

/** A LiveKit token for a lesson the person has been admitted to. Issued on the server. */
export async function getLessonRoomAccess(lessonId: string): Promise<LessonRoomAccess> {
  if (isDemo()) return demo.liveLessonRoomAccess(lessonId);
  const { createLessonToken } = await import("@/lib/video.functions");
  const result = await createLessonToken({ data: { lessonId } });
  return { ...result, simulated: false };
}

export type { ModerationAction } from "@/lib/video.functions";

/** A host's moderation: allow or stop speaking, mute one or everyone, or remove a learner (audited). */
export async function moderateParticipant(
  lessonId: string,
  userId: string | null,
  action: import("@/lib/video.functions").ModerationAction,
  reason = "",
): Promise<{ people: number; applied: boolean }> {
  if (isDemo()) return demo.moderateLiveLesson(lessonId, userId, action, reason);
  const { moderateLessonParticipant } = await import("@/lib/video.functions");
  return moderateLessonParticipant({ data: { lessonId, userId, action, reason } });
}

// ---------------------------------------------------------------------------
// Raise hand and the speaking queue (P6-07)

export async function raiseHand(lessonId: string): Promise<void> {
  if (isDemo()) return demo.raiseLiveHand(lessonId);
  await rpcOrThrow("raise_hand", { p_lesson_id: lessonId });
}

export async function lowerHand(lessonId: string): Promise<void> {
  if (isDemo()) return demo.lowerLiveHand(lessonId);
  await rpcOrThrow("lower_hand", { p_lesson_id: lessonId });
}

/** Host only: take a raised hand down without letting the learner speak. */
export async function declineHand(lessonId: string, userId: string): Promise<void> {
  if (isDemo()) return demo.declineLiveHand(lessonId, userId);
  await rpcOrThrow("decline_hand", { p_lesson_id: lessonId, p_user_id: userId });
}

/** My own hand: raised or not, my place in the queue, and whether I may speak. */
export async function getMyHand(lessonId: string): Promise<HandState> {
  if (isDemo()) return demo.myLiveHand(lessonId);
  const data = await rpcOrThrow<Record<string, unknown>[]>("my_hand", { p_lesson_id: lessonId });
  const r = (data ?? [])[0];
  return {
    raised: Boolean(r?.["raised"]),
    queuePosition:
      r?.["queue_position"] === null || r?.["queue_position"] === undefined
        ? null
        : Number(r["queue_position"]),
    canSpeak: Boolean(r?.["can_speak"]),
  };
}
