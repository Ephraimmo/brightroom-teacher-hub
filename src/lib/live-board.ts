/**
 * The whiteboard in a live lesson (P5-10 and P6-12, db/pending/P5-10-live-board.sql).
 * The teacher's drawing is saved with the normal whiteboard calls
 * (src/lib/whiteboards.ts); these attach, present and read the board.
 */
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { parseItems, type DrawItem } from "@/domain/drawing";
import { rpcOrThrow } from "@/lib/rpc";

type Row = Record<string, unknown>;

export interface LessonBoardChoice {
  id: string;
  title: string;
  pageCount: number;
}

export interface LiveBoardState {
  boardId: string;
  title: string;
  presenting: boolean;
  /** Which page (1 is the first) is being shown. */
  position: number;
  pageId: string;
  items: DrawItem[];
  version: number;
  pageCount: number;
}

/** The host's own boards at the lesson's school. */
export async function listBoardsForLesson(lessonId: string): Promise<LessonBoardChoice[]> {
  if (isDemo()) return demo.listBoardsForLesson(lessonId);
  const data = await rpcOrThrow<Row[]>("my_boards_for_lesson", { p_lesson_id: lessonId });
  return (data ?? []).map((r) => ({
    id: String(r["id"]),
    title: String(r["title"]),
    pageCount: Number(r["page_count"] ?? 0),
  }));
}

export async function setLiveBoard(lessonId: string, boardId: string | null): Promise<void> {
  if (isDemo()) return demo.setLiveBoard(lessonId, boardId);
  await rpcOrThrow("set_live_board", { p_lesson_id: lessonId, p_board_id: boardId });
}

export async function presentLiveBoard(
  lessonId: string,
  presenting: boolean,
  position: number,
): Promise<void> {
  if (isDemo()) return demo.presentLiveBoard(lessonId, presenting, position);
  await rpcOrThrow("present_live_board", {
    p_lesson_id: lessonId,
    p_presenting: presenting,
    p_position: position,
  });
}

/** The saved board page as it is now, or null when nothing is being shown to this person. */
export async function getLiveBoardState(lessonId: string): Promise<LiveBoardState | null> {
  if (isDemo()) return demo.getLiveBoardState(lessonId);
  const data = await rpcOrThrow<Row[]>("live_board_state", { p_lesson_id: lessonId });
  const r = (data ?? [])[0];
  if (!r) return null;
  return {
    boardId: String(r["board_id"]),
    title: String(r["title"]),
    presenting: Boolean(r["presenting"]),
    position: Number(r["position"]),
    pageId: String(r["page_id"]),
    items: parseItems(r["items"]),
    version: Number(r["version"] ?? 1),
    pageCount: Number(r["page_count"] ?? 1),
  };
}
