/**
 * Lesson recording (P6-13, db/pending/P6-13-recordings.sql). Starting, stopping
 * and playing go through server functions (src/lib/recording.functions.ts),
 * because LiveKit and the storage bucket are only reachable from the server.
 * Reading who is recording and the list of recordings is a plain database call.
 */
import type { LessonRecording, RecordingState, RecordingStatus } from "@/domain/recording";
import { rpcOrThrow } from "@/lib/rpc";

type Row = Record<string, unknown>;

/** Is recording allowed here, and is it running now? For anyone in the lesson. */
export async function getRecordingState(lessonId: string): Promise<RecordingState> {
  const data = await rpcOrThrow<Row[]>("live_recording_active", { p_lesson_id: lessonId });
  const r = (data ?? [])[0];
  return {
    allowed: Boolean(r?.["allowed"]),
    active: Boolean(r?.["active"]),
    since: (r?.["since"] as string | null | undefined) ?? null,
  };
}

export async function startRecording(lessonId: string): Promise<void> {
  const { startLessonRecording } = await import("@/lib/recording.functions");
  await startLessonRecording({ data: { lessonId } });
}

export async function stopRecording(lessonId: string): Promise<void> {
  const { stopLessonRecording } = await import("@/lib/recording.functions");
  await stopLessonRecording({ data: { lessonId } });
}

export async function listLessonRecordings(lessonId: string): Promise<LessonRecording[]> {
  const data = await rpcOrThrow<Row[]>("lesson_recordings", { p_lesson_id: lessonId });
  return (data ?? []).map((r) => ({
    id: String(r["id"]),
    status: String(r["status"]) as RecordingStatus,
    startedAt: String(r["started_at"]),
    durationSeconds: r["duration_seconds"] == null ? null : Number(r["duration_seconds"]),
    retentionUntil: (r["retention_until"] as string | null) ?? null,
    mine: Boolean(r["mine"]),
  }));
}

/** A link that plays the recording, or null in the demo (which has no real file). */
export async function getRecordingUrl(recordingId: string): Promise<string | null> {
  const { getRecordingLink } = await import("@/lib/recording.functions");
  return (await getRecordingLink({ data: { recordingId } })).url;
}
