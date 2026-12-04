/**
 * Lesson recording rules (tracker P6-13). Pure, so the wording and the checks
 * can be tested without a browser or LiveKit. The database enforces the same
 * rules (db/pending/P6-13-recordings.sql).
 */

export type RecordingStatus = "recording" | "processing" | "ready" | "failed" | "deleted";

/** Recordings are kept this long, then deleted. */
export const RETENTION_DAYS = 90;

export const RECORDING_NOTICE =
  "This lesson may be recorded. You will see a red banner while recording is on. Recordings are kept for 90 days and only your teacher, the school's administrators and the class can watch them.";

export interface RecordingState {
  /** The school has switched on lesson recording. */
  allowed: boolean;
  active: boolean;
  /** When the current recording began. */
  since: string | null;
}

export interface LessonRecording {
  id: string;
  status: RecordingStatus;
  startedAt: string;
  durationSeconds: number | null;
  retentionUntil: string | null;
  /** Started by the person looking at the list. */
  mine: boolean;
}

/** What the teacher's record button should do and say. */
export function recordButton(
  state: RecordingState | null,
  lessonLive: boolean,
): { label: string; disabled: boolean; hint: string | null } {
  if (!state || !state.allowed) {
    return {
      label: "Record lesson",
      disabled: true,
      hint: "Recording is off at your school. A school administrator can switch it on in Settings.",
    };
  }
  if (state.active) return { label: "Stop recording", disabled: false, hint: null };
  if (!lessonLive) {
    return { label: "Record lesson", disabled: true, hint: "Start the lesson first." };
  }
  return {
    label: "Record lesson",
    disabled: false,
    hint: "Everyone in the room is told when recording starts.",
  };
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** Whole days left before the recording is deleted (never negative). */
export function daysLeft(retentionUntil: string | null, now: Date = new Date()): number | null {
  if (!retentionUntil) return null;
  const ms = new Date(retentionUntil).getTime() - now.getTime();
  return Math.max(0, Math.ceil(ms / 86_400_000));
}

export function statusLabel(status: RecordingStatus): string {
  switch (status) {
    case "recording":
      return "Recording now";
    case "processing":
      return "Being prepared";
    case "ready":
      return "Ready to watch";
    case "failed":
      return "Recording failed";
    default:
      return "Deleted";
  }
}

/** Friendly wording for the recording error codes. */
export function recordingMessage(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  switch (code) {
    case "LBRR1":
      return "Recording is off at this school. A school administrator can switch it on in Settings.";
    case "LBRR2":
      return "The lesson isn't live, or recording has already started or stopped.";
    case "LBRR3":
      return "A learner who can speak hasn't been cleared for recording. Ask them to stop speaking, or leave recording off.";
    case "LBRR4":
      return "That recording isn't available to you.";
    case "LBRV1":
      return "Live video isn't set up yet.";
    case "LBRV2":
      return "Recording storage isn't set up yet. Ask your administrator.";
    case "LBR03":
      return "Lesson not found.";
    default:
      return "Something went wrong with the recording. Please try again.";
  }
}
