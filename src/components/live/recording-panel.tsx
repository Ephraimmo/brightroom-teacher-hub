import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  RECORDING_NOTICE,
  daysLeft,
  formatDuration,
  recordButton,
  recordingMessage,
} from "@/domain/recording";
import {
  getRecordingState,
  getRecordingUrl,
  listLessonRecordings,
  startRecording,
  stopRecording,
} from "@/lib/recording";

/**
 * Recording in the classroom (P6-13). Everyone sees the red banner for as long
 * as recording runs; the teacher gets the record button. Whether recording is
 * allowed at all is the school's choice (Settings).
 */
export function RecordingBanner({
  lessonId,
  host,
  lessonLive = true,
}: {
  lessonId: string;
  host: boolean;
  lessonLive?: boolean;
}) {
  const queryClient = useQueryClient();
  const key = ["recording-state", lessonId];
  const state = useQuery({
    queryKey: key,
    retry: false,
    refetchInterval: 5_000,
    queryFn: () => getRecordingState(lessonId),
  });
  const [problem, setProblem] = useState<string | null>(null);
  const toggle = useMutation({
    mutationFn: () => (state.data?.active ? stopRecording(lessonId) : startRecording(lessonId)),
    onSuccess: () => {
      setProblem(null);
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ["lesson-recordings", lessonId] });
    },
    onError: (e) => setProblem(recordingMessage(e)),
  });

  const data = state.data ?? null;
  if (!data || (!data.allowed && !host)) return null;
  const button = recordButton(data, lessonLive);

  return (
    <div className="recording-bar">
      {data.active ? (
        <p className="form-message form-message--error" role="status">
          <strong>Recording</strong>
          {data.since
            ? ` since ${new Date(data.since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
            : ""}
          . This lesson is being recorded.
        </p>
      ) : data.allowed ? (
        <p className="form-hint">{RECORDING_NOTICE}</p>
      ) : null}
      {host ? (
        <>
          <Button
            type="button"
            size="sm"
            variant={data.active ? "destructive" : "outline"}
            disabled={button.disabled || toggle.isPending}
            onClick={() => toggle.mutate()}
          >
            {button.label}
          </Button>
          {button.hint ? <span className="form-hint">{button.hint}</span> : null}
        </>
      ) : null}
      {problem ? (
        <p className="form-error" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** The recordings of one lesson, with a Watch button for each that's ready. */
export function RecordingsList({ lessonId }: { lessonId: string }) {
  const list = useQuery({
    queryKey: ["lesson-recordings", lessonId],
    retry: false,
    queryFn: () => listLessonRecordings(lessonId),
  });
  const [watching, setWatching] = useState<{ id: string; url: string | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: async (id: string) => ({ id, url: await getRecordingUrl(id) }),
    onSuccess: (r) => {
      setProblem(null);
      setWatching(r);
    },
    onError: (e) => setProblem(recordingMessage(e)),
  });

  const rows = list.data ?? [];
  if (list.isError || rows.length === 0) return null;

  return (
    <section className="recordings" aria-label="Recordings">
      <h3>Recordings</h3>
      <ul>
        {rows.map((r) => {
          const left = daysLeft(r.retentionUntil);
          return (
            <li key={r.id}>
              {new Date(r.startedAt).toLocaleString([], {
                dateStyle: "medium",
                timeStyle: "short",
              })}
              {" · "}
              {formatDuration(r.durationSeconds)}
              {left !== null ? ` · deleted in ${left} day${left === 1 ? "" : "s"}` : ""}{" "}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={open.isPending}
                onClick={() => open.mutate(r.id)}
              >
                Watch
              </Button>
            </li>
          );
        })}
      </ul>
      {watching?.url ? (
        <video src={watching.url} controls controlsList="nodownload" className="recording-player" />
      ) : watching ? (
        <p className="form-hint">Demo mode: there's no real video to play.</p>
      ) : null}
      {problem ? (
        <p className="form-error" role="alert">
          {problem}
        </p>
      ) : null}
    </section>
  );
}
