import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  joinError,
  joinHeadline,
  joinWindow,
  minutesUntilOpen,
  type RosterEntry,
} from "@/domain/join-lesson";
import {
  admitToLesson,
  declineHand,
  endLesson,
  getJoinStatus,
  getRoster,
  joinLesson,
  leaveLesson,
  moderateParticipant,
  type ModerationAction,
} from "@/lib/join-lesson";
import type { LiveLesson } from "@/lib/live-lessons";

/** A clock that ticks every 30 seconds, so the window opens and closes without a reload. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * Join controls for one live lesson (P6-03): teachers open the room and run the
 * waiting room; learners ask to join and wait to be let in. Parents only watch.
 */
export function JoinPanel({
  lesson,
  audience,
}: {
  lesson: LiveLesson;
  audience: "teacher" | "learner" | "parent";
}) {
  const now = useNow();
  if (audience === "parent" || lesson.relation === "child") return null;
  const win = joinWindow(lesson, now);
  if (win === "closed" || win === "cancelled") return null;
  if (win === "early") {
    return <p className="form-hint">Joining opens in {minutesUntilOpen(lesson, now)} minutes.</p>;
  }
  return <OpenLesson lesson={lesson} teacher={audience === "teacher"} />;
}

function OpenLesson({ lesson, teacher }: { lesson: LiveLesson; teacher: boolean }) {
  const queryClient = useQueryClient();
  const key = ["join-status", lesson.id];
  const status = useQuery({
    queryKey: key,
    retry: false,
    refetchInterval: (q) => (q.state.data?.status === "waiting" ? 4_000 : false),
    queryFn: () => getJoinStatus(lesson.id),
  });
  const join = useMutation({
    mutationFn: () => joinLesson(lesson.id),
    onSuccess: (state) => queryClient.setQueryData(key, state),
  });
  const leave = useMutation({
    mutationFn: () => leaveLesson(lesson.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const state = status.data ?? null;
  const inLesson = state?.status === "admitted";
  const failure = join.error ?? leave.error;

  return (
    <div className="join-panel" role="group" aria-label={`Join ${lesson.title}`}>
      {state && state.status !== "left" ? <p role="status">{joinHeadline(state)}</p> : null}
      {state?.status === "left" ? <p className="form-hint">{joinHeadline(state)}</p> : null}
      <div className="timetable-slot-actions">
        {!state || state.status === "left" ? (
          <Button type="button" size="sm" disabled={join.isPending} onClick={() => join.mutate()}>
            {teacher ? "Open the classroom" : "Join lesson"}
          </Button>
        ) : null}
        {inLesson ? (
          <>
            <Button size="sm" asChild>
              {teacher ? (
                <Link to="/teach/classroom/$lessonId" params={{ lessonId: lesson.id }}>
                  Enter the room
                </Link>
              ) : (
                <Link to="/learn/classroom/$lessonId" params={{ lessonId: lesson.id }}>
                  Enter the room
                </Link>
              )}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={leave.isPending}
              onClick={() => leave.mutate()}
            >
              Leave
            </Button>
          </>
        ) : null}
        {state?.status === "waiting" ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={leave.isPending}
            onClick={() => leave.mutate()}
          >
            Leave the waiting room
          </Button>
        ) : null}
      </div>
      {failure ? (
        <p className="form-error" role="alert">
          {joinError(failure)}
        </p>
      ) : null}
      {teacher && inLesson ? <WaitingRoom lessonId={lesson.id} /> : null}
    </div>
  );
}

/** Who is waiting and who is in, with the teacher's controls (P6-03 admit and remove, P6-06 speaking and muting). */
export function WaitingRoom({
  lessonId,
  refreshKey = 0,
  onChanged,
}: {
  lessonId: string;
  /** Changes whenever someone in the room says hands or people changed. */
  refreshKey?: number;
  /** Called after the teacher changes something, so the room can tell everyone. */
  onChanged?: () => void;
}) {
  const queryClient = useQueryClient();
  const key = ["roster", lessonId, refreshKey];
  const roster = useQuery({
    queryKey: key,
    retry: false,
    refetchInterval: 4_000,
    queryFn: () => getRoster(lessonId),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["roster", lessonId] });
    onChanged?.();
  };
  const admit = useMutation({
    mutationFn: (userId: string | null) => admitToLesson(lessonId, userId),
    onSuccess: refresh,
  });
  const moderate = useMutation({
    mutationFn: (v: { userId: string | null; action: ModerationAction; reason?: string }) =>
      moderateParticipant(lessonId, v.userId, v.action, v.reason ?? ""),
    onSuccess: refresh,
  });
  const decline = useMutation({
    mutationFn: (userId: string) => declineHand(lessonId, userId),
    onSuccess: refresh,
  });
  const end = useMutation({
    mutationFn: () => endLesson(lessonId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["live-lessons"] }),
  });
  const waiting = (roster.data ?? []).filter((p) => p.status === "waiting");
  const inside = (roster.data ?? []).filter((p) => p.status === "admitted");
  const failure = admit.error ?? moderate.error ?? decline.error ?? end.error;
  return (
    <div className="waiting-room" role="region" aria-label="Waiting room and people">
      <div className="sent-notice-head">
        <strong>Waiting room ({waiting.length})</strong>
        {waiting.length > 1 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={admit.isPending}
            onClick={() => admit.mutate(null)}
          >
            Let everyone in
          </Button>
        ) : null}
      </div>
      {waiting.length === 0 ? <p className="form-hint">Nobody is waiting.</p> : null}
      <ul className="calendar-list" aria-label="Waiting">
        {waiting.map((p) => (
          <RosterRow
            key={p.userId}
            entry={p}
            onAdmit={() => admit.mutate(p.userId)}
            onDecline={null}
            onModerate={(action, reason) =>
              moderate.mutate({ userId: p.userId, action, ...(reason ? { reason } : {}) })
            }
            busy={moderate.isPending}
          />
        ))}
      </ul>
      <div className="sent-notice-head">
        <strong>In the lesson ({inside.length})</strong>
        {inside.filter((p) => p.role === "learner").length > 1 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={moderate.isPending}
            onClick={() => moderate.mutate({ userId: null, action: "mute_all" })}
          >
            Mute all learners
          </Button>
        ) : null}
      </div>
      <ul className="calendar-list" aria-label="In the lesson">
        {inside.map((p) => (
          <RosterRow
            key={p.userId}
            entry={p}
            onAdmit={null}
            onDecline={() => decline.mutate(p.userId)}
            onModerate={(action, reason) =>
              moderate.mutate({ userId: p.userId, action, ...(reason ? { reason } : {}) })
            }
            busy={moderate.isPending}
          />
        ))}
      </ul>
      {failure ? (
        <p className="form-error" role="alert">
          {joinError(failure)}
        </p>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={end.isPending}
        onClick={() => end.mutate()}
      >
        End the lesson for everyone
      </Button>
    </div>
  );
}

function RosterRow({
  entry: p,
  onAdmit,
  onModerate,
  onDecline,
  busy,
}: {
  entry: RosterEntry;
  onAdmit: (() => void) | null;
  /** Take a raised hand down without letting them speak. */
  onDecline: (() => void) | null;
  onModerate: (action: ModerationAction, reason?: string) => void;
  busy: boolean;
}) {
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState("");
  const learner = p.role === "learner";
  return (
    <li>
      <div>
        <strong>{p.name}</strong>
        <small>
          {p.role === "host" ? "Teacher" : "Learner"}
          {learner && p.status === "admitted" ? (p.canSpeak ? " · may speak" : " · listening") : ""}
          {p.muted ? " · muted" : ""}
        </small>
      </div>
      {p.late ? <StatusPill tone="warning">Late</StatusPill> : null}
      {p.handRaisedAt ? (
        <StatusPill tone="info">Hand up, no. {p.queuePosition ?? "?"}</StatusPill>
      ) : null}
      {learner && !removing ? (
        <div className="timetable-slot-actions">
          {onAdmit ? (
            <Button type="button" size="sm" onClick={onAdmit} aria-label={`Let ${p.name} in`}>
              Let in
            </Button>
          ) : null}
          {p.status === "admitted" ? (
            <>
              {p.handRaisedAt && onDecline ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={onDecline}
                  aria-label={`Decline ${p.name}'s raised hand`}
                >
                  Decline
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onModerate(p.canSpeak ? "revoke_speaking" : "allow_speaking")}
                aria-label={`${p.canSpeak ? "Stop" : "Allow"} ${p.name} speaking`}
              >
                {p.canSpeak ? "Stop speaking" : "Allow to speak"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => onModerate("mute")}
                aria-label={`Mute ${p.name}`}
              >
                Mute
              </Button>
            </>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setRemoving(true)}
            aria-label={`Remove ${p.name}`}
          >
            Remove
          </Button>
        </div>
      ) : null}
      {removing ? (
        <form
          className="lesson-cancel-form"
          onSubmit={(e) => {
            e.preventDefault();
            onModerate("remove", reason);
            setRemoving(false);
            setReason("");
          }}
        >
          <label htmlFor={`remove-${p.userId}`}>Why? They can't rejoin this lesson.</label>
          <Input
            id={`remove-${p.userId}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div>
            <Button type="submit" size="sm" disabled={busy}>
              Remove from the lesson
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setRemoving(false)}>
              Keep
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
