import { useCallback, useEffect, useRef, useState } from "react";

import { commit, redo, startHistory, undo, type DrawItem, type History } from "@/domain/drawing";

const SAVE_AFTER_MS = 1200;

export type SaveStatus = "saved" | "saving" | "unsaved" | { error: unknown };

/**
 * A drawing page that saves itself shortly after each change, and when it is
 * closed (P5-07, P5-08). Saves run one after another, each sending the
 * version the previous one returned.
 *
 * `save` must be stable for the life of the page (useCallback).
 */
export function useDrawingAutosave(
  loaded: { items: DrawItem[]; version: number } | null,
  save: (items: DrawItem[], version: number) => Promise<number>,
) {
  const [history, setHistory] = useState<History | null>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const version = useRef(0);
  const latest = useRef<DrawItem[]>([]);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!loaded) return;
    version.current = loaded.version;
    latest.current = loaded.items;
    dirty.current = false;
    setHistory(startHistory(loaded.items));
    setStatus("saved");
  }, [loaded]);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    queue.current = queue.current.then(async () => {
      if (!dirty.current) return;
      dirty.current = false;
      setStatus("saving");
      try {
        version.current = await save(latest.current, version.current);
        setStatus(dirty.current ? "unsaved" : "saved");
      } catch (error) {
        dirty.current = true;
        setStatus({ error });
      }
    });
  }, [save]);

  /** Save again soon (also used when only a setting changed, e.g. sharing). */
  const touch = useCallback(() => {
    dirty.current = true;
    setStatus("unsaved");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_AFTER_MS);
  }, [flush]);

  // Save anything left when leaving the page.
  useEffect(() => () => flush(), [flush]);

  const apply = useCallback(
    (change: (h: History) => History) => {
      setHistory((h) => {
        if (!h) return h;
        const next = change(h);
        if (next !== h) {
          latest.current = next.present;
          touch();
        }
        return next;
      });
    },
    [touch],
  );

  return {
    history,
    status,
    retry: flush,
    touch,
    draw: useCallback((items: DrawItem[]) => apply((h) => commit(h, items)), [apply]),
    undo: useCallback(() => apply(undo), [apply]),
    redo: useCallback(() => apply(redo), [apply]),
    clear: useCallback(() => apply((h) => (h.present.length ? commit(h, []) : h)), [apply]),
  };
}
