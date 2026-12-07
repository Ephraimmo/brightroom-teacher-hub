import { useQuery } from "@tanstack/react-query";
import { CloudOff, FileText, Trash2 } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { useAuth } from "@/components/auth/auth-provider";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { Button } from "@/components/ui/button";
import { auditWhen } from "@/domain/audit";
import { fileTypeLabel, formatBytes } from "@/domain/files";
import { OFFLINE_LIMIT_BYTES, OFFLINE_MAX_AGE_DAYS } from "@/domain/offline";
import { useOnline } from "@/hooks/use-online";
import { recheckSaved, syncProgress } from "@/lib/offline";
import { getFile, listOutbox, listSaved, removeItem } from "@/lib/offline-store";

/**
 * My learning → Offline (P10-07): files kept on this device. Works without a
 * connection once the app has been opened here before.
 */
export function OfflineLibraryPage() {
  const { user } = useAuth();
  const online = useOnline();
  const userId = user?.id ?? "";
  const [message, setMessage] = useState<string | null>(null);

  const saved = useQuery({
    queryKey: ["offline-saved", userId, online],
    enabled: Boolean(userId),
    queryFn: async () => {
      // Offline, only the 30-day rule can be applied; online re-checks happen on Resources.
      if (!online) await recheckSaved(userId, null);
      else await syncProgress(userId).catch(() => 0);
      return { items: await listSaved(userId), queued: (await listOutbox(userId)).length };
    },
    retry: false,
  });

  async function openItem(resourceId: string, name: string) {
    setMessage(null);
    const blob = await getFile(userId, resourceId).catch(() => null);
    if (!blob) {
      setMessage("That file is no longer on this device.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const tab = window.open(url, "_blank", "noopener");
    if (!tab) {
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  const items = saved.data?.items ?? [];
  const used = items.reduce((sum, i) => sum + i.size, 0);

  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="Offline"
      description={`Files you kept on this device. They open without internet. Access is checked again whenever you're online, and copies are removed after ${OFFLINE_MAX_AGE_DAYS} days without a check.`}
    >
      <p className="people-note" role="status">
        {online ? "You're online." : "You're offline. Your saved files still open."}
        {saved.data?.queued
          ? ` ${saved.data.queued} progress ${saved.data.queued === 1 ? "tick is" : "ticks are"} waiting to be sent.`
          : ""}
      </p>
      {message ? (
        <p className="form-message" role="alert">
          {message}
        </p>
      ) : null}
      <section className="workspace-panel" aria-labelledby="offline-heading">
        <SectionHeader
          eyebrow="THIS DEVICE"
          title={<span id="offline-heading">Saved files</span>}
          action={
            <span className="resource-meta">
              {formatBytes(used)} of {formatBytes(OFFLINE_LIMIT_BYTES)}
            </span>
          }
        />
        {saved.isLoading ? (
          <LoadingState label="Loading saved files…" rows={2} />
        ) : saved.isError ? (
          <ErrorState
            title="Saved files couldn't be read"
            description="This browser may not allow offline storage (for example, in private browsing)."
            onRetry={() => void saved.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={CloudOff}
            title="Nothing saved on this device"
            description="On Resources, choose Keep offline on a file to read it without internet."
          />
        ) : (
          <ul className="resource-items" aria-label="Saved files">
            {items.map((item) => (
              <li key={item.resourceId} className="resource-item" aria-label={item.title}>
                <div className="resource-item-main">
                  <strong>{item.title}</strong>
                  <span className="resource-meta">
                    {item.subjectName} · {fileTypeLabel(item.fileType)}, {formatBytes(item.size)} ·
                    saved {auditWhen(item.savedAt)}
                  </span>
                </div>
                <div className="resource-item-side">
                  <Button size="sm" onClick={() => void openItem(item.resourceId, item.fileName)}>
                    <FileText aria-hidden="true" />
                    Open <span className="sr-only">{item.title}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void removeItem(userId, item.resourceId).then(() => saved.refetch())
                    }
                  >
                    <Trash2 aria-hidden="true" />
                    Remove <span className="sr-only">{item.title}</span>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </AppShell>
  );
}
