import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { SchoolShell } from "@/components/school/school-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { messagingError } from "@/domain/messaging";
import { formatWhen } from "@/domain/notifications";
import {
  listMessageReports,
  listMessages,
  resolveMessageReport,
  type MessageReport,
} from "@/lib/messaging";

/** School admin → Safeguarding: reported messages, with conversation review and removal (P7-05). */
export function SafeguardingPage() {
  return (
    <SchoolShell
      title="Safeguarding"
      description="Messages that parents, teachers or learners reported. Reading a conversation is recorded in the audit log."
    >
      {(school) => <Reports institutionId={school.institutionId} />}
    </SchoolShell>
  );
}

function Reports({ institutionId }: { institutionId: string }) {
  const key = ["message-reports", institutionId];
  const reports = useQuery({
    queryKey: key,
    retry: false,
    queryFn: () => listMessageReports(institutionId),
  });
  if (reports.isLoading) return <LoadingState label="Loading reports…" rows={3} />;
  if (reports.isError || !reports.data) {
    return (
      <ErrorState
        title="Reports didn't load"
        description={messagingError(reports.error)}
        onRetry={() => void reports.refetch()}
      />
    );
  }
  if (reports.data.length === 0) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="No reported messages"
        description="When someone reports a message it appears here for review."
      />
    );
  }
  return (
    <ul className="report-list" aria-label="Reported messages">
      {reports.data.map((r) => (
        <Report key={r.id} report={r} queryKey={key} />
      ))}
    </ul>
  );
}

function Report({ report: r, queryKey }: { report: MessageReport; queryKey: string[] }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const [showThread, setShowThread] = useState(false);
  const thread = useQuery({
    queryKey: ["report-thread", r.conversationId],
    enabled: showThread,
    retry: false,
    queryFn: () => listMessages(r.conversationId),
  });
  const resolve = useMutation({
    mutationFn: (action: "dismiss" | "remove") => resolveMessageReport(r.id, action, note),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const tone = r.status === "open" ? "warning" : r.status === "removed" ? "danger" : "neutral";
  return (
    <li className="workspace-panel report-card">
      <div className="sent-notice-head">
        <strong>
          {r.teacherName} and {r.otherName} about {r.learnerName}
        </strong>
        <StatusPill tone={tone}>
          {r.status === "open" ? "Needs review" : r.status === "removed" ? "Removed" : "Dismissed"}
        </StatusPill>
      </div>
      <p>
        <strong>{r.senderName}:</strong> {r.messageHidden ? "(removed) " : ""}
        {r.messageBody}
      </p>
      <small>
        Reported by {r.reportedByName} {formatWhen(r.createdAt)}: {r.reason}
      </small>
      {r.note ? <small>Decision: {r.note}</small> : null}
      <div className="timetable-slot-actions">
        <Button type="button" size="sm" variant="outline" onClick={() => setShowThread((v) => !v)}>
          {showThread ? "Hide conversation" : "Read the conversation"}
        </Button>
      </div>
      {showThread ? (
        thread.isLoading ? (
          <LoadingState label="Loading the conversation…" rows={2} />
        ) : (
          <ul className="thread-messages" aria-label="Conversation">
            {(thread.data ?? []).map((m) => (
              <li key={m.id} className={`bubble${m.hidden ? " is-hidden" : ""}`}>
                <small>
                  {m.senderName} · {formatWhen(m.createdAt)}
                </small>
                <p>{m.body}</p>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {r.status === "open" ? (
        <div className="lesson-cancel-form">
          <label htmlFor={`note-${r.id}`}>Your decision (required)</label>
          <Input id={`note-${r.id}`} value={note} onChange={(e) => setNote(e.target.value)} />
          {resolve.error ? (
            <p className="form-error" role="alert">
              {messagingError(resolve.error)}
            </p>
          ) : null}
          <div>
            <Button
              type="button"
              size="sm"
              disabled={resolve.isPending}
              onClick={() => resolve.mutate("remove")}
            >
              Remove the message
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={resolve.isPending}
              onClick={() => resolve.mutate("dismiss")}
            >
              Dismiss the report
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
