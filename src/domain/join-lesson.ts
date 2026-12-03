/**
 * Joining a live lesson and the waiting room (tracker P6-03). The database
 * applies the same rules (db/pending/P6-03-join-lessons.sql); demo mode and the
 * screens use these directly.
 */
import type { LiveLessonStatus } from "./live-lessons";

export const JOIN_OPENS_MINUTES = 15;
/** Arriving later than this after the start counts as late. */
export const LATE_AFTER_MINUTES = 5;

export type JoinStatus = "waiting" | "admitted" | "removed" | "left";
export type JoinRole = "host" | "learner";

/** Where a person stands in a lesson. */
export interface JoinState {
  status: JoinStatus;
  role: JoinRole;
  waitingRoom: boolean;
  late: boolean;
}

export interface RosterEntry {
  userId: string;
  name: string;
  role: JoinRole;
  status: JoinStatus;
  requestedAt: string;
  late: boolean;
  /** May publish audio and video (hosts always; learners once the teacher allows it). */
  canSpeak: boolean;
  /** The teacher muted them. */
  muted: boolean;
  /** When they raised their hand, or null. */
  handRaisedAt: string | null;
  /** 1 is next in the speaking queue; null when the hand is down. */
  queuePosition: number | null;
}

/** A learner's own hand. */
export interface HandState {
  raised: boolean;
  queuePosition: number | null;
  canSpeak: boolean;
}

/** What a learner sees about their hand. */
export function handText(h: HandState): string {
  if (h.canSpeak) return "You may speak.";
  if (!h.raised) return "";
  return h.queuePosition === 1
    ? "Your hand is up. You're next."
    : `Your hand is up. You're number ${h.queuePosition ?? "?"} in the queue.`;
}

/** People with a raised hand, in the order they raised it. */
export function handQueue<T extends { handRaisedAt: string | null }>(people: readonly T[]): T[] {
  return people
    .filter((p) => p.handRaisedAt)
    .sort((a, b) => String(a.handRaisedAt).localeCompare(String(b.handRaisedAt)));
}

export type JoinWindow = "early" | "open" | "closed" | "cancelled";

/** Is the lesson open for joining at this moment? */
export function joinWindow(
  lesson: { startsAt: string; endsAt: string; status: LiveLessonStatus },
  now: Date = new Date(),
): JoinWindow {
  if (lesson.status === "cancelled") return "cancelled";
  const t = now.getTime();
  if (lesson.status === "ended" || t > new Date(lesson.endsAt).getTime()) return "closed";
  if (t < new Date(lesson.startsAt).getTime() - JOIN_OPENS_MINUTES * 60_000) return "early";
  return "open";
}

/** Minutes until the room opens (0 when open or past). */
export function minutesUntilOpen(lesson: { startsAt: string }, now: Date = new Date()): number {
  const opens = new Date(lesson.startsAt).getTime() - JOIN_OPENS_MINUTES * 60_000;
  return Math.max(0, Math.ceil((opens - now.getTime()) / 60_000));
}

export type JoinDenial = "not_in_class" | "access" | "plan";

/**
 * Whether a learner may take part: in the class now, learning access on (no
 * pause and an active subscription) and a plan that includes live lessons.
 */
export function learnerJoinDenial(input: {
  inClass: boolean;
  accessOn: boolean;
  planHasLiveLessons: boolean;
}): JoinDenial | null {
  if (!input.inClass) return "not_in_class";
  if (!input.accessOn) return "access";
  if (!input.planHasLiveLessons) return "plan";
  return null;
}

/** What the person sees for their place in the lesson. */
export function joinHeadline(s: JoinState | null): string {
  if (!s) return "";
  if (s.status === "waiting") return "You're in the waiting room. Your teacher will let you in.";
  if (s.status === "admitted")
    return s.role === "host" ? "You're in as the teacher." : "You're in the lesson.";
  if (s.status === "removed") return "The teacher removed you from this lesson.";
  return "You left the lesson. You can join again while it's on.";
}

const SETUP_MISSING =
  "Joining lessons isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function joinError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRJ1":
      return hint === "early"
        ? `Joining opens ${JOIN_OPENS_MINUTES} minutes before the lesson starts.`
        : hint === "cancelled"
          ? "This lesson was cancelled."
          : "This lesson has ended.";
    case "LBRJ2":
      return hint === "not_in_class"
        ? "You aren't in this lesson's class."
        : hint === "plan"
          ? "Your plan doesn't include live lessons. A parent can change the plan under Subscriptions."
          : "Your learning access is off right now (paused, or no active subscription).";
    case "LBRJ3":
      return "The teacher removed you from this lesson, so you can't join it again.";
    case "LBR02":
      return "Give a reason (at least 3 characters).";
    case "LBR03":
      return "That lesson couldn't be found.";
    case "42501":
      return "Sign in to join.";
    case "PGRST202":
    case "42P01":
      return SETUP_MISSING;
    default:
      return "That didn't work. Please try again.";
  }
}
