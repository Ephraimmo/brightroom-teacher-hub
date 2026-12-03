import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { whenText } from "@/domain/assignments";
import { countdown } from "@/domain/exams";
import {
  closeAttemptByTeacher,
  EVENT_LABEL,
  extendAttempt,
  integrityError,
  monitorKey,
  sittingMonitor,
  type MonitorRow,
} from "@/lib/exam-integrity";

const timeOnly = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-ZA", { timeZone: "Africa/Johannesburg" });

/** Live supervision of a sitting (P8-09). Refreshes every 15 seconds. */
export function ExamMonitor({ sittingId }: { sittingId: string }) {
  const monitor = useQuery({
    queryKey: monitorKey(sittingId),
    queryFn: async () => ({ data: await sittingMonitor(sittingId), readAt: Date.now() }),
    refetchInterval: 15_000,
    retry: false,
  });
  const [open, setOpen] = useState<string | null>(null);
  if (monitor.isLoading) return <LoadingState label="Loading the room…" rows={2} />;
  if (monitor.isError || !monitor.data) {
    return (
      <ErrorState
        title="Supervision didn't load"
        description={integrityError(monitor.error)}
        onRetry={() => void monitor.refetch()}
      />
    );
  }
  const { data, readAt } = monitor.data;
  const skew = Date.parse(data.serverNow) - readAt;
  const writing = data.learners.filter((l) => l.startedAt && !l.submittedAt).length;
  const done = data.learners.filter((l) => l.submittedAt).length;
  return (
    <div className="exam-monitor">
      <p className="people-note">
        {writing} writing · {done} handed in · {data.learners.length - writing - done} not started.
        This is a record of what the test page saw, shared with learners before they start. It can't
        prove or prevent cheating: use it to ask, not to decide.
      </p>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Learner</th>
              <th scope="col">State</th>
              <th scope="col">Answered</th>
              <th scope="col">Last save</th>
              <th scope="col">Left page</th>
              <th scope="col">Offline</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {data.learners.map((l) => (
              <MonitorLine
                key={l.learnerId}
                row={l}
                sittingId={sittingId}
                questionCount={data.questionCount}
                skew={skew}
                open={open === l.learnerId}
                onToggle={() => setOpen(open === l.learnerId ? null : l.learnerId)}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MonitorLine({
  row: l,
  sittingId,
  questionCount,
  skew,
  open,
  onToggle,
}: {
  row: MonitorRow;
  sittingId: string;
  questionCount: number;
  skew: number;
  open: boolean;
  onToggle: () => void;
}) {
  const queryClient = useQueryClient();
  const [minutes, setMinutes] = useState("10");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: monitorKey(sittingId) });
  const extend = useMutation({
    mutationFn: () => extendAttempt(l.attemptId!, Number(minutes), reason),
    onSuccess: async (deadline) => {
      setMessage(`New end: ${timeOnly(deadline)}.`);
      setReason("");
      await refresh();
    },
    onError: (e) => setMessage(integrityError(e)),
  });
  const close = useMutation({
    mutationFn: () => closeAttemptByTeacher(l.attemptId!, reason),
    onSuccess: async () => {
      setMessage("Handed in for the learner. Saved answers are kept and marked.");
      setReason("");
      await refresh();
    },
    onError: (e) => setMessage(integrityError(e)),
  });
  const left = l.deadlineAt ? Math.max(0, Date.parse(l.deadlineAt) - (Date.now() + skew)) : 0;
  const writing = Boolean(l.startedAt && !l.submittedAt);
  return (
    <>
      <tr>
        <th scope="row">{l.name}</th>
        <td>
          {l.submittedAt ? (
            <span>Handed in {timeOnly(l.submittedAt)}</span>
          ) : writing ? (
            <StatusPill tone="info">Writing · {countdown(left)} left</StatusPill>
          ) : (
            <StatusPill tone="neutral">Not started</StatusPill>
          )}
        </td>
        <td>{l.attemptId ? `${l.answered} / ${questionCount}` : "–"}</td>
        <td>{l.lastSavedAt ? timeOnly(l.lastSavedAt) : "–"}</td>
        <td>{l.leftPage > 0 ? <StatusPill tone="warning">{l.leftPage}</StatusPill> : "0"}</td>
        <td>{l.offline}</td>
        <td>
          {l.attemptId ? (
            <Button size="sm" variant="outline" aria-expanded={open} onClick={onToggle}>
              {open ? "Hide" : writing ? "Log & actions" : "Log"}
            </Button>
          ) : null}
        </td>
      </tr>
      {open ? (
        <tr className="exam-monitor-detail">
          <td colSpan={7}>
            <ol className="exam-monitor-log" aria-label={`Event log for ${l.name}`}>
              {l.events.map((e, i) => (
                <li key={i}>
                  <span className="exam-monitor-time">{timeOnly(e.at)}</span> {EVENT_LABEL[e.kind]}
                  {e.detail && typeof e.detail["minutes"] === "number"
                    ? ` (+${e.detail["minutes"]} min)`
                    : ""}
                  {e.detail && typeof e.detail["reason"] === "string"
                    ? `: ${e.detail["reason"]}`
                    : ""}
                  {e.clientAt && Math.abs(Date.parse(e.clientAt) - Date.parse(e.at)) > 120_000 ? (
                    <span className="people-note"> (device time {whenText(e.clientAt)})</span>
                  ) : null}
                </li>
              ))}
            </ol>
            {writing ? (
              <div className="exam-mark-inputs">
                <label>
                  Extra minutes
                  <Input
                    inputMode="numeric"
                    value={minutes}
                    onChange={(e) => setMinutes(e.currentTarget.value)}
                  />
                </label>
                <label>
                  Reason (recorded)
                  <Input
                    value={reason}
                    maxLength={200}
                    onChange={(e) => setReason(e.currentTarget.value)}
                  />
                </label>
                <Button
                  size="sm"
                  disabled={extend.isPending || !/^\d+$/.test(minutes)}
                  onClick={() => extend.mutate()}
                >
                  Give extra time
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={close.isPending}
                  onClick={() => close.mutate()}
                >
                  Hand in for learner
                </Button>
              </div>
            ) : null}
            {message ? (
              <p className="people-note" role="status">
                {message}
              </p>
            ) : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}
