import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  endLesson,
  getJoinStatus,
  getLessonRoomAccess,
  getRoster,
  joinLesson,
  leaveLesson,
  removeFromLesson,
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
  const room = useMutation({ mutationFn: () => getLessonRoomAccess(lesson.id) });
  const state = status.data ?? null;
  const inLesson = state?.status === "admitted";
  const failure = join.error ?? leave.error ?? room.error;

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
            <Button type="button" size="sm" disabled={room.isPending} onClick={() => room.mutate()}>
              Enter the room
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
      {room.data ? (
        <p className="form-message form-message--success" role="status">
          Your place in the room <strong>{room.data.room}</strong> is ready
          {room.data.simulated ? " (demo mode: nothing real was created)" : ""}. The live video
          screen arrives with the next task.
        </p>
      ) : null}
      {teacher && inLesson ? <WaitingRoom lesson={lesson} /> : null}
    </div>
  );
}

function WaitingRoom({ lesson }: { lesson: LiveLesson }) {
  const queryClient = useQueryClient();
  const key = ["roster", lesson.id];
  const roster = useQuery({
    queryKey: key,
    retry: false,
    refetchInterval: 4_000,
    queryFn: () => getRoster(lesson.id),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: key });
  const admit = useMutation({
    mutationFn: (userId: string | null) => admitToLesson(lesson.id, userId),
    onSuccess: refresh,
  });
  const end = useMutation({
    mutationFn: () => endLesson(lesson.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["live-lessons"] }),
  });
  const waiting = (roster.data ?? []).filter((p) => p.status === "waiting");
  const inside = (roster.data ?? []).filter((p) => p.status === "admitted");
  return (
    <div className="waiting-room" role="region" aria-label="Waiting room">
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
            lessonId={lesson.id}
            onChanged={refresh}
            onAdmit={() => admit.mutate(p.userId)}
          />
        ))}
      </ul>
      <strong>In the lesson ({inside.length})</strong>
      <ul className="calendar-list" aria-label="In the lesson">
        {inside.map((p) => (
          <RosterRow
            key={p.userId}
            entry={p}
            lessonId={lesson.id}
            onChanged={refresh}
            onAdmit={null}
          />
        ))}
      </ul>
      {admit.error || end.error ? (
        <p className="form-error" role="alert">
          {joinError(admit.error ?? end.error)}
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
  lessonId,
  onChanged,
  onAdmit,
}: {
  entry: RosterEntry;
  lessonId: string;
  onChanged: () => void;
  onAdmit: (() => void) | null;
}) {
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState("");
  const remove = useMutation({
    mutationFn: () => removeFromLesson(lessonId, p.userId, reason),
    onSuccess: () => {
      setRemoving(false);
      onChanged();
    },
  });
  return (
    <li>
      <div>
        <strong>{p.name}</strong>
        <small>{p.role === "host" ? "Teacher" : "Learner"}</small>
      </div>
      {p.late ? <StatusPill tone="warning">Late</StatusPill> : null}
      {p.role === "learner" && !removing ? (
        <div className="timetable-slot-actions">
          {onAdmit ? (
            <Button type="button" size="sm" onClick={onAdmit} aria-label={`Let ${p.name} in`}>
              Let in
            </Button>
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
            remove.mutate();
          }}
        >
          <label htmlFor={`remove-${p.userId}`}>Why? They can't rejoin this lesson.</label>
          <Input
            id={`remove-${p.userId}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {remove.error ? (
            <p className="form-error" role="alert">
              {joinError(remove.error)}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" disabled={remove.isPending}>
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
