import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addDays,
  DEFAULT_TIMEZONE,
  EVENT_KINDS,
  formatClock,
  formatDay,
  timetableError,
  todayIn,
  viewerInOtherZone,
  weekStart,
} from "@/domain/timetable";
import {
  cancelLesson,
  listMyCalendarEvents,
  restoreLesson,
  type CalendarEvent,
  type Lesson,
} from "@/lib/timetable";
import { useMyLessons } from "@/hooks/use-timetable";

/**
 * A week of the signed-in person's lessons and school events, Monday first.
 * Teachers can cancel (and restore) their own lessons on a date.
 */
export function WeekView({ audience }: { audience: "teacher" | "learner" | "parent" }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const today = todayIn(DEFAULT_TIMEZONE);
  const [monday, setMonday] = useState(() => weekStart(today));
  const sunday = addDays(monday, 6);
  const lessons = useMyLessons(monday, sunday);
  const events = useQuery({
    queryKey: ["my-calendar", user?.id ?? "signed-out", monday],
    enabled: Boolean(user),
    retry: false,
    queryFn: () => listMyCalendarEvents(monday, sunday),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["my-lessons"] });

  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const all = lessons.data ?? [];
  const weekend = days.slice(5).some((d) => all.some((l) => l.date === d));
  const shown = weekend ? days : days.slice(0, 5);
  const timezone = all[0]?.timezone ?? DEFAULT_TIMEZONE;

  return (
    <section className="workspace-panel timetable-week" aria-label="Week">
      <div className="timetable-toolbar">
        <div className="timetable-nav">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Previous week"
            onClick={() => setMonday(addDays(monday, -7))}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <strong aria-live="polite">Week of {formatDay(monday)}</strong>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Next week"
            onClick={() => setMonday(addDays(monday, 7))}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        {monday !== weekStart(today) ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setMonday(weekStart(today))}
          >
            This week
          </Button>
        ) : null}
      </div>
      {viewerInOtherZone(timezone) ? (
        <p className="form-hint">Times are shown in the school's time ({timezone}).</p>
      ) : null}

      {lessons.isLoading ? (
        <LoadingState label="Loading the timetable…" rows={4} />
      ) : lessons.isError ? (
        <ErrorState
          title="The timetable didn't load"
          description={timetableError(lessons.error).message}
          onRetry={() => void lessons.refetch()}
        />
      ) : (
        <>
          <EventStrip events={events.data ?? []} />
          {all.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No lessons this week"
              description={
                audience === "teacher"
                  ? "Lessons appear once your school adds them to the timetable. School holidays and days outside the terms have no lessons."
                  : "Lessons appear once the school adds them to the timetable. School holidays and days outside the terms have no lessons."
              }
            />
          ) : (
            <ol className="timetable-days">
              {shown.map((d) => {
                const dayLessons = all.filter((l) => l.date === d);
                return (
                  <li key={d} className={d === today ? "is-today" : undefined}>
                    <h3>
                      {formatDay(d)}
                      {d === today ? <span className="sr-only"> (today)</span> : null}
                    </h3>
                    {dayLessons.length === 0 ? (
                      <p className="timetable-none">No lessons</p>
                    ) : (
                      <ul aria-label={`Lessons on ${formatDay(d)}`}>
                        {dayLessons.map((l) => (
                          <LessonCard
                            key={`${l.slotId}-${l.learnerId ?? ""}`}
                            lesson={l}
                            audience={audience}
                            onChanged={refresh}
                          />
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </section>
  );
}

function EventStrip({ events }: { events: CalendarEvent[] }) {
  if (events.length === 0) return null;
  const label = (k: string) => EVENT_KINDS.find((x) => x.code === k)?.label ?? k;
  return (
    <ul className="timetable-events" aria-label="School calendar this week">
      {events.map((e) => (
        <li key={e.id}>
          <StatusPill tone={e.kind === "holiday" ? "warning" : "info"}>{label(e.kind)}</StatusPill>
          <strong>{e.title}</strong>
          <span>
            {e.startsOn === e.endsOn
              ? formatDay(e.startsOn)
              : `${formatDay(e.startsOn)} to ${formatDay(e.endsOn)}`}
            {e.cancelsLessons ? " · no lessons" : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function LessonCard({
  lesson: l,
  audience,
  onChanged,
}: {
  lesson: Lesson;
  audience: "teacher" | "learner" | "parent";
  onChanged: () => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () => cancelLesson(l.slotId, l.date, reason),
    onSuccess: () => {
      setCancelling(false);
      setReason("");
      onChanged();
    },
  });
  const restore = useMutation({
    mutationFn: () => restoreLesson(l.slotId, l.date),
    onSuccess: onChanged,
  });
  const error = cancel.error ?? restore.error;
  const time = `${formatClock(l.startsAt, l.timezone)}–${formatClock(l.endsAt, l.timezone)}`;
  const name = `${l.subjectName} ${l.className}`;
  const canChange = audience === "teacher" && l.relation === "teaching";

  const submit = (e: FormEvent) => {
    e.preventDefault();
    cancel.mutate();
  };

  return (
    <li
      className={`lesson-card${l.cancelled ? " is-cancelled" : ""}`}
      aria-label={`${time} ${name}`}
    >
      <span className="lesson-time">{time}</span>
      <div className="lesson-body">
        <strong>{l.subjectName}</strong>
        <small>
          {[
            l.className,
            l.room ? `Room ${l.room}` : null,
            audience !== "teacher" ? l.teacherName : null,
            l.learnerName,
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
        {l.cancelled ? (
          <p className="lesson-cancelled">
            <StatusPill tone="danger">Cancelled</StatusPill> {l.cancelReason}
          </p>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {timetableError(error).message}
          </p>
        ) : null}
        {canChange && cancelling ? (
          <form className="lesson-cancel-form" onSubmit={submit}>
            <label htmlFor={`reason-${l.slotId}-${l.date}`}>Why is it cancelled?</label>
            <Input
              id={`reason-${l.slotId}-${l.date}`}
              value={reason}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
            />
            <div>
              <Button type="submit" size="sm" disabled={cancel.isPending}>
                Cancel this lesson
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setCancelling(false)}>
                Keep it
              </Button>
            </div>
          </form>
        ) : null}
      </div>
      {canChange && !cancelling ? (
        l.cancelled ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={restore.isPending}
            onClick={() => restore.mutate()}
            aria-label={`Restore ${name} on ${formatDay(l.date)}`}
          >
            Restore
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setCancelling(true)}
            aria-label={`Cancel ${name} on ${formatDay(l.date)}`}
          >
            Cancel…
          </Button>
        )
      ) : null}
    </li>
  );
}
