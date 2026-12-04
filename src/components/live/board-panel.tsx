import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, FilePlus, Presentation } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DrawingSurface } from "@/components/drawing/drawing-surface";
import {
  activeColor,
  DEFAULT_SETTINGS,
  DrawingToolbar,
  type DrawingSettings,
} from "@/components/drawing/drawing-toolbar";
import { SaveStatusBadge } from "@/components/drawing/save-status";
import { useDrawingAutosave } from "@/components/drawing/use-drawing-autosave";
import { Button } from "@/components/ui/button";
import { BOARD_HEIGHT, PAGE_UNITS, type DrawItem } from "@/domain/drawing";
import {
  createSequencer,
  decodeMessage,
  diffItems,
  encodeMessage,
  follow,
  liveBoardError,
  MAX_MESSAGE_BYTES,
  type BoardMessage,
  type FollowerState,
} from "@/domain/live-board";
import {
  getLiveBoardState,
  listBoardsForLesson,
  presentLiveBoard,
  setLiveBoard,
  type LiveBoardState,
} from "@/lib/live-board";
import {
  addWhiteboardPage,
  listWhiteboardPages,
  saveWhiteboardPage,
  whiteboardErrorMessage,
  type WhiteboardPage,
} from "@/lib/whiteboards";

import type { useClassroom } from "./use-classroom";

type Room = ReturnType<typeof useClassroom>;

/**
 * The whiteboard in the classroom (P5-10, P6-12). The teacher attaches one of
 * their boards, draws, and presents it; learners see the page being presented
 * update as the teacher draws.
 */
export function BoardPanel({
  lessonId,
  host,
  room,
}: {
  lessonId: string;
  host: boolean;
  room: Room;
}) {
  return host ? (
    <HostBoard lessonId={lessonId} room={room} />
  ) : (
    <LearnerBoard lessonId={lessonId} room={room} />
  );
}

// ---------------------------------------------------------------------------
// The teacher

function HostBoard({ lessonId, room }: { lessonId: string; room: Room }) {
  const queryClient = useQueryClient();
  const stateKey = ["live-board", lessonId];
  const state = useQuery({
    queryKey: stateKey,
    retry: false,
    queryFn: () => getLiveBoardState(lessonId),
  });
  const choices = useQuery({
    queryKey: ["board-choices", lessonId],
    retry: false,
    queryFn: () => listBoardsForLesson(lessonId),
  });
  const next = useRef(createSequencer());
  const send = useCallback(
    (message: BoardMessage) => {
      const bytes = encodeMessage(message);
      // A change too big for one message is skipped: learners fetch the saved page instead.
      if (bytes.byteLength <= MAX_MESSAGE_BYTES) room.sendBoard(bytes);
      else room.sendBoard(encodeMessage({ k: "page", pos: message.pos, seq: next.current() }));
    },
    [room],
  );
  const attach = useMutation({
    mutationFn: (boardId: string | null) => setLiveBoard(lessonId, boardId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: stateKey }),
  });
  const present = useMutation({
    mutationFn: (v: { on: boolean; pos: number }) => presentLiveBoard(lessonId, v.on, v.pos),
    onSuccess: (_d, v) => {
      send({ k: "present", on: v.on, pos: v.pos, seq: next.current() });
      void queryClient.invalidateQueries({ queryKey: stateKey });
    },
  });
  const [chosen, setChosen] = useState("");
  const board = state.data;

  return (
    <section className="chat-panel" role="region" aria-label="Whiteboard">
      <div className="sent-notice-head">
        <strong>
          <Presentation aria-hidden="true" /> Whiteboard
        </strong>
        {board ? (
          <Button
            type="button"
            size="sm"
            variant={board.presenting ? "default" : "outline"}
            aria-pressed={board.presenting}
            disabled={present.isPending}
            onClick={() => present.mutate({ on: !board.presenting, pos: board.position })}
          >
            {board.presenting ? "Stop presenting" : "Present to everyone"}
          </Button>
        ) : null}
      </div>
      {!board ? (
        <div className="classroom-devices">
          <label>
            Choose one of your boards
            <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
              <option value="">Choose…</option>
              {(choices.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title} ({b.pageCount} {b.pageCount === 1 ? "page" : "pages"})
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            size="sm"
            disabled={!chosen || attach.isPending}
            onClick={() => attach.mutate(chosen)}
          >
            Use this board
          </Button>
          {choices.isSuccess && (choices.data ?? []).length === 0 ? (
            <p className="form-hint">
              You have no boards at this school yet. Create one under Teaching, Whiteboard.
            </p>
          ) : null}
        </div>
      ) : (
        <>
          <p className="form-hint">
            {board.presenting
              ? "Everyone in the lesson can see this page as you draw."
              : "Only you can see the board. Press Present to everyone to show it."}
          </p>
          <HostEditor
            lessonId={lessonId}
            board={board}
            send={send}
            next={next.current}
            onPage={(pos) => present.mutate({ on: board.presenting, pos })}
          />
          <div className="timetable-slot-actions">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={attach.isPending}
              onClick={() => attach.mutate(null)}
            >
              Use a different board
            </Button>
          </div>
        </>
      )}
      {attach.error || present.error ? (
        <p className="form-error" role="alert">
          {liveBoardError(attach.error ?? present.error)}
        </p>
      ) : null}
    </section>
  );
}

function HostEditor({
  lessonId,
  board,
  send,
  next,
  onPage,
}: {
  lessonId: string;
  board: LiveBoardState;
  send: (m: BoardMessage) => void;
  next: () => number;
  onPage: (position: number) => void;
}) {
  const queryClient = useQueryClient();
  const pages = useQuery({
    queryKey: ["board-pages", board.boardId],
    retry: false,
    queryFn: () => listWhiteboardPages(board.boardId),
  });
  const page = pages.data?.find((p) => p.position === board.position) ?? null;
  const addPage = useMutation({
    mutationFn: () => addWhiteboardPage(board.boardId, board.position),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["board-pages", board.boardId] });
      onPage(board.position + 1);
    },
  });
  if (pages.isLoading) return <p className="form-hint">Loading the board…</p>;
  if (pages.isError || !pages.data)
    return <p className="form-error">{whiteboardErrorMessage(pages.error)}</p>;
  const count = pages.data.length;
  return (
    <>
      <div className="timetable-slot-actions" role="group" aria-label="Board pages">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={board.position <= 1}
          onClick={() => onPage(board.position - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span>
          Page {board.position} of {count}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={board.position >= count}
          onClick={() => onPage(board.position + 1)}
          aria-label="Next page"
        >
          <ChevronRight aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={addPage.isPending || count >= 50}
          onClick={() => addPage.mutate()}
        >
          <FilePlus aria-hidden="true" /> Add a page
        </Button>
      </div>
      {page ? (
        <PageEditor
          key={page.id}
          lessonId={lessonId}
          page={page}
          presenting={board.presenting}
          send={send}
          next={next}
        />
      ) : null}
    </>
  );
}

function PageEditor({
  lessonId: _lessonId,
  page,
  presenting,
  send,
  next,
}: {
  lessonId: string;
  page: WhiteboardPage;
  presenting: boolean;
  send: (m: BoardMessage) => void;
  next: () => number;
}) {
  const [settings, setSettings] = useState<DrawingSettings>(DEFAULT_SETTINGS);
  const loaded = useMemo(() => ({ items: page.items, version: page.version }), [page]);
  const pageId = page.id;
  const save = useCallback(
    (items: DrawItem[], version: number) => saveWhiteboardPage(pageId, items, version),
    [pageId],
  );
  const drawing = useDrawingAutosave(loaded, save);
  const sent = useRef<DrawItem[]>(page.items);
  const items = drawing.history?.present ?? page.items;

  // Tell everyone what changed, as it changes (only while presenting).
  useEffect(() => {
    const { add, del } = diffItems(sent.current, items);
    if (add.length === 0 && del.length === 0) return;
    sent.current = items;
    if (presenting) send({ k: "ops", pos: page.position, seq: next(), add, del });
  }, [items, presenting, send, next, page.position]);

  return (
    <>
      <DrawingToolbar
        settings={settings}
        onChange={setSettings}
        canUndo={(drawing.history?.past.length ?? 0) > 0}
        canRedo={(drawing.history?.future.length ?? 0) > 0}
        onUndo={drawing.undo}
        onRedo={drawing.redo}
        onClear={drawing.clear}
      />
      <div className="whiteboard-sheet" style={{ aspectRatio: `${PAGE_UNITS} / ${BOARD_HEIGHT}` }}>
        <DrawingSurface
          height={BOARD_HEIGHT}
          items={items}
          tool={settings.tool}
          color={activeColor(settings)}
          size={settings.size}
          penOnly={settings.penOnly ? true : "auto"}
          onChange={drawing.draw}
          label={`Whiteboard page ${page.position}`}
        />
        <SaveStatusBadge
          status={drawing.status}
          describe={whiteboardErrorMessage}
          isConflict={() => false}
          onRetry={drawing.retry}
          onReload={() => undefined}
        />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Learners

function LearnerBoard({ lessonId, room }: { lessonId: string; room: Room }) {
  const stateKey = ["live-board", lessonId];
  const state = useQuery({
    queryKey: stateKey,
    retry: false,
    refetchInterval: 8_000,
    queryFn: () => getLiveBoardState(lessonId),
  });
  const [view, setView] = useState<FollowerState | null>(null);
  const queryClient = useQueryClient();

  // The saved page is the truth: adopt it whenever it is fetched.
  useEffect(() => {
    const s = state.data;
    setView(s && s.presenting ? { pos: s.position, seq: null, items: s.items } : null);
  }, [state.data]);

  // Come back to the room (a reconnect) and read the board again.
  useEffect(() => {
    if (room.status === "connected") void queryClient.invalidateQueries({ queryKey: stateKey });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.status]);

  // Apply the teacher's changes in order; a gap or a page change means fetch the saved page.
  useEffect(
    () =>
      room.subscribeBoard((payload) => {
        const message = decodeMessage(payload);
        if (!message) return;
        setView((current) => {
          if (!current) {
            void queryClient.invalidateQueries({ queryKey: stateKey });
            return current;
          }
          const result = follow(current, message);
          if (result.resync) void queryClient.invalidateQueries({ queryKey: stateKey });
          return result.state;
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [room.subscribeBoard],
  );

  if (!view) return null;
  return (
    <section className="chat-panel" role="region" aria-label="Whiteboard">
      <strong>
        <Presentation aria-hidden="true" /> {state.data?.title ?? "Whiteboard"}
        {state.data ? ` · page ${view.pos} of ${state.data.pageCount}` : ""}
      </strong>
      <div className="whiteboard-sheet" style={{ aspectRatio: `${PAGE_UNITS} / ${BOARD_HEIGHT}` }}>
        <DrawingSurface
          height={BOARD_HEIGHT}
          items={view.items}
          tool="select"
          color={DEFAULT_SETTINGS.color}
          size={DEFAULT_SETTINGS.size}
          penOnly="auto"
          label="The teacher's whiteboard"
        />
      </div>
    </section>
  );
}
