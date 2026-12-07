import { CheckCircle2, CloudDownload, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { ProgressTick } from "@/domain/offline";
import { keepOffline, OfflineError, tickProgress } from "@/lib/offline";
import { removeItem } from "@/lib/offline-store";
import type { MyResource } from "@/lib/resources";

/** "Keep offline" and "Mark done" for one learner resource (P10-07). */
export function OfflineControls({
  userId,
  resource,
  saved,
  progress,
  online,
  onChanged,
}: {
  userId: string;
  resource: MyResource;
  saved: boolean;
  progress: ProgressTick | undefined;
  online: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const done = progress?.status === "done";

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      onChanged();
    } catch (error) {
      setProblem(
        error instanceof OfflineError ? error.message : "That didn't work. Check your connection.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="offline-controls">
      {resource.file ? (
        saved ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void act(() => removeItem(userId, resource.id))}
          >
            <Trash2 aria-hidden="true" />
            Remove offline copy<span className="sr-only"> of {resource.title}</span>
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !online}
            title={online ? undefined : "Connect to the internet to save files"}
            onClick={() => void act(() => keepOffline(userId, resource))}
          >
            <CloudDownload aria-hidden="true" />
            {busy ? "Saving…" : "Keep offline"}
            <span className="sr-only"> {resource.title}</span>
          </Button>
        )
      ) : null}
      <Button
        size="sm"
        variant={done ? "secondary" : "ghost"}
        aria-pressed={done}
        disabled={busy || done}
        onClick={() => void act(() => tickProgress(userId, resource.id, "done"))}
      >
        <CheckCircle2 aria-hidden="true" />
        {done ? "Done" : "Mark as done"}
        <span className="sr-only"> {resource.title}</span>
      </Button>
      {problem ? (
        <span className="resource-meta" role="alert">
          {problem}
        </span>
      ) : null}
    </span>
  );
}
