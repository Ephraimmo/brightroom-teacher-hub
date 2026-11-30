import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Users } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { SchoolShell } from "@/components/school/school-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DEFAULT_TIMEZONE,
  EMPTY_EVENT,
  EMPTY_SLOT,
  EVENT_KINDS,
  formatDay,
  timetableError,
  todayIn,
  validateEvent,
  validateSlot,
  WEEKDAYS,
  type EventErrors,
  type EventForm,
  type EventKind,
  type SlotErrors,
  type SlotForm,
} from "@/domain/timetable";
import { listClasses, type SchoolClass } from "@/lib/classes";
import { getAcademicPeriods } from "@/lib/school-settings";
import { classTeaching } from "@/lib/teaching";
import {
  deleteCalendarEvent,
  endTimetableSlot,
  listSchoolCalendar,
  listSchoolTimetable,
  saveCalendarEvent,
  saveTimetableSlot,
  type TimetableSlot,
} from "@/lib/timetable";

/** School admin → Timetable: each class's weekly lessons and the school calendar (P4-06). */
export function SchoolTimetablePage() {
  return (
    <SchoolShell
      title="Timetable"
      description="Build each class's weekly lessons and keep the school calendar. Clashes for a class, a teacher or a room are refused."
    >
      {(school) => (
        <div className="timetable-admin">
          <ClassTimetables institutionId={school.institutionId} />
          <SchoolCalendar institutionId={school.institutionId} />
        </div>
      )}
    </SchoolShell>
  );
}

const timetableKey = (institutionId: string) => ["school-timetable", institutionId];

function ClassTimetables({ institutionId }: { institutionId: string }) {
  const classes = useQuery({
    queryKey: ["school-classes", institutionId],
    retry: false,
    queryFn: () => listClasses(institutionId),
  });
  const slots = useQuery({
    queryKey: timetableKey(institutionId),
    retry: false,
    queryFn: () => listSchoolTimetable(institutionId),
  });
  const active = (classes.data ?? [])
    .filter((c) => c.status === "active")
    .sort(
      (a, b) => Number(b.yearIsCurrent) - Number(a.yearIsCurrent) || a.name.localeCompare(b.name),
    );
  const [classId, setClassId] = useState("");
  const [editing, setEditing] = useState<TimetableSlot | null>(null);
  useEffect(() => {
    if (!classId && active[0]) setClassId(active[0].id);
  }, [classId, active]);

  if (classes.isLoading || slots.isLoading)
    return <LoadingState label="Loading the timetable…" rows={4} />;
  if (classes.isError || slots.isError) {
    return (
      <ErrorState
        title="The timetable didn't load"
        description={timetableError(slots.error ?? classes.error).message}
        onRetry={() => {
          void classes.refetch();
          void slots.refetch();
        }}
      />
    );
  }
  if (active.length === 0) {
    return (
      <EmptyState
        icon={Users}
        title="Add classes first"
        description="Create classes on the Classes page, assign their teachers, then build their timetable here."
      />
    );
  }
  const current = active.find((c) => c.id === classId) ?? active[0]!;
  const mine = (slots.data ?? []).filter((s) => s.classId === current.id);
  const weekdays = WEEKDAYS.filter((d) => d.n <= 5 || mine.some((s) => s.weekday === d.n));

  return (
    <section className="workspace-panel" aria-labelledby="class-timetable-title">
      <SectionHeader
        eyebrow="WEEKLY LESSONS"
        title={<span id="class-timetable-title">Class timetable</span>}
        action={
          <label className="timetable-class-picker">
            <span>Class</span>
            <select
              value={current.id}
              onChange={(e) => {
                setClassId(e.target.value);
                setEditing(null);
              }}
            >
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.academicYear})
                </option>
              ))}
            </select>
          </label>
        }
      />
      <div className="timetable-grid" role="list" aria-label={`Timetable for ${current.name}`}>
        {weekdays.map((d) => {
          const day = mine.filter((s) => s.weekday === d.n);
          return (
            <div key={d.n} role="listitem" className="timetable-grid-day">
              <h3>{d.long}</h3>
              {day.length === 0 ? <p className="timetable-none">No lessons</p> : null}
              {day.map((s) => (
                <SlotCard
                  key={s.id}
                  slot={s}
                  institutionId={institutionId}
                  onEdit={() => setEditing(s)}
                />
              ))}
            </div>
          );
        })}
      </div>
      <SlotEditor
        key={`${current.id}-${editing?.id ?? "new"}`}
        institutionId={institutionId}
        schoolClass={current}
        editing={editing}
        onDone={() => setEditing(null)}
      />
    </section>
  );
}

function SlotCard({
  slot: s,
  institutionId,
  onEdit,
}: {
  slot: TimetableSlot;
  institutionId: string;
  onEdit: () => void;
}) {
  const queryClient = useQueryClient();
  const stop = useMutation({
    mutationFn: () => endTimetableSlot(s.id, todayIn(DEFAULT_TIMEZONE)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: timetableKey(institutionId) }),
  });
  const label = `${s.startsAt}–${s.endsAt} ${s.subjectName}`;
  return (
    <div className="timetable-slot" aria-label={label}>
      <strong>
        {s.startsAt}–{s.endsAt}
      </strong>
      <span>{s.subjectName}</span>
      <small>{[s.teacherName, s.room ? `Room ${s.room}` : null].filter(Boolean).join(" · ")}</small>
      {s.endsOn < todayIn(DEFAULT_TIMEZONE) ? (
        <StatusPill>Ended {formatDay(s.endsOn)}</StatusPill>
      ) : null}
      {stop.error ? (
        <p className="form-error" role="alert">
          {timetableError(stop.error).message}
        </p>
      ) : null}
      <div className="timetable-slot-actions">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onEdit}
          aria-label={`Change ${label}`}
        >
          Change
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={stop.isPending}
          onClick={() => stop.mutate()}
          aria-label={`Stop ${label} from today`}
        >
          Stop
        </Button>
      </div>
    </div>
  );
}

function SlotEditor({
  institutionId,
  schoolClass,
  editing,
  onDone,
}: {
  institutionId: string;
  schoolClass: SchoolClass;
  editing: TimetableSlot | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const teaching = useQuery({
    queryKey: ["class-teaching", schoolClass.id],
    retry: false,
    queryFn: () => classTeaching(schoolClass.id),
  });
  const periods = useQuery({
    queryKey: ["academic-periods", institutionId],
    retry: false,
    queryFn: () => getAcademicPeriods(institutionId),
  });
  const year = periods.data?.find((y) => y.id === schoolClass.academicYearId);
  const [form, setForm] = useState<SlotForm>(() =>
    editing
      ? {
          classId: schoolClass.id,
          subjectCode: editing.subjectCode,
          membershipId: editing.membershipId,
          weekday: String(editing.weekday),
          startsAt: editing.startsAt,
          endsAt: editing.endsAt,
          room: editing.room ?? "",
          startsOn: editing.startsOn,
          endsOn: editing.endsOn,
        }
      : { ...EMPTY_SLOT, classId: schoolClass.id, room: schoolClass.room ?? "" },
  );
  const [errors, setErrors] = useState<SlotErrors>({});
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (f: SlotForm) => saveTimetableSlot(institutionId, editing?.id ?? null, f),
    onSuccess: () => {
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: timetableKey(institutionId) });
      void queryClient.invalidateQueries({ queryKey: ["my-lessons"] });
      if (editing) onDone();
    },
    onError: (error) => {
      const { field, message } = timetableError(error);
      if (field && field in { teaching: 1, weekday: 1, times: 1, room: 1, dates: 1 }) {
        setErrors({ [field]: message });
      }
    },
  });
  const serverError = save.error ? timetableError(save.error) : null;
  const today = todayIn(DEFAULT_TIMEZONE);
  const options = (teaching.data ?? []).filter((a) => a.endsOn === null || a.endsOn >= today);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    const found = validateSlot(
      form,
      year ? { startsOn: year.startsOn, endsOn: year.endsOn } : undefined,
    );
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate(form);
  };
  const set = (patch: Partial<SlotForm>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <form className="timetable-form" onSubmit={submit} noValidate aria-labelledby="slot-form-title">
      <h3 id="slot-form-title">
        {editing ? `Change ${editing.subjectName} lesson` : `Add a lesson to ${schoolClass.name}`}
      </h3>
      {teaching.isSuccess && options.length === 0 ? (
        <p className="form-hint">
          No teachers are assigned to {schoolClass.name} yet. Assign them on the class's page under
          Classes.
        </p>
      ) : null}
      <div className="timetable-form-grid">
        <FormField id="slot-teaching" label="Subject and teacher" error={errors.teaching} required>
          <select
            value={form.subjectCode ? `${form.subjectCode}|${form.membershipId}` : ""}
            onChange={(e) => {
              const [subjectCode = "", membershipId = ""] = e.target.value.split("|");
              set({ subjectCode, membershipId });
            }}
          >
            <option value="">Choose…</option>
            {options.map((a) => (
              <option key={a.id} value={`${a.subjectCode}|${a.membershipId}`}>
                {a.subjectName}: {a.teacherName}
                {a.role === "co_teacher" ? " (co-teacher)" : ""}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="slot-weekday" label="Day" error={errors.weekday} required>
          <select value={form.weekday} onChange={(e) => set({ weekday: e.target.value })}>
            {WEEKDAYS.map((d) => (
              <option key={d.n} value={String(d.n)}>
                {d.long}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="slot-start" label="Starts" error={errors.times} required>
          <Input
            type="time"
            value={form.startsAt}
            onChange={(e) => set({ startsAt: e.target.value })}
          />
        </FormField>
        <FormField id="slot-end" label="Ends" required>
          <Input
            type="time"
            value={form.endsAt}
            onChange={(e) => set({ endsAt: e.target.value })}
          />
        </FormField>
        <FormField id="slot-room" label="Room" error={errors.room}>
          <Input value={form.room} maxLength={40} onChange={(e) => set({ room: e.target.value })} />
        </FormField>
        <FormField
          id="slot-from"
          label="From"
          hint={year ? `Empty: from ${formatDay(year.startsOn)}` : undefined}
          error={errors.dates}
        >
          <Input
            type="date"
            value={form.startsOn}
            onChange={(e) => set({ startsOn: e.target.value })}
          />
        </FormField>
        <FormField
          id="slot-to"
          label="Until"
          hint={year ? `Empty: until ${formatDay(year.endsOn)}` : undefined}
        >
          <Input
            type="date"
            value={form.endsOn}
            onChange={(e) => set({ endsOn: e.target.value })}
          />
        </FormField>
      </div>
      {serverError && (serverError.field === null || serverError.field === "times") ? (
        <p className="form-message form-message--error" role="alert">
          {serverError.message}
        </p>
      ) : null}
      {saved && !editing ? (
        <p className="form-message form-message--success" role="status">
          Lesson added.
        </p>
      ) : null}
      <div className="timetable-form-actions">
        <Button type="submit" disabled={save.isPending}>
          {editing ? "Save changes" : "Add lesson"}
        </Button>
        {editing ? (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function SchoolCalendar({ institutionId }: { institutionId: string }) {
  const queryClient = useQueryClient();
  const key = ["school-calendar", institutionId];
  const events = useQuery({
    queryKey: key,
    retry: false,
    queryFn: () => listSchoolCalendar(institutionId),
  });
  const [form, setForm] = useState<EventForm>(EMPTY_EVENT);
  const [errors, setErrors] = useState<EventErrors>({});
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: ["my-lessons"] });
  };
  const save = useMutation({
    mutationFn: (f: EventForm) => saveCalendarEvent(institutionId, null, f),
    onSuccess: () => {
      setForm(EMPTY_EVENT);
      refresh();
    },
  });
  const remove = useMutation({ mutationFn: deleteCalendarEvent, onSettled: refresh });
  const failure = save.error ?? remove.error;
  const kindLabel = (k: EventKind) => EVENT_KINDS.find((x) => x.code === k)?.label ?? k;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = validateEvent(form);
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate(form);
  };

  return (
    <section className="workspace-panel" aria-labelledby="school-calendar-title">
      <SectionHeader
        eyebrow="CALENDAR"
        title={<span id="school-calendar-title">School calendar</span>}
      />
      {events.isLoading ? (
        <LoadingState label="Loading the calendar…" rows={2} />
      ) : events.isError ? (
        <ErrorState
          title="The calendar didn't load"
          description={timetableError(events.error).message}
          onRetry={() => void events.refetch()}
        />
      ) : (events.data ?? []).length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="No events yet"
          description="Add holidays, exams and school events."
        />
      ) : (
        <ul className="calendar-list" aria-label="School events">
          {events.data!.map((e) => (
            <li key={e.id}>
              <div>
                <strong>{e.title}</strong>
                <small>
                  {e.startsOn === e.endsOn
                    ? formatDay(e.startsOn)
                    : `${formatDay(e.startsOn)} to ${formatDay(e.endsOn)}`}
                  {e.details ? ` · ${e.details}` : ""}
                </small>
              </div>
              <StatusPill tone={e.kind === "holiday" ? "warning" : "info"}>
                {kindLabel(e.kind)}
              </StatusPill>
              {e.cancelsLessons ? <StatusPill tone="warning">No lessons</StatusPill> : null}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={remove.isPending}
                onClick={() => remove.mutate(e.id)}
                aria-label={`Remove ${e.title}`}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {timetableError(failure).message}
        </p>
      ) : null}
      <form
        className="timetable-form"
        onSubmit={submit}
        noValidate
        aria-labelledby="event-form-title"
      >
        <h3 id="event-form-title">Add an event</h3>
        <div className="timetable-form-grid">
          <FormField id="event-title" label="Title" error={errors.title} required>
            <Input
              value={form.title}
              maxLength={120}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </FormField>
          <FormField id="event-kind" label="Kind" error={errors.kind} required>
            <select
              value={form.kind}
              onChange={(e) => {
                const kind = e.target.value as EventKind;
                setForm({
                  ...form,
                  kind,
                  cancelsLessons: kind === "holiday" ? true : form.cancelsLessons,
                });
              }}
            >
              {EVENT_KINDS.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id="event-from" label="From" error={errors.dates} required>
            <Input
              type="date"
              value={form.startsOn}
              onChange={(e) => setForm({ ...form, startsOn: e.target.value })}
            />
          </FormField>
          <FormField id="event-to" label="Until" hint="Empty: one day">
            <Input
              type="date"
              value={form.endsOn}
              onChange={(e) => setForm({ ...form, endsOn: e.target.value })}
            />
          </FormField>
          <FormField id="event-details" label="Details" error={errors.details}>
            <Input
              value={form.details}
              maxLength={500}
              onChange={(e) => setForm({ ...form, details: e.target.value })}
            />
          </FormField>
        </div>
        <label className="timetable-check">
          <input
            type="checkbox"
            checked={form.cancelsLessons}
            onChange={(e) => setForm({ ...form, cancelsLessons: e.target.checked })}
          />
          No lessons on these days
        </label>
        <div className="timetable-form-actions">
          <Button type="submit" disabled={save.isPending}>
            Add event
          </Button>
        </div>
      </form>
    </section>
  );
}
