/**
 * Live video rules that don't depend on the provider (tracker P6-01).
 * A person gets a token for one room with a role; the role decides what the
 * token lets them do. The provider code (src/lib/video) turns these grants
 * into whatever the provider expects.
 */

/**
 * host: the teacher. participant: a learner (listens until allowed to speak).
 * speaker: a learner the teacher has allowed to speak. observer: watches only.
 */
export type VideoRole = "host" | "participant" | "speaker" | "observer";

export interface RoomGrants {
  room: string;
  canJoin: boolean;
  /** Send audio, video or screen share. Learners start without it and are granted it by the teacher. */
  canPublish: boolean;
  canSubscribe: boolean;
  /** Chat, hand raising and whiteboard messages. */
  canPublishData: boolean;
  /** Mute others, admit, remove, end the lesson. */
  isAdmin: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** The provider's room for a lesson. Anything that isn't a lesson id is refused. */
export function roomNameFor(lessonId: string): string {
  if (!UUID.test(lessonId)) throw new Error("A lesson id is needed to name the room.");
  return `lesson-${lessonId.toLowerCase()}`;
}

/** A room name safe to send to the provider (letters, digits, - and _). */
export const isSafeRoomName = (name: string): boolean => SAFE_NAME.test(name);

export function grantsFor(role: VideoRole, room: string): RoomGrants {
  if (!isSafeRoomName(room)) throw new Error("That room name isn't allowed.");
  switch (role) {
    case "host":
      return {
        room,
        canJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        isAdmin: true,
      };
    case "participant":
      return {
        room,
        canJoin: true,
        canPublish: false,
        canSubscribe: true,
        canPublishData: true,
        isAdmin: false,
      };
    case "speaker":
      return {
        room,
        canJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        isAdmin: false,
      };
    case "observer":
      return {
        room,
        canJoin: true,
        canPublish: false,
        canSubscribe: true,
        canPublishData: false,
        isAdmin: false,
      };
  }
}

export const DEFAULT_TOKEN_SECONDS = 2 * 60 * 60;
export const MIN_TOKEN_SECONDS = 60;
export const MAX_TOKEN_SECONDS = 6 * 60 * 60;

/** How long a token lives: a lesson's length, never longer than six hours. */
export function clampTokenSeconds(seconds: number | undefined): number {
  if (seconds === undefined || !Number.isFinite(seconds)) return DEFAULT_TOKEN_SECONDS;
  return Math.min(MAX_TOKEN_SECONDS, Math.max(MIN_TOKEN_SECONDS, Math.round(seconds)));
}

/** What the setup check reports; booleans only, never the values of secrets. */
export interface VideoSetupStatus {
  provider: "livekit" | "demo";
  hasUrl: boolean;
  hasKey: boolean;
  hasSecret: boolean;
  /** Result of creating and removing a throw-away room, or null if keys are missing or it wasn't run. */
  roomTest: { ok: boolean; message: string } | null;
}

export const videoConfigured = (s: VideoSetupStatus): boolean =>
  s.hasUrl && s.hasKey && s.hasSecret;
