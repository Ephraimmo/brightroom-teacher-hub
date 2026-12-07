import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FilePlus,
  Maximize,
  Minimize,
  PenLine,
  Plus,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { DrawingSurface } from "@/components/drawing/drawing-surface";
import {
  activeColor,
  DEFAULT_SETTINGS,
  DrawingToolbar,
  type DrawingSettings,
} from "@/components/drawing/drawing-toolbar";
import { SaveStatusBadge } from "@/components/drawing/save-status";
import { useDrawingAutosave } from "@/components/drawing/use-drawing-autosave";
import { SchoolSwitcher } from "@/components/school/school-switcher";
import { useCurrentSchool } from "@/components/school/use-current-school";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { auditWhen } from "@/domain/audit";
import { BOARD_HEIGHT, PAGE_UNITS, type DrawItem } from "@/domain/drawing";
import {
  addWhiteboardPage,
  createWhiteboard,
  deleteWhiteboardPage,
  listWhiteboardPages,
  listWhiteboards,
  saveWhiteboardPage,
  updateWhiteboard,
  whiteboardErrorMessage,
  type Whiteboard,
  type WhiteboardPage,
} from "@/lib/whiteboards";

/** Teaching → Whiteboard (P5-08, tablet and stylus support P5-09). */
export function WhiteboardsPage({ boardId }: { boardId: string | null }) {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool("teacher");
  return (
    <AppShell
      role="teacher"
      eyebrow="TEACHING WORKSPACE"
      title="Whiteboard"
      description="Write, draw and explain with a mouse, finger or stylus. Boards save as you go."
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState
          icon={PenLine}
          title="No school linked to your account yet"
          description="Your whiteboards appear here once you're a member of a school."
        />
      ) : (
        <Boards
          key={current.institutionId}
          institutionId={current.institutionId}
          boardId={boardId}
        />
      )}
    </AppShell>
  );
}

function Boards({ institutionId, boardId }: { institutionId: string; boardId: string | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [archived, setArchived] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const boards = useQuery({
    queryKey: ["whiteboards", institutionId, archived],
    queryFn: () => listWhiteboards(institutionId, archived),
    retry: false,
  });
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ["whiteboards", institutionId] }),
    [queryClient, institutionId],
  );
  const create = useMutation({
    mutationFn: () => createWhiteboard(institutionId, title),
    onSuccess: (id) => {
      setTitle("");
      refresh();
      void navigate({ to: "/teach/whiteboard", search: { board: id } });
    },
    onError: (error) => setMessage(whiteboardErrorMessage(error)),
  });

  const open = boardId ? (boards.data ?? []).find((b) => b.id === boardId) : undefined;

  if (boardId) {
    return (
      <>
        <p>
          <Link to="/teach/whiteboard" search={{}} className="dashboard-link">
            <ArrowLeft aria-hidden="true" className="inline-icon" /> All whiteboards
          </Link>
        </p>
        {boards.isLoading ? (
          <LoadingState label="Opening the board…" rows={4} />
        ) : open ? (
          <Board key={open.id} board={open} onChanged={refresh} />
        ) : (
          <EmptyState
            icon={PenLine}
            title="Whiteboard not found"
            description="It may be archived, belong to another school, or no longer be shared."
          />
        )}
      </>
    );
  }

  const list = boards.data ?? [];
  return (
    <>
      <form
        className="workspace-panel resource-search paper-search"
        onSubmit={(e) => {
          e.preventDefault();
          setMessage(null);
          if (!title.trim()) setMessage("Give the new board a title.");
          else create.mutate();
        }}
        noValidate
      >
        <FormField id="board-title" label="New whiteboard">
          <Input
            value={title}
            maxLength={100}
            placeholder="For example: Grade 9 Algebra"
            onChange={(e) => setTitle(e.currentTarget.value)}
          />
        </FormField>
        <Button type="submit" disabled={create.isPending}>
          <Plus aria-hidden="true" />
          Create
        </Button>
        <label className="resource-archived-toggle">
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => setArchived(e.currentTarget.checked)}
          />
          Show my archived boards
        </label>
      </form>
      {message ? (
        <p className="form-message" role="alert">
          {message}
        </p>
      ) : null}
      <section className="workspace-panel" aria-labelledby="boards-heading">
        <SectionHeader eyebrow="BOARDS" title={<span id="boards-heading">Whiteboards</span>} />
        {boards.isLoading ? (
          <LoadingState label="Loading boards…" rows={3} />
        ) : boards.isError ? (
          <ErrorState
            title="Your boards didn't load"
            description={whiteboardErrorMessage(boards.error)}
            onRetry={() => void boards.refetch()}
          />
        ) : list.length === 0 ? (
          <EmptyState
            icon={PenLine}
            title={archived ? "Nothing archived" : "No whiteboards yet"}
            description="Create a board to start writing."
          />
        ) : (
          <ul className="resource-items" aria-label="Whiteboards">
            {list.map((b) => (
              <li key={b.id} className="resource-item" aria-label={b.title}>
                <div className="resource-item-main">
                  <strong>{b.title}</strong>
                  <span className="resource-meta">
                    {b.pageCount} {b.pageCount === 1 ? "page" : "pages"} ·{" "}
                    {b.isMine ? "Yours" : `By ${b.ownerName}`} · Updated {auditWhen(b.updatedAt)}
                  </span>
                </div>
                <div className="resource-item-side">
                  {b.shared ? <StatusPill tone="info">Shared with staff</StatusPill> : null}
                  {b.archived ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void updateWhiteboard(b.id, b.title, b.shared, false)
                          .then(refresh)
                          .catch((e) => setMessage(whiteboardErrorMessage(e)))
                      }
                    >
                      Restore <span className="sr-only">{b.title}</span>
                    </Button>
                  ) : (
                    <Button size="sm" asChild>
                      <Link to="/teach/whiteboard" search={{ board: b.id }}>
                        Open <span className="sr-only">{b.title}</span>
                      </Link>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Board({ board, onChanged }: { board: Whiteboard; onChanged: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [settings, setSettings] = useState<DrawingSettings>(DEFAULT_SETTINGS);
  const [fullscreen, setFullscreen] = useState(false);
  const [title, setTitle] = useState(board.title);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const pages = useQuery({
    queryKey: ["whiteboard-pages", board.id],
    queryFn: () => listWhiteboardPages(board.id),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen?.().catch(() => setFullscreen(false));
  };

  const act = async (work: () => Promise<unknown>, after?: () => void) => {
    setMessage(null);
    try {
      await work();
      after?.();
      onChanged();
    } catch (error) {
      setMessage(whiteboardErrorMessage(error));
    }
  };

  if (pages.isLoading) return <LoadingState label="Opening the board…" rows={4} />;
  if (pages.isError) {
    return (
      <ErrorState
        title="The board didn't open"
        description={whiteboardErrorMessage(pages.error)}
        onRetry={() => void pages.refetch()}
      />
    );
  }
  const list = pages.data ?? [];
  const at = Math.min(index, Math.max(list.length - 1, 0));
  const page = list[at];

  return (
    <div className="whiteboard" ref={stage}>
      <div className="whiteboard-head">
        {board.isMine ? (
          <form
            className="resource-search"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => updateWhiteboard(board.id, title, board.shared, false));
            }}
          >
            <label className="sr-only" htmlFor="board-name">
              Board title
            </label>
            <Input
              id="board-name"
              value={title}
              maxLength={100}
              onChange={(e) => setTitle(e.currentTarget.value)}
            />
            <Button type="submit" size="sm" variant="outline" disabled={title === board.title}>
              Rename
            </Button>
          </form>
        ) : (
          <strong>
            {board.title} · by {board.ownerName} (read only)
          </strong>
        )}
        <div className="resource-actions">
          {board.isMine ? (
            <>
              <label className="resource-archived-toggle">
                <input
                  type="checkbox"
                  checked={board.shared}
                  onChange={(e) => {
                    const shared = e.currentTarget.checked;
                    void act(() => updateWhiteboard(board.id, board.title, shared, false));
                  }}
                />
                Share with staff
              </label>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void act(
                    () => updateWhiteboard(board.id, board.title, board.shared, true),
                    () => void navigate({ to: "/teach/whiteboard", search: {} }),
                  )
                }
              >
                Archive
              </Button>
            </>
          ) : null}
          <Button size="sm" variant="outline" onClick={toggleFullscreen}>
            {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
            {fullscreen ? "Exit full screen" : "Full screen"}
          </Button>
        </div>
      </div>
      {message ? (
        <p className="form-message" role="alert">
          {message}
        </p>
      ) : null}
      <div className="whiteboard-pages" role="group" aria-label="Pages">
        <Button
          size="icon"
          variant="ghost"
          aria-label="Previous page"
          disabled={at === 0}
          onClick={() => setIndex(at - 1)}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span aria-live="polite">
          Page {at + 1} of {list.length}
        </span>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Next page"
          disabled={at >= list.length - 1}
          onClick={() => setIndex(at + 1)}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
        {board.isMine && page ? (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void act(
                  () => addWhiteboardPage(board.id, page.position),
                  () => void pages.refetch().then(() => setIndex(at + 1)),
                )
              }
            >
              <FilePlus aria-hidden="true" />
              Add page
            </Button>
            <Button
              size="sm"
              variant={confirmDelete ? "destructive" : "ghost"}
              disabled={list.length <= 1}
              onBlur={() => setConfirmDelete(false)}
              onClick={() => {
                if (!confirmDelete) {
                  setConfirmDelete(true);
                  return;
                }
                setConfirmDelete(false);
                void act(
                  () => deleteWhiteboardPage(page.id),
                  () => void pages.refetch().then(() => setIndex(Math.max(at - 1, 0))),
                );
              }}
            >
              <Trash2 aria-hidden="true" />
              {confirmDelete ? "Delete this page?" : "Delete page"}
            </Button>
          </>
        ) : null}
      </div>
      {page ? (
        <BoardPage
          key={page.id}
          page={page}
          editable={board.isMine}
          settings={settings}
          onSettings={setSettings}
          onReload={() => void pages.refetch()}
          onSaved={(items, version) => {
            // Keep the loaded pages current, so turning back shows the latest drawing.
            const found = list.find((p) => p.id === page.id);
            if (found) Object.assign(found, { items, version });
          }}
        />
      ) : null}
    </div>
  );
}

const isConflict = (error: unknown) => (error as { code?: string } | null)?.code === "LBRW2";

function BoardPage({
  page,
  editable,
  settings,
  onSettings,
  onReload,
  onSaved,
}: {
  page: WhiteboardPage;
  editable: boolean;
  settings: DrawingSettings;
  onSettings: (s: DrawingSettings) => void;
  onReload: () => void;
  onSaved: (items: DrawItem[], version: number) => void;
}) {
  const loaded = useMemo(
    () => ({ items: page.items, version: page.version }),
    // Reload only when the server's copy is fetched again (a new page object).
    [page],
  );
  const savedRef = useRef(onSaved);
  savedRef.current = onSaved;
  const pageId = page.id;
  const save = useCallback(
    async (items: DrawItem[], version: number) => {
      const next = await saveWhiteboardPage(pageId, items, version);
      savedRef.current(items, next);
      return next;
    },
    [pageId],
  );
  const drawing = useDrawingAutosave(loaded, save);

  return (
    <>
      {editable ? (
        <DrawingToolbar
          settings={settings}
          onChange={onSettings}
          canUndo={(drawing.history?.past.length ?? 0) > 0}
          canRedo={(drawing.history?.future.length ?? 0) > 0}
          onUndo={drawing.undo}
          onRedo={drawing.redo}
          onClear={drawing.clear}
        />
      ) : null}
      <div className="whiteboard-sheet" style={{ aspectRatio: `${PAGE_UNITS} / ${BOARD_HEIGHT}` }}>
        <DrawingSurface
          height={BOARD_HEIGHT}
          items={drawing.history?.present ?? page.items}
          tool={editable ? settings.tool : "select"}
          color={activeColor(settings)}
          size={settings.size}
          penOnly={settings.penOnly ? true : "auto"}
          {...(editable ? { onChange: drawing.draw } : {})}
          label={`Whiteboard page ${page.position}`}
        />
        {editable ? (
          <SaveStatusBadge
            status={drawing.status}
            describe={whiteboardErrorMessage}
            isConflict={isConflict}
            onRetry={drawing.retry}
            onReload={onReload}
          />
        ) : null}
      </div>
    </>
  );
}
