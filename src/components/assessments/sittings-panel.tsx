import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SittingMarking } from "@/components/assessments/exam-marking";
import { ExamMonitor } from "@/components/assessments/exam-monitor";
import { localFromInstant, whenText } from "@/domain/assignments";
import {
  EMPTY_SITTING,
  sittingError,
  validateSitting,
  type SittingErrors,
  type SittingForm,
} from "@/domain/sittings";
import type { Assessment } from "@/lib/assessments";
import type { SittingResult } from "@/lib/exam-results";
import {
  cancelSitting,
  listSittingClasses,
  listSittings,
  scheduleSitting,
  setSittingAdjustment,
  sittingsKey,
  type Sitting,
  type SittingLearner,
} from "@/lib/sittings";

/** When and for whom a published assessment runs (P8-03). */
export function SittingsPanel({
  assessment,
  onClose,
  resultAction,
}: {
  assessment: Assessment;
  onClose: () => void;
  /** Per-learner buttons in the results table (P8-07). */
  resultAction?: ((row: SittingResult) => ReactNode) | undefined;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ id: string | null; form: SittingForm } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openLearners, setOpenLearners] = useState<string | null>(null);
  const [openResults, setOpenResults] = useState<string | null>(null);
  const [openMonitor, setOpenMonitor] = useState<string | null>(null);
  const sittings = useQuery({
    queryKey: sittingsKey(assessment.id),
    queryFn: () => listSittings(assessment.id),
    retry: false,
  });
  const classes = useQuery({
    queryKey: ["sitting-classes", assessment.id],
    queryFn: () => listSittingClasses(assessment.id),
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: sittingsKey(assessment.id) });
  const cancel = useMutation({
    mutationFn: (s: Sitting) => cancelSitting(s.id),
    onSuccess: async () => {
      setNotice("Sitting cancelled.");
      await refresh();
    },
    onError: (e) => setNotice(sittingError(e).message),
  });

  return (
    <section className="workspace-panel people-panel" aria-label="Schedule">
      <SectionHeader
        eyebrow="SCHEDULE"
        title={assessment.title}
        action={
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        }
      />
      <p className="people-note">
        Times are South African time. Each sitting keeps the version that was published when you
        scheduled it (now version {assessment.version}).
      </p>
      {notice ? (
        <p className="form-message form-message--success" role="status">
          {notice}
        </p>
      ) : null}
      {editing ? (
        <SittingEditor
          assessmentId={assessment.id}
          id={editing.id}
          initial={editing.form}
          classes={classes.data ?? []}
          onDone={async (message) => {
            setEditing(null);
            setNotice(message);
            await refresh();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <Button
          disabled={assessment.status !== "published" || (classes.data ?? []).length === 0}
          onClick={() => {
            setNotice(null);
            setEditing({ id: null, form: EMPTY_SITTING });
          }}
        >
          Schedule for a class
        </Button>
      )}
      {classes.isSuccess && classes.data.length === 0 ? (
        <p className="people-note">
          No {assessment.gradeLabel} class where you teach {assessment.subjectName}.
        </p>
      ) : null}

      {sittings.isLoading ? (
        <LoadingState label="Loading the schedule…" rows={2} />
      ) : sittings.isError ? (
        <ErrorState
          title="The schedule didn't load"
          description={sittingError(sittings.error).message}
          onRetry={() => void sittings.refetch()}
        />
      ) : (sittings.data ?? []).length === 0 ? (
        <p className="people-note">Not scheduled yet.</p>
      ) : (
        <ul className="assessment-picked" aria-label="Sittings">
          {(sittings.data ?? []).map((s) => {
            const started = Date.parse(s.opensAt) <= Date.now();
            return (
              <li key={s.id} className="sitting-row">
                <div className="assessment-picked-row">
                  <span>
                    <strong>{s.className}</strong> · {whenText(s.opensAt)} to {whenText(s.closesAt)}
                    {s.lateEntryMinutes !== null
                      ? ` · start within ${s.lateEntryMinutes} min of opening`
                      : ""}{" "}
                    · version {s.version}
                  </span>
                  {s.cancelled ? <StatusPill tone="neutral">Cancelled</StatusPill> : null}
                  {s.canManage && !s.cancelled ? (
                    <span className="people-confirm">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setOpenLearners(openLearners === s.id ? null : s.id)}
                      >
                        Learners ({s.learners.filter((l) => !l.excluded).length})
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={Date.parse(s.closesAt) <= Date.now()}
                        onClick={() => {
                          setNotice(null);
                          setEditing({
                            id: s.id,
                            form: {
                              classId: s.classId,
                              opensAt: localFromInstant(s.opensAt),
                              closesAt: localFromInstant(s.closesAt),
                              lateEntry:
                                s.lateEntryMinutes === null ? "" : String(s.lateEntryMinutes),
                            },
                          });
                        }}
                      >
                        {started ? "Close later" : "Change"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => cancel.mutate(s)}>
                        Cancel sitting
                      </Button>
                    </span>
                  ) : null}
                </div>
                {Date.parse(s.opensAt) <= Date.now() && !s.cancelled ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="sitting-results-toggle"
                    aria-expanded={openResults === s.id}
                    onClick={() => setOpenResults(openResults === s.id ? null : s.id)}
                  >
                    {openResults === s.id ? "Hide results" : "Results"}
                  </Button>
                ) : null}
                {Date.parse(s.opensAt) <= Date.now() &&
                !s.cancelled &&
                Date.parse(s.closesAt) + 6 * 3_600_000 > Date.now() ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="sitting-results-toggle"
                    aria-expanded={openMonitor === s.id}
                    onClick={() => setOpenMonitor(openMonitor === s.id ? null : s.id)}
                  >
                    {openMonitor === s.id ? "Hide supervision" : "Supervise"}
                  </Button>
                ) : null}
                {openMonitor === s.id ? <ExamMonitor sittingId={s.id} /> : null}
                {openResults === s.id ? <SittingMarking sittingId={s.id} /> : null}
                {openLearners === s.id ? (
                  <ul className="sitting-learners" aria-label={`Learners in ${s.className}`}>
                    {s.learners.map((l) => (
                      <LearnerAdjustment
                        key={l.learnerId}
                        sittingId={s.id}
                        learner={l}
                        onSaved={refresh}
                      />
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function SittingEditor({
  assessmentId,
  id,
  initial,
  classes,
  onDone,
  onCancel,
}: {
  assessmentId: string;
  id: string | null;
  initial: SittingForm;
  classes: { id: string; name: string }[];
  onDone: (message: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<SittingForm>(initial);
  const [errors, setErrors] = useState<SittingErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const set = <K extends keyof SittingForm>(k: K, v: SittingForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => scheduleSitting(assessmentId, id, form),
    onSuccess: () => onDone(id ? "Sitting changed." : "Scheduled."),
    onError: (e) => {
      const { field, message } = sittingError(e);
      if (field) setErrors({ [field]: message });
      else setFailure(message);
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const problems = validateSitting(form, id === null);
    setErrors(problems);
    if (Object.keys(problems).length === 0) save.mutate();
  }
  return (
    <form className="learner-form" onSubmit={submit} noValidate>
      <div className="school-form">
        <FormField id="sitting-class" label="Class" error={errors.classId} required>
          <select
            className="native-select"
            value={form.classId}
            disabled={id !== null}
            onChange={(e) => set("classId", e.currentTarget.value)}
          >
            <option value="">Choose…</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="sitting-opens" label="Opens" error={errors.opensAt} required>
          <Input
            type="datetime-local"
            value={form.opensAt}
            onChange={(e) => set("opensAt", e.currentTarget.value)}
          />
        </FormField>
        <FormField id="sitting-closes" label="Closes" error={errors.closesAt} required>
          <Input
            type="datetime-local"
            value={form.closesAt}
            onChange={(e) => set("closesAt", e.currentTarget.value)}
          />
        </FormField>
        <FormField
          id="sitting-late"
          label="Latest start (minutes after opening)"
          hint="Empty: any time before it closes"
          error={errors.lateEntry}
        >
          <Input
            inputMode="numeric"
            value={form.lateEntry}
            onChange={(e) => set("lateEntry", e.currentTarget.value)}
          />
        </FormField>
      </div>
      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {failure}
        </p>
      ) : null}
      <span className="people-confirm">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : id ? "Save" : "Schedule"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

function LearnerAdjustment({
  sittingId,
  learner,
  onSaved,
}: {
  sittingId: string;
  learner: SittingLearner;
  onSaved: () => Promise<void>;
}) {
  const [extra, setExtra] = useState(String(learner.extraMinutes));
  const [excluded, setExcluded] = useState(learner.excluded);
  const [note, setNote] = useState(learner.note ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const valid = /^\d+$/.test(extra.trim()) && Number(extra) <= 600;
  const save = useMutation({
    mutationFn: () =>
      setSittingAdjustment(sittingId, learner.learnerId, Number(extra), excluded, note),
    onSuccess: async () => {
      setMessage("Saved.");
      await onSaved();
    },
    onError: (e) => setMessage(sittingError(e).message),
  });
  const changed =
    Number(extra) !== learner.extraMinutes ||
    excluded !== learner.excluded ||
    note !== (learner.note ?? "");
  return (
    <li className="sitting-learner">
      <span>{learner.name}</span>
      <label className="sitting-extra">
        Extra minutes
        <Input
          inputMode="numeric"
          aria-label={`Extra minutes for ${learner.name}`}
          value={extra}
          onChange={(e) => setExtra(e.currentTarget.value)}
        />
      </label>
      <label className="learners-withdrawn-toggle">
        <input
          type="checkbox"
          checked={excluded}
          onChange={(e) => setExcluded(e.currentTarget.checked)}
        />
        Not sitting
      </label>
      <Input
        aria-label={`Note for ${learner.name}`}
        placeholder="Note (optional)"
        maxLength={200}
        value={note}
        onChange={(e) => setNote(e.currentTarget.value)}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={!valid || !changed || save.isPending}
        onClick={() => save.mutate()}
      >
        Save
      </Button>
      {message ? <span className="people-note">{message}</span> : null}
    </li>
  );
}
