/**
 * The whiteboard in a live lesson (tracker P5-10 and P6-12). The teacher draws;
 * everyone admitted sees the page they present. Changes travel as small
 * numbered messages in the room, and the saved page in the database is the
 * truth for anyone who joins late, reconnects or misses a message.
 *
 * With one writer there is nothing to reconcile, only ORDER: each message has
 * a sequence number, applying a message twice changes nothing, and a gap
 * means "fetch the saved page again".
 */
import type { DrawItem } from "./drawing";

export const BOARD_TOPIC = "board";
/** LiveKit's reliable data messages must stay under about 15 KB. */
export const MAX_MESSAGE_BYTES = 12_000;

export type BoardMessage =
  | { k: "ops"; pos: number; seq: number; add: DrawItem[]; del: string[] }
  | { k: "page"; pos: number; seq: number }
  | { k: "present"; on: boolean; pos: number; seq: number };

/** What changed between two versions of a page: items to add (new or changed) and ids to remove. */
export function diffItems(
  prev: readonly DrawItem[],
  next: readonly DrawItem[],
): { add: DrawItem[]; del: string[] } {
  const before = new Map(prev.map((i) => [i.id, i]));
  const after = new Map(next.map((i) => [i.id, i]));
  const add: DrawItem[] = [];
  const del: string[] = [];
  for (const item of next) {
    const old = before.get(item.id);
    if (!old) add.push(item);
    else if (old !== item && JSON.stringify(old) !== JSON.stringify(item)) {
      del.push(item.id);
      add.push(item);
    }
  }
  for (const item of prev) if (!after.has(item.id)) del.push(item.id);
  return { add, del };
}

/** Applies a diff. Safe to repeat: adding an id that exists replaces it, removing a missing one does nothing. */
export function applyOps(
  items: readonly DrawItem[],
  add: readonly DrawItem[],
  del: readonly string[],
): DrawItem[] {
  const gone = new Set([...del, ...add.map((i) => i.id)]);
  return [...items.filter((i) => !gone.has(i.id)), ...add];
}

export function encodeMessage(message: BoardMessage): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify(message));
}

/** A message only if it is one we sent (well-formed); anything else is ignored. */
export function decodeMessage(bytes: Uint8Array): BoardMessage | null {
  try {
    const m = JSON.parse(new TextDecoder().decode(bytes)) as Partial<BoardMessage> &
      Record<string, unknown>;
    if (typeof m.seq !== "number" || typeof m.pos !== "number") return null;
    if (m.k === "ops" && Array.isArray(m.add) && Array.isArray(m.del)) {
      return {
        k: "ops",
        pos: m.pos,
        seq: m.seq,
        add: m.add as DrawItem[],
        del: m.del.filter((d): d is string => typeof d === "string"),
      };
    }
    if (m.k === "page") return { k: "page", pos: m.pos, seq: m.seq };
    if (m.k === "present" && typeof m.on === "boolean")
      return { k: "present", on: m.on, pos: m.pos, seq: m.seq };
    return null;
  } catch {
    return null;
  }
}

/** What a follower knows about the page being shown. */
export interface FollowerState {
  pos: number;
  /** The last message applied, or null right after fetching the saved page. */
  seq: number | null;
  items: DrawItem[];
}

export interface FollowResult {
  state: FollowerState;
  /** Fetch the saved page again: a message was missed, or the page or presenting changed. */
  resync: boolean;
}

/** Applies one message from the teacher, keeping order and asking for a resync on a gap. */
export function follow(state: FollowerState, message: BoardMessage): FollowResult {
  if (message.k === "page" || message.k === "present") {
    return { state: { ...state, seq: null }, resync: true };
  }
  if (message.pos !== state.pos) return { state: { ...state, seq: null }, resync: true };
  if (state.seq !== null) {
    if (message.seq <= state.seq) return { state, resync: false }; // a repeat
    if (message.seq !== state.seq + 1) return { state: { ...state, seq: null }, resync: true }; // a gap
  }
  return {
    state: { ...state, seq: message.seq, items: applyOps(state.items, message.add, message.del) },
    resync: false,
  };
}

/** Numbers messages from the teacher's side; a new session starts above any earlier one. */
export function createSequencer(base: number = Date.now()): () => number {
  let n = base;
  return () => {
    n += 1;
    return n;
  };
}

const SETUP_MISSING =
  "The live whiteboard isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function liveBoardError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRB5":
      return "That board has no such page.";
    case "LBRJ2":
      return "You're not in this lesson.";
    case "LBR03":
      return "That board isn't yours, or you don't host this lesson.";
    case "PGRST202":
    case "42P01":
      return SETUP_MISSING;
    default:
      return "The whiteboard didn't update. Please try again.";
  }
}
