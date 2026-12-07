import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Library } from "lucide-react";
import { useEffect, useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { useAuth } from "@/components/auth/auth-provider";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { auditWhen } from "@/domain/audit";
import {
  kindLabel,
  resourceContext,
  resourceProblem,
  RESOURCE_FIELD_MESSAGES,
} from "@/domain/resources";
import { listMyResources, type MyResource } from "@/lib/resources";

import { useOnline } from "@/hooks/use-online";
import { loadProgress, recheckSaved, syncProgress } from "@/lib/offline";
import { listSaved } from "@/lib/offline-store";

import { FileButton } from "./file-button";
import { OfflineControls } from "./offline-controls";
import { NotesButton } from "./notes-button";

/**
 * My learning → Resources (P5-01): material teachers shared with learners,
 * for the learner's own grade and subjects only (my_resources).
 */
export function MyResourcesPage() {
  const { user } = useAuth();
  const online = useOnline();
  const userId = user?.id ?? "";
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const resources = useQuery({
    queryKey: ["my-resources", user?.id ?? "signed-out", query],
    enabled: Boolean(user),
    queryFn: () => listMyResources(query),
    retry: false,
  });

  // P10-07: what's on this device, and progress (with ticks still waiting to be sent).
  const offline = useQuery({
    queryKey: ["offline-state", userId],
    enabled: Boolean(userId),
    queryFn: async () => ({
      saved: new Set((await listSaved(userId).catch(() => [])).map((i) => i.resourceId)),
      progress: await loadProgress(userId).catch(() => new Map()),
    }),
    retry: false,
  });
  const refetchOffline = offline.refetch;
  // The full list (no search) is the learner's current access: drop saved copies they lost.
  useEffect(() => {
    if (!userId || !online || query || !resources.data) return;
    // A browser without offline storage (private browsing) has nothing to recheck.
    void recheckSaved(userId, resources.data)
      .catch(() => 0)
      .then(() => syncProgress(userId).catch(() => 0))
      .then(() => refetchOffline());
  }, [userId, online, query, resources.data, refetchOffline]);

  const bySubject = new Map<string, MyResource[]>();
  for (const r of resources.data ?? []) {
    bySubject.set(r.subjectName, [...(bySubject.get(r.subjectName) ?? []), r]);
  }

  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="Resources"
      description="Notes, worksheets and past papers your teachers have shared for your subjects."
    >
      <form
        className="workspace-panel resource-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(search);
        }}
      >
        <FormField id="my-resource-search" label="Search">
          <Input
            type="search"
            value={search}
            placeholder="Title, description or topic"
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </FormField>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {resources.isLoading ? (
        <LoadingState label="Loading your resources…" rows={3} />
      ) : resources.isError ? (
        <ErrorState
          title="Your resources didn't load"
          description={(() => {
            const p = resourceProblem(resources.error);
            return "message" in p ? p.message : RESOURCE_FIELD_MESSAGES[p.field];
          })()}
          onRetry={() => void resources.refetch()}
        />
      ) : bySubject.size === 0 ? (
        <EmptyState
          icon={Library}
          title={query ? "Nothing matches your search" : "No resources yet"}
          description={
            query
              ? "Try another word."
              : "When your teachers share material for your subjects, it appears here."
          }
        />
      ) : (
        [...bySubject.entries()].map(([subject, items]) => (
          <section key={subject} className="workspace-panel dashboard-panel" aria-label={subject}>
            <SectionHeader eyebrow="SUBJECT" title={subject} />
            <ul className="resource-items" aria-label={`${subject} resources`}>
              {items.map((r) => (
                <li key={r.id} className="resource-item" aria-label={r.title}>
                  <div className="resource-item-main">
                    <strong>{r.title}</strong>
                    <span className="resource-meta">
                      {resourceContext([kindLabel(r.kind), r.topic, `From ${r.ownerName}`])}
                    </span>
                    {r.description ? <span className="resource-desc">{r.description}</span> : null}
                    <span className="resource-meta">Updated {auditWhen(r.updatedAt)}</span>
                  </div>
                  <div className="resource-item-side">
                    {r.hasNotes ? <NotesButton resourceId={r.id} title={r.title} /> : null}
                    {userId ? (
                      <OfflineControls
                        userId={userId}
                        resource={r}
                        saved={offline.data?.saved.has(r.id) ?? false}
                        progress={offline.data?.progress.get(r.id)}
                        online={online}
                        onChanged={() => void refetchOffline()}
                      />
                    ) : null}
                    {r.file ? <FileButton file={r.file} title={r.title} /> : null}
                    {r.linkUrl ? (
                      <a
                        className="dashboard-link"
                        href={r.linkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open <ExternalLink aria-hidden="true" className="inline-icon" />
                      </a>
                    ) : r.file || r.hasNotes ? null : (
                      <span className="resource-meta">Ask your teacher for a copy</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </AppShell>
  );
}
