import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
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
import {
  EMPTY_MEETING_SLOT,
  MEETING_LENGTHS,
  MEETING_MODES,
  meetingError,
  validateMeetingSlot,
  type MeetingErrors,
  type MeetingMode,
  type MeetingSlotForm,
} from "@/domain/meetings";
import { formatClock, formatDay } from "@/domain/timetable";
import {
  addMeetingSlot,
  bookMeeting,
  cancelMeetingBooking,
  cancelMeetingSlot,
  listAvailableMeetings,
  listMyMeetings,
  listMyMeetingSlots,
  type AvailableMeeting,
  type MeetingSlot,
  type MyMeeting,
} from "@/lib/meetings";
import { myTeaching } from "@/lib/teaching";

const useUserKey = () => useAuth().user?.id ?? "signed-out";

/** When a meeting happens, as the clock reads at the school: "Mon 4 May, 15:00–15:15". */
function when(startsAt: string, endsAt: string, timezone: string): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(startsAt));
  return `${formatDay(day)}, ${formatClock(startsAt, timezone)}–${formatClock(endsAt, timezone)}`;
}

const modeLabel = (m: MeetingMode) => MEETING_MODES.find((x) => x.code === m)?.label ?? m;

/** Teacher → Meetings: offer slots and see who booked them (P7-06). */
export function TeacherMeetingsPage() {
  return (
    <TeacherWorkspace
      title="Parent meetings"
      description="Offer times for parents to book. Parents of learners you teach pick a slot; you're notified when they book or cancel."
      sample={false}
    >
      <SlotOffer />
      <TeacherSlots />
    </TeacherWorkspace>
  );
}

/** Parent → Meetings: book a slot with a child's teacher (P7-06). */
export function FamilyMeetingsPage() {
  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="Teacher meetings"
      description="Book a time to meet one of your children's teachers, in person or online."
    >
      <MyBookings />
      <AvailableSlots />
    </AppShell>
  );
}

function SlotOffer() {
  const teaching = useQuery({
    queryKey: ["my-teaching-classes"],
    retry: false,
    queryFn: myTeaching,
  });
  const queryClient = useQueryClient();
  const key = ["meeting-slots", useUserKey()];
  const schools = [
    ...new Map((teaching.data ?? []).map((t) => [t.institutionId, t.institutionName])).entries(),
  ];
  const [form, setForm] = useState<MeetingSlotForm>(EMPTY_MEETING_SLOT);
  const [errors, setErrors] = useState<MeetingErrors>({});
  const [done, setDone] = useState(false);
  const add = useMutation({
    mutationFn: addMeetingSlot,
    onSuccess: () => {
      setDone(true);
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) => {
      const { field, message } = meetingError(error);
      if (field) setErrors({ [field]: message });
    },
  });
  const institutionId = form.institutionId || schools[0]?.[0] || "";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setDone(false);
    const next = { ...form, institutionId };
    const found = validateMeetingSlot(next);
    setErrors(found);
    if (Object.keys(found).length === 0) add.mutate(next);
  };
  const failure = add.error ? meetingError(add.error) : null;

  return (
    <section className="workspace-panel" aria-labelledby="offer-title">
      <SectionHeader
        eyebrow="NEW SLOT"
        title={<span id="offer-title">Offer a meeting time</span>}
      />
      {teaching.isSuccess && schools.length === 0 ? (
        <p className="form-hint">You can offer meetings once you're assigned to a class.</p>
      ) : (
        <form
          className="timetable-form"
          onSubmit={submit}
          noValidate
          aria-label="Offer a meeting time"
        >
          <div className="timetable-form-grid">
            {schools.length > 1 ? (
              <FormField id="slot-school" label="School" error={errors.institutionId} required>
                <select
                  value={institutionId}
                  onChange={(e) => setForm({ ...form, institutionId: e.target.value })}
                >
                  {schools.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </FormField>
            ) : null}
            <FormField id="slot-date" label="Date" error={errors.time} required>
              <Input
                type="date"
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
              />
            </FormField>
            <FormField id="slot-time" label="Starts" required>
              <Input
                type="time"
                value={form.time}
                onChange={(e) => setForm({ ...form, time: e.target.value })}
              />
            </FormField>
            <FormField id="slot-minutes" label="Length" error={errors.minutes} required>
              <select
                value={form.minutes}
                onChange={(e) => setForm({ ...form, minutes: e.target.value })}
              >
                {MEETING_LENGTHS.map((m) => (
                  <option key={m} value={String(m)}>
                    {m} minutes
                  </option>
                ))}
              </select>
            </FormField>
            <FormField id="slot-mode" label="How" error={errors.mode} required>
              <select
                value={form.mode}
                onChange={(e) => setForm({ ...form, mode: e.target.value as MeetingMode })}
              >
                {MEETING_MODES.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField
              id="slot-location"
              label="Where"
              hint="A room, or how the online meeting works"
              error={errors.location}
            >
              <Input
                value={form.location}
                maxLength={120}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
              />
            </FormField>
          </div>
          {failure && !failure.field ? (
            <p className="form-message form-message--error" role="alert">
              {failure.message}
            </p>
          ) : null}
          {done ? (
            <p className="form-message form-message--success" role="status">
              Meeting time added.
            </p>
          ) : null}
          <div className="timetable-form-actions">
            <Button type="submit" disabled={add.isPending}>
              Add meeting time
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function TeacherSlots() {
  const queryClient = useQueryClient();
  const key = ["meeting-slots", useUserKey()];
  const slots = useQuery({ queryKey: key, retry: false, queryFn: listMyMeetingSlots });
  return (
    <section className="workspace-panel" aria-labelledby="slots-title">
      <SectionHeader eyebrow="YOUR TIMES" title={<span id="slots-title">Offered times</span>} />
      {slots.isLoading ? (
        <LoadingState label="Loading your meeting times…" rows={2} />
      ) : slots.isError ? (
        <ErrorState
          title="Meeting times didn't load"
          description={meetingError(slots.error).message}
          onRetry={() => void slots.refetch()}
        />
      ) : (slots.data ?? []).length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No meeting times yet"
          description="Add a time above and parents of your learners can book it."
        />
      ) : (
        <ul className="calendar-list" aria-label="Offered times">
          {slots.data!.map((s) => (
            <SlotRow
              key={s.slotId}
              slot={s}
              onChanged={() => queryClient.invalidateQueries({ queryKey: key })}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function SlotRow({ slot: s, onChanged }: { slot: MeetingSlot; onChanged: () => void }) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () => cancelMeetingSlot(s.slotId, reason),
    onSuccess: () => {
      setCancelling(false);
      onChanged();
    },
  });
  const label = when(s.startsAt, s.endsAt, s.timezone);
  return (
    <li>
      <div>
        <strong>{label}</strong>
        <small>
          {modeLabel(s.mode)}
          {s.location ? ` · ${s.location}` : ""}
          {s.bookingId
            ? ` · ${s.parentName} about ${s.learnerName}${s.note ? ` (${s.note})` : ""}`
            : ""}
        </small>
      </div>
      {s.cancelled ? (
        <StatusPill tone="danger">Cancelled</StatusPill>
      ) : s.bookingId ? (
        <StatusPill tone="success">Booked</StatusPill>
      ) : (
        <StatusPill tone="info">Open</StatusPill>
      )}
      {!s.cancelled && !cancelling ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setCancelling(true)}
          aria-label={`Cancel the meeting time ${label}`}
        >
          Cancel…
        </Button>
      ) : null}
      {cancelling ? (
        <form
          className="lesson-cancel-form"
          onSubmit={(e) => {
            e.preventDefault();
            cancel.mutate();
          }}
        >
          <label htmlFor={`cancel-${s.slotId}`}>
            Why? {s.bookingId ? "The parent is told." : ""}
          </label>
          <Input
            id={`cancel-${s.slotId}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {cancel.error ? (
            <p className="form-error" role="alert">
              {meetingError(cancel.error).message}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" disabled={cancel.isPending}>
              Cancel this time
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function MyBookings() {
  const queryClient = useQueryClient();
  const key = ["my-meetings", useUserKey()];
  const list = useQuery({ queryKey: key, retry: false, queryFn: listMyMeetings });
  return (
    <section className="workspace-panel" aria-labelledby="bookings-title">
      <SectionHeader
        eyebrow="YOUR MEETINGS"
        title={<span id="bookings-title">Booked meetings</span>}
      />
      {list.isLoading ? (
        <LoadingState label="Loading your meetings…" rows={2} />
      ) : list.isError ? (
        <ErrorState
          title="Meetings didn't load"
          description={meetingError(list.error).message}
          onRetry={() => void list.refetch()}
        />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No meetings booked"
          description="Choose a time below."
        />
      ) : (
        <ul className="calendar-list" aria-label="Booked meetings">
          {list.data!.map((m) => (
            <BookingRow
              key={m.bookingId}
              meeting={m}
              onChanged={() => {
                void queryClient.invalidateQueries({ queryKey: key });
                void queryClient.invalidateQueries({ queryKey: ["available-meetings"] });
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function BookingRow({ meeting: m, onChanged }: { meeting: MyMeeting; onChanged: () => void }) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () => cancelMeetingBooking(m.bookingId, reason),
    onSuccess: () => {
      setCancelling(false);
      onChanged();
    },
  });
  const label = when(m.startsAt, m.endsAt, m.timezone);
  const upcoming = !m.cancelled && new Date(m.endsAt).getTime() > Date.now();
  return (
    <li>
      <div>
        <strong>{label}</strong>
        <small>
          {m.teacherName} about {m.learnerName} · {modeLabel(m.mode)}
          {m.location ? ` · ${m.location}` : ""}
          {m.cancelled && m.cancelledReason ? ` · ${m.cancelledReason}` : ""}
        </small>
      </div>
      <StatusPill tone={m.cancelled ? "danger" : upcoming ? "success" : "neutral"}>
        {m.cancelled ? "Cancelled" : upcoming ? "Booked" : "Past"}
      </StatusPill>
      {upcoming && !cancelling ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setCancelling(true)}
          aria-label={`Cancel the meeting ${label}`}
        >
          Cancel…
        </Button>
      ) : null}
      {cancelling ? (
        <form
          className="lesson-cancel-form"
          onSubmit={(e) => {
            e.preventDefault();
            cancel.mutate();
          }}
        >
          <label htmlFor={`cancel-${m.bookingId}`}>Why are you cancelling?</label>
          <Input
            id={`cancel-${m.bookingId}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {cancel.error ? (
            <p className="form-error" role="alert">
              {meetingError(cancel.error).message}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" disabled={cancel.isPending}>
              Cancel the meeting
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function AvailableSlots() {
  const queryClient = useQueryClient();
  const userKey = useUserKey();
  const list = useQuery({
    queryKey: ["available-meetings", userKey],
    retry: false,
    queryFn: listAvailableMeetings,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const book = useMutation({
    mutationFn: (a: AvailableMeeting) => bookMeeting(a.slotId, a.learnerId, ""),
    onSuccess: () => {
      setProblem(null);
      void queryClient.invalidateQueries({ queryKey: ["available-meetings", userKey] });
      void queryClient.invalidateQueries({ queryKey: ["my-meetings", userKey] });
    },
    onError: (error) => {
      setProblem(meetingError(error).message);
      void queryClient.invalidateQueries({ queryKey: ["available-meetings", userKey] });
    },
  });
  return (
    <section className="workspace-panel" aria-labelledby="available-title">
      <SectionHeader
        eyebrow="OPEN TIMES"
        title={<span id="available-title">Available times</span>}
      />
      {list.isLoading ? (
        <LoadingState label="Loading available times…" rows={2} />
      ) : list.isError ? (
        <ErrorState
          title="Available times didn't load"
          description={meetingError(list.error).message}
          onRetry={() => void list.refetch()}
        />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No open times"
          description="When a teacher of one of your children offers meeting times, they appear here."
        />
      ) : (
        <ul className="calendar-list" aria-label="Available times">
          {list.data!.map((a) => {
            const label = when(a.startsAt, a.endsAt, a.timezone);
            return (
              <li key={`${a.slotId}-${a.learnerId}`}>
                <div>
                  <strong>{label}</strong>
                  <small>
                    {a.teacherName} about {a.learnerName} · {modeLabel(a.mode)}
                    {a.location ? ` · ${a.location}` : ""}
                  </small>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={book.isPending}
                  onClick={() => book.mutate(a)}
                  aria-label={`Book ${label} with ${a.teacherName} about ${a.learnerName}`}
                >
                  Book
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {problem ? (
        <p className="form-message form-message--error" role="alert">
          {problem}
        </p>
      ) : null}
    </section>
  );
}
