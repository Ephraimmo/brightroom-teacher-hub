import { Button } from "@/components/ui/button";

import type { SaveStatus } from "./use-drawing-autosave";

/** "Saved", "Saving…", or what went wrong with a way to fix it. */
export function SaveStatusBadge({
  status,
  describe,
  isConflict,
  onRetry,
  onReload,
}: {
  status: SaveStatus;
  describe: (error: unknown) => string;
  /** Changed on another device: reload instead of retrying. */
  isConflict: (error: unknown) => boolean;
  onRetry: () => void;
  onReload: () => void;
}) {
  const failed = typeof status === "object" ? status.error : null;
  return (
    <div className="drawing-status" role="status">
      {status === "saved" ? "Saved" : null}
      {status === "saving" ? "Saving…" : null}
      {status === "unsaved" ? "Not saved yet" : null}
      {failed !== null ? (
        <>
          {describe(failed)}{" "}
          <Button size="sm" variant="outline" onClick={isConflict(failed) ? onReload : onRetry}>
            {isConflict(failed) ? "Reload" : "Try again"}
          </Button>
        </>
      ) : null}
    </div>
  );
}
