import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  accessSummary,
  restoreOutcome,
  SOURCE_LABELS,
  suspensionError,
  type LearnerAccessView,
} from "@/domain/parent-suspension";
import { formatDate } from "@/domain/subscriptions";
import {
  getLearnerAccess,
  listSuspensionHistory,
  reactivateMyChild,
  suspendMyChild,
} from "@/lib/suspensions";

/** One child's learning access: pause it, restore it, and see what's holding it back (P9-07, P9-08). */
export function AccessPanel({ learnerId, childName }: { learnerId: string; childName: string }) {
  const queryClient = useQueryClient();
  const accessKey = ["learner-access", learnerId];
  const access = useQuery({
    queryKey: accessKey,
    retry: false,
    queryFn: () => getLearnerAccess(learnerId),
  });
  const history = useQuery({
    queryKey: ["suspension-history", learnerId],
    retry: false,
    queryFn: () => listSuspensionHistory(learnerId),
  });
  const [mode, setMode] = useState<"pause" | "restore" | null>(null);
  const [text, setText] = useState("");
  const [outcome, setOutcome] = useState<LearnerAccessView | null>(null);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: accessKey });
    void queryClient.invalidateQueries({ queryKey: ["suspension-history", learnerId] });
  };
  const pause = useMutation({
    mutationFn: () => suspendMyChild(learnerId, text),
    onSuccess: () => {
      setMode(null);
      setText("");
      setOutcome(null);
      refresh();
    },
  });
  const restore = useMutation({
    mutationFn: () => reactivateMyChild(learnerId, text),
    onSuccess: (result) => {
      setMode(null);
      setText("");
      setOutcome(result);
      refresh();
    },
  });

  if (access.isLoading) return <LoadingState label="Checking access…" rows={1} />;
  if (access.isError || !access.data) {
    return (
      <ErrorState
        title="Access didn't load"
        description={suspensionError(access.error)}
        onRetry={() => void access.refetch()}
      />
    );
  }
  const a = access.data;
  const summary = accessSummary(a);
  const parentPaused = a.suspendedBy.includes("guardian");
  const failure = pause.error ?? restore.error;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === "pause") pause.mutate();
    if (mode === "restore") restore.mutate();
  };

  return (
    <div className="access-panel" role="group" aria-label={`Learning access for ${childName}`}>
      <div className="sent-notice-meta">
        <StatusPill tone={summary.tone}>
          {a.scope === "full" ? "Access on" : "Access off"}
        </StatusPill>
        <span>{summary.text}</span>
      </div>
      {outcome ? (
        <p className="form-message form-message--success" role="status">
          {restoreOutcome(outcome)}
        </p>
      ) : null}
      {mode === null ? (
        <div className="timetable-slot-actions">
          {parentPaused ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setMode("restore")}>
              Restore {childName}'s access
            </Button>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => setMode("pause")}>
              Pause {childName}'s access
            </Button>
          )}
        </div>
      ) : (
        <form className="lesson-cancel-form" onSubmit={submit}>
          <label htmlFor={`access-text-${learnerId}`}>
            {mode === "pause"
              ? `Why are you pausing ${childName}'s access? Their records and work are kept.`
              : "A note for the record (optional)"}
          </label>
          <Input
            id={`access-text-${learnerId}`}
            value={text}
            maxLength={500}
            onChange={(e) => setText(e.target.value)}
          />
          {failure ? (
            <p className="form-error" role="alert">
              {suspensionError(failure)}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" disabled={pause.isPending || restore.isPending}>
              {mode === "pause" ? "Pause access" : "Restore access"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {(history.data ?? []).length > 0 ? (
        <ul className="calendar-list" aria-label={`Access changes for ${childName}`}>
          {history.data!.map((h) => (
            <li key={h.id}>
              <div>
                <strong>
                  Paused by {SOURCE_LABELS[h.source]}
                  {h.open ? " (still paused)" : ""}
                </strong>
                <small>
                  {formatDate(h.startsAt)}
                  {h.liftedAt ? ` to ${formatDate(h.liftedAt)}` : ""}
                  {h.reason ? ` · ${h.reason}` : ""}
                  {h.liftNote ? ` · ${h.liftNote}` : ""}
                </small>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
