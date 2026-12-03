import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DrawingSurface } from "@/components/drawing/drawing-surface";
import { activeColor, type DrawingSettings } from "@/components/drawing/drawing-toolbar";
import { SaveStatusBadge } from "@/components/drawing/save-status";
import { useDrawingAutosave } from "@/components/drawing/use-drawing-autosave";
import { Button } from "@/components/ui/button";
import type { DrawItem } from "@/domain/drawing";
import {
  annotationErrorMessage,
  loadAnnotations,
  saveAnnotations,
  type PageRef,
} from "@/lib/annotations";

export interface PageActions {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  clear: () => void;
  shared: boolean;
  setShared: (shared: boolean) => void;
}

const isConflict = (error: unknown) => (error as { code?: string } | null)?.code === "LBRA2";

/**
 * My annotation layer over one page, plus colleagues' shared layers. Saves
 * itself shortly after each change, and when the page is closed.
 */
export function AnnotationOverlay({
  pageRef,
  height,
  settings,
  showOthers,
  onActions,
}: {
  pageRef: PageRef;
  height: number;
  settings: DrawingSettings;
  showOthers: boolean;
  onActions: (actions: PageActions | null) => void;
}) {
  const { paperId, filePosition, page } = pageRef;
  const ref = useMemo(() => ({ paperId, filePosition, page }), [paperId, filePosition, page]);
  const layers = useQuery({
    queryKey: ["annotations", paperId, filePosition, page],
    queryFn: () => loadAnnotations(ref),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const [shared, setShared] = useState(false);
  const sharedRef = useRef(false);
  const loaded = useMemo(() => {
    if (!layers.data) return null;
    const mine = layers.data.find((l) => l.isMine);
    return { items: mine?.items ?? [], version: mine?.version ?? 0, shared: mine?.shared ?? false };
  }, [layers.data]);

  useEffect(() => {
    if (!loaded) return;
    sharedRef.current = loaded.shared;
    setShared(loaded.shared);
  }, [loaded]);

  const save = useCallback(
    (items: DrawItem[], version: number) => saveAnnotations(ref, items, sharedRef.current, version),
    [ref],
  );
  const drawing = useDrawingAutosave(loaded, save);
  const { history, undo, redo, clear, touch } = drawing;

  useEffect(() => {
    if (!history) {
      onActions(null);
      return;
    }
    onActions({
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      undo,
      redo,
      clear,
      shared,
      setShared: (value) => {
        sharedRef.current = value;
        setShared(value);
        touch();
      },
    });
  }, [history, shared, undo, redo, clear, touch, onActions]);

  useEffect(() => () => onActions(null), [onActions]);

  if (layers.isError) {
    return (
      <div className="drawing-status" role="alert">
        {annotationErrorMessage(layers.error)}{" "}
        <Button size="sm" variant="outline" onClick={() => void layers.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!history) return null;

  const others = showOthers
    ? (layers.data ?? []).filter((l) => !l.isMine).flatMap((l) => l.items)
    : [];

  return (
    <>
      <DrawingSurface
        height={height}
        items={history.present}
        others={others}
        tool={settings.tool}
        color={activeColor(settings)}
        size={settings.size}
        penOnly={settings.penOnly ? true : "auto"}
        onChange={drawing.draw}
        label={`Your annotations on page ${page}`}
      />
      <SaveStatusBadge
        status={drawing.status}
        describe={annotationErrorMessage}
        isConflict={isConflict}
        onRetry={drawing.retry}
        onReload={() => void layers.refetch()}
      />
    </>
  );
}
