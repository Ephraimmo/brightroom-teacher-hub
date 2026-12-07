/**
 * Hybrid lessons (tracker P6-11): learners in the room and learners online in
 * one session. The teacher's device is the room's connection. Pure rules for
 * the room microphone, keeping remote voices from feeding back, and counting
 * learners who are physically present.
 */
import type { AttendanceRow, AttendanceStatus } from "./attendance";

/** Microphone settings that suit a room: pick up distant voices, drop echo and noise. */
export const ROOM_MIC = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
} as const;
/** Settings for one person close to the microphone. */
export const PERSONAL_MIC = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
} as const;

/** Remote voices are turned down this far while the room is talking, to stop feedback. */
export const DUCKED_VOLUME = 0.3;

/**
 * Volume for remote learners' voices through the room speakers. While the room
 * is speaking (the room microphone hears someone) it drops, so the microphone
 * doesn't pick up the speakers; it comes back when the room is quiet.
 */
export function remoteVolume(opts: {
  roomVolume: number;
  roomSpeaking: boolean;
  autoDuck: boolean;
}): number {
  const base = Math.min(1, Math.max(0, opts.roomVolume));
  return opts.autoDuck && opts.roomSpeaking ? Math.min(base, DUCKED_VOLUME) : base;
}

/**
 * Attendance with learners marked as in the room counted present. Someone in
 * the room who also joined online keeps the better of the two statuses.
 */
export function mergeInRoom(
  rows: readonly AttendanceRow[],
  inRoom: ReadonlySet<string>,
  lessonMinutes: number,
): AttendanceRow[] {
  const rank: Record<AttendanceStatus, number> = { absent: 0, partial: 1, late: 2, present: 3 };
  return rows.map((r) => {
    if (!inRoom.has(r.learnerId)) return r;
    const status = rank[r.status] >= rank.present ? r.status : "present";
    return { ...r, status, minutes: Math.max(r.minutes, lessonMinutes), inRoom: true };
  });
}

const SETUP_MISSING =
  "Hybrid lessons aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function hybridError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRH1":
      return "That learner isn't in this class, or the lesson is too old to change.";
    case "LBR03":
      return "You can only mark learners for lessons you teach.";
    case "PGRST202":
    case "42P01":
      return SETUP_MISSING;
    default:
      return "That didn't save. Please try again.";
  }
}
