/**
 * Hybrid lessons (P6-11, db/pending/P6-11-hybrid-room.sql): marking which
 * learners are physically in the room. Every check happens in the database.
 */
import { rpcOrThrow } from "@/lib/rpc";

type Row = Record<string, unknown>;

/** The learners marked as in the room (the host and school admins). */
export async function getInRoomLearners(lessonId: string): Promise<string[]> {
  const data = await rpcOrThrow<Row[]>("live_lesson_inroom_learners", { p_lesson_id: lessonId });
  return (data ?? []).map((r) => String(r["learner_id"]));
}

/** Sets exactly who is in the room. Returns how many. */
export async function setInRoomLearners(lessonId: string, learnerIds: string[]): Promise<number> {
  const n = await rpcOrThrow<number>("set_inroom_learners", {
    p_lesson_id: lessonId,
    p_learner_ids: learnerIds,
  });
  return Number(n ?? 0);
}
