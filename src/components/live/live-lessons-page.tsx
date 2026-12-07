import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Video } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { TeacherWorkspace } from "@/components/teacher/teacher-workspace";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AttendancePanel } from "./attendance-panel";
import { JoinPanel } from "./join-panel";
import {
  canChange,
  EMPTY_LIVE_LESSON,
  LESSON_LENGTHS,
  LESSON_MODES,
  liveLessonError,
  STATUS_TEXT,
  validateLiveLesson,
  type LiveLessonErrors,
  type LiveLessonForm,
  type LiveLessonMode,
  type LiveLessonStatus,
} from "@/domain/live-lessons";
import { formatClock, formatDay } from "@/domain/timetable";
import {
  cancelLiveLesson,
  listMyLiveLessons,
  scheduleLiveLesson,
  updateLiveLesson,
  type LiveLesson,
} from "@/lib/live-lessons";
import { myTeaching } from "@/lib/teaching";

export type LiveAudience = "teacher" | "learner" | "parent";

const DAY = 86_400_000;
const TEXT: Record<LiveAudience, string> = {
  teacher:
    "Schedule online lessons for the classes you teach. Learners and parents are told, and are told again if you move or cancel one.",
  learner:
    "Your class's live online lessons. You'll be able to join from here when joining is switched on.",
  parent: "Your children's live online lessons. Learners join from their own account.",
};

const tone = (s: LiveLessonStatus) =>
  s === "scheduled" ? "info" : s === "live" ? "success" : s === "cancelled" ? "danger" : "neutral";

/** When a lesson happens, as the clock reads at the school: "Mon 4 May, 14:00–14:45". */
function when(l: Pick<LiveLesson, "startsAt" | "endsAt" | "timezone">): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: l.timezone }).format(
    new Date(l.startsAt),
  );
  return `${formatDay(day)}, ${formatClock(l.startsAt, l.timezone)}–${formatClock(l.endsAt, l.timezone)}`;
}

/** Live lessons for teachers, learners and parents (P6-02). */
export function LiveLessonsPage({ audience }: { audience: LiveAudience }) {
  const body = (
    <>
      {audience === "teacher" ? <Scheduler /> : null}
      <LessonList audience={audience} />
    </>
  );
  if (audience === "teacher") {
    return (
      <TeacherWorkspace title="Live lessons" description={TEXT.teacher} sample={false}>
        {body}
      </TeacherWorkspace>
    );
  }
  return (
    <AppShell
      role={audience}
      eyebrow={audience === "learner" ? "MY LEARNING" : "MY FAMILY"}
      title="Live lessons"
      description={TEXT[audience]}
    >
      {body}
    </AppShell>
  );
}

const useKey = () => ["live-lessons", useAuth().user?.id ?? "signed-out"];

function LessonList({ audience }: { audience: LiveAudience }) {
  const key = useKey();
  const queryClient = useQueryClient();
  const [range] = useState(() => ({
    from: new Date(Date.now() - 7 * DAY).toISOString(),
    to: new Date(Date.now() + 60 * DAY).toISOString(),
  }));
  const list = useQuery({
    queryKey: [...key, range.from.slice(0, 10)],
    retry: false,
    queryFn: () => listMyLiveLessons(range.from, range.to),
  });
  return (
    <section className="workspace-panel" aria-labelledby="live-list-title">
      <SectionHeader eyebrow="SCHEDULE" title={<span id="live-list-title">Lessons</span>} />
      {list.isLoading ? (
        <LoadingState label="Loading live lessons…" rows={3} />
      ) : list.isError ? (
        <ErrorState
          title="Live lessons didn't load"
          description={liveLessonError(list.error).message}
          onRetry={() => void list.refetch()}
        />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState
          icon={Video}
          title="No live lessons"
          description="Scheduled live lessons from the last week to the next two months appear here."
        />
      ) : (
        <ul className="calendar-list" aria-label="Live lessons">
          {list.data!.map((l) => (
            <LessonRow
              key={`${l.id}-${l.learnerName ?? ""}`}
              lesson={l}
              audience={audience}
              onChanged={() => void queryClient.invalidateQueries({ queryKey: key })}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function LessonRow({
  lesson: l,
  audience,
  onChanged,
}: {
  lesson: LiveLesson;
  audience: LiveAudience;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"edit" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [attendance, setAttendance] = useState(false);
  const cancel = useMutation({
    mutationFn: () => cancelLiveLesson(l.id, reason),
    onSuccess: () => {
      setMode(null);
      setReason("");
      onChanged();
    },
  });
  const manage = audience === "teacher" && l.relation === "teaching" && canChange(l.status);
  return (
    <li>
      <div>
        <strong>{l.title}</strong>
        <small>
          {when(l)} · {l.className} {l.subjectName} · {l.teacherName}
          {l.learnerName ? ` · ${l.learnerName}` : ""} · {l.mode === "hybrid" ? "Hybrid" : "Online"}
          {l.cancelledReason ? ` · ${l.cancelledReason}` : ""}
        </small>
        {l.description ? <small>{l.description}</small> : null}
      </div>
      <StatusPill tone={tone(l.status)}>{STATUS_TEXT[l.status]}</StatusPill>
      <JoinPanel lesson={l} audience={audience} />
      {audience === "teacher" &&
      l.relation === "teaching" &&
      (l.status === "live" || l.status === "ended") ? (
        <div className="timetable-slot-actions">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setAttendance((v) => !v)}
            aria-expanded={attendance}
          >
            {attendance ? "Hide attendance" : "Attendance"}
          </Button>
        </div>
      ) : null}
      {attendance ? (
        <AttendancePanel
          lessonId={l.id}
          timezone={l.timezone}
          lessonMinutes={Math.round(
            (new Date(l.endsAt).getTime() - new Date(l.startsAt).getTime()) / 60_000,
          )}
        />
      ) : null}
      {manage && mode === null ? (
        <div className="timetable-slot-actions">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setMode("edit")}
            aria-label={`Change ${l.title}`}
          >
            Change
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setMode("cancel")}
            aria-label={`Cancel ${l.title}`}
          >
            Cancel…
          </Button>
        </div>
      ) : null}
      {mode === "cancel" ? (
        <form
          className="lesson-cancel-form"
          onSubmit={(e) => {
            e.preventDefault();
            cancel.mutate();
          }}
        >
          <label htmlFor={`live-cancel-${l.id}`}>
            Why is it cancelled? Learners and parents are told.
          </label>
          <Input
            id={`live-cancel-${l.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {cancel.error ? (
            <p className="form-error" role="alert">
              {liveLessonError(cancel.error).message}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" disabled={cancel.isPending}>
              Cancel this lesson
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>
              Keep it
            </Button>
          </div>
        </form>
      ) : null}
      {mode === "edit" ? (
        <LessonForm
          lesson={l}
          onDone={() => {
            setMode(null);
            onChanged();
          }}
          onCancel={() => setMode(null)}
        />
      ) : null}
    </li>
  );
}

/** "YYYY-MM-DD" and "HH:MM" of an instant, as the clock reads at the school. */
function localParts(iso: string, timeZone: string) {
  return {
    date: new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(iso)),
    time: formatClock(iso, timeZone),
  };
}

function Scheduler() {
  return (
    <section className="workspace-panel" aria-labelledby="schedule-title">
      <SectionHeader
        eyebrow="NEW LESSON"
        title={<span id="schedule-title">Schedule a live lesson</span>}
      />
      <LessonForm lesson={null} onDone={() => undefined} onCancel={null} />
    </section>
  );
}

function LessonForm({
  lesson,
  onDone,
  onCancel,
}: {
  lesson: LiveLesson | null;
  onDone: () => void;
  onCancel: (() => void) | null;
}) {
  const queryClient = useQueryClient();
  const key = useKey();
  const teaching = useQuery({
    queryKey: ["my-teaching-classes"],
    retry: false,
    queryFn: myTeaching,
  });
  const options = [
    ...new Map((teaching.data ?? []).map((t) => [`${t.classId}|${t.subjectCode}`, t])).values(),
  ];
  const [form, setForm] = useState<LiveLessonForm>(() => {
    if (!lesson) return EMPTY_LIVE_LESSON;
    const p = localParts(lesson.startsAt, lesson.timezone);
    return {
      classId: lesson.classId,
      subjectCode: lesson.subjectCode,
      title: lesson.title,
      description: lesson.description ?? "",
      date: p.date,
      time: p.time,
      minutes: String(
        Math.round(
          (new Date(lesson.endsAt).getTime() - new Date(lesson.startsAt).getTime()) / 60_000,
        ),
      ),
      mode: lesson.mode,
    };
  });
  const [errors, setErrors] = useState<LiveLessonErrors>({});
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (f: LiveLessonForm) =>
      lesson ? updateLiveLesson(lesson.id, f).then(() => lesson.id) : scheduleLiveLesson(f),
    onSuccess: () => {
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: key });
      if (lesson) onDone();
      else setForm({ ...EMPTY_LIVE_LESSON, classId: form.classId, subjectCode: form.subjectCode });
    },
    onError: (error) => {
      const { field, message } = liveLessonError(error);
      if (field) setErrors({ [field]: message });
    },
  });
  const failure = save.error ? liveLessonError(save.error) : null;
  const set = (patch: Partial<LiveLessonForm>) => setForm((f) => ({ ...f, ...patch }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    const found = validateLiveLesson(form);
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate(form);
  };
  const idp = lesson?.id ?? "new";

  return (
    <form
      className="timetable-form"
      onSubmit={submit}
      noValidate
      aria-label={lesson ? "Change the lesson" : "Schedule a live lesson"}
    >
      <div className="timetable-form-grid">
        {lesson ? null : (
          <FormField
            id={`live-class-${idp}`}
            label="Class and subject"
            error={errors.class}
            required
          >
            <select
              value={form.classId ? `${form.classId}|${form.subjectCode}` : ""}
              onChange={(e) => {
                const [classId = "", subjectCode = ""] = e.target.value.split("|");
                set({ classId, subjectCode });
              }}
            >
              <option value="">Choose…</option>
              {options.map((t) => (
                <option
                  key={`${t.classId}|${t.subjectCode}`}
                  value={`${t.classId}|${t.subjectCode}`}
                >
                  {t.className}: {t.subjectName}
                </option>
              ))}
            </select>
          </FormField>
        )}
        <FormField id={`live-date-${idp}`} label="Date" error={errors.time} required>
          <Input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
        </FormField>
        <FormField id={`live-time-${idp}`} label="Starts" required>
          <Input type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />
        </FormField>
        <FormField id={`live-minutes-${idp}`} label="Length" error={errors.minutes} required>
          <select value={form.minutes} onChange={(e) => set({ minutes: e.target.value })}>
            {[...new Set([...LESSON_LENGTHS.map(String), form.minutes])].map((m) => (
              <option key={m} value={m}>
                {m} minutes
              </option>
            ))}
          </select>
        </FormField>
        <FormField id={`live-mode-${idp}`} label="How" error={errors.mode} required>
          <select
            value={form.mode}
            onChange={(e) => set({ mode: e.target.value as LiveLessonMode })}
          >
            {LESSON_MODES.map((m) => (
              <option key={m.code} value={m.code}>
                {m.label}
              </option>
            ))}
          </select>
        </FormField>
      </div>
      <FormField id={`live-title-${idp}`} label="Title" error={errors.title} required>
        <Input
          value={form.title}
          maxLength={120}
          onChange={(e) => set({ title: e.target.value })}
        />
      </FormField>
      <FormField
        id={`live-desc-${idp}`}
        label="What to bring or prepare"
        error={errors.description}
      >
        <Textarea
          rows={2}
          value={form.description}
          maxLength={1000}
          onChange={(e) => set({ description: e.target.value })}
        />
      </FormField>
      {failure && !failure.field ? (
        <p className="form-message form-message--error" role="alert">
          {failure.message}
        </p>
      ) : null}
      {saved && !lesson ? (
        <p className="form-message form-message--success" role="status">
          Lesson scheduled. Learners and parents have been told.
        </p>
      ) : null}
      <div className="timetable-form-actions">
        <Button type="submit" disabled={save.isPending}>
          {lesson ? "Save changes" : "Schedule lesson"}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
