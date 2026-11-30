import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { useState, type FormEvent } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  classError,
  classFill,
  EMPTY_CLASS,
  validateClass,
  type ClassErrors,
  type ClassForm,
} from "@/domain/classes";
import { formatDate } from "@/domain/school-settings";
import {
  assignToClass,
  classList,
  listClasses,
  promoteClass,
  saveClass,
  setClassStatus,
  type SchoolClass,
} from "@/lib/classes";
import { listLearners } from "@/lib/learners";
import { getAcademicPeriods } from "@/lib/school-settings";

import { ClassSubjectsPanel } from "./class-subjects-panel";
import { ClassTeachingPanel } from "./class-teaching-panel";
import { SchoolShell } from "./school-shell";
import { classesKey, gradeLabel, learnersKey, useLearnerOptions } from "./use-learner-options";

function useYears(institutionId: string) {
  return useQuery({
    queryKey: ["academic-periods", institutionId],
    retry: false,
    queryFn: () => getAcademicPeriods(institutionId),
  });
}

// ---------------------------------------------------------------------------
// School → Classes

export function ClassesPage() {
  return (
    <SchoolShell
      title="Classes"
      description="Classes for each academic year and grade. Learners' class history is kept when they move."
    >
      {(school) => <ClassesBody institutionId={school.institutionId} />}
    </SchoolShell>
  );
}

function ClassesBody({ institutionId }: { institutionId: string }) {
  const classes = useQuery({
    queryKey: classesKey(institutionId),
    retry: false,
    queryFn: () => listClasses(institutionId),
  });
  const options = useLearnerOptions(institutionId);
  const years = useYears(institutionId);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const all = classes.data ?? [];
  const shown = all.filter((c) => showArchived || c.status === "active");
  const byYear = new Map<string, SchoolClass[]>();
  for (const c of shown) byYear.set(c.academicYear, [...(byYear.get(c.academicYear) ?? []), c]);
  const grades = options.data?.allGrades ?? [];

  return (
    <>
      {notice ? (
        <p className="form-message form-message--success" role="status">
          {notice}
        </p>
      ) : null}
      {adding && options.data && years.data ? (
        <section className="workspace-panel people-panel">
          <SectionHeader eyebrow="NEW" title="Add a class" />
          <ClassEditor
            institutionId={institutionId}
            grades={options.data.grades}
            years={years.data.map((y) => ({ id: y.id, label: y.label, isCurrent: y.isCurrent }))}
            onDone={(text) => {
              setAdding(false);
              setNotice(text);
            }}
            onCancel={() => setAdding(false)}
          />
        </section>
      ) : (
        <div className="parents-toolbar">
          <Button
            onClick={() => {
              setNotice(null);
              setAdding(true);
            }}
            disabled={!options.data || !years.data}
          >
            Add a class
          </Button>
          {all.some((c) => c.status === "archived") ? (
            <label className="learners-withdrawn-toggle">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.currentTarget.checked)}
              />
              Show archived classes
            </label>
          ) : null}
        </div>
      )}

      {classes.isLoading ? (
        <LoadingState label="Loading classes…" rows={3} />
      ) : classes.isError ? (
        <ErrorState
          title="Classes didn't load"
          description={classError(classes.error).message}
          onRetry={() => void classes.refetch()}
        />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No classes yet"
          description="Add a class for each group of learners, like 9A, for the current academic year."
        />
      ) : (
        [...byYear.entries()].map(([year, list]) => (
          <section key={year} className="classes-year" aria-label={`Classes ${year}`}>
            <h2 className="classes-year-title">
              {year}
              {list[0]?.yearIsCurrent ? <StatusPill tone="info">Current year</StatusPill> : null}
            </h2>
            <ul className="school-sections">
              {list.map((c) => (
                <li key={c.id} className="workspace-panel" aria-label={`Class ${c.name}`}>
                  <Link
                    to="/school/classes/$classId"
                    params={{ classId: c.id }}
                    className="school-section-link"
                  >
                    <strong>{c.name}</strong>
                    <span>
                      {gradeLabel(grades, c.gradeCode)} · {classFill(c.learnerCount, c.capacity)}
                      {c.room ? ` · Room ${c.room}` : ""}
                    </span>
                  </Link>
                  {c.status === "archived" ? (
                    <StatusPill tone="neutral">Archived</StatusPill>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}

function ClassEditor({
  institutionId,
  existing,
  grades,
  years,
  onDone,
  onCancel,
}: {
  institutionId: string;
  existing?: SchoolClass;
  grades: { code: string; label: string }[];
  years: { id: string; label: string; isCurrent: boolean }[];
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ClassForm>(
    existing
      ? {
          name: existing.name,
          gradeCode: existing.gradeCode,
          academicYearId: existing.academicYearId,
          capacity: existing.capacity ? String(existing.capacity) : "",
          room: existing.room ?? "",
        }
      : {
          ...EMPTY_CLASS,
          academicYearId: years.find((y) => y.isCurrent)?.id ?? years[0]?.id ?? "",
        },
  );
  const [errors, setErrors] = useState<ClassErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const set = <K extends keyof ClassForm>(k: K, v: ClassForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const prefix = existing ? `class-${existing.id}` : "class-new";

  const save = useMutation({
    mutationFn: () => saveClass(institutionId, existing?.id ?? null, form),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: classesKey(institutionId) });
      onDone(existing ? `${form.name.trim()} saved.` : `${form.name.trim()} added.`);
    },
    onError: (e) => {
      const { field, message } = classError(e);
      if (field) setErrors({ [field]: message });
      else setFailure(message);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const problems = validateClass(form);
    setErrors(problems);
    if (Object.keys(problems).length === 0) save.mutate();
  }

  return (
    <form className="school-form" onSubmit={submit} noValidate>
      <FormField id={`${prefix}-name`} label="Class name" error={errors.name} required>
        <Input
          value={form.name}
          maxLength={40}
          onChange={(e) => set("name", e.currentTarget.value)}
        />
      </FormField>
      <FormField id={`${prefix}-grade`} label="Grade" error={errors.gradeCode} required>
        <select
          className="native-select"
          value={form.gradeCode}
          onChange={(e) => set("gradeCode", e.currentTarget.value)}
        >
          <option value="">Choose…</option>
          {grades.map((g) => (
            <option key={g.code} value={g.code}>
              {g.label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField id={`${prefix}-year`} label="Academic year" error={errors.academicYearId} required>
        <select
          className="native-select"
          value={form.academicYearId}
          onChange={(e) => set("academicYearId", e.currentTarget.value)}
        >
          <option value="">Choose…</option>
          {years.map((y) => (
            <option key={y.id} value={y.id}>
              {y.label}
              {y.isCurrent ? " (current)" : ""}
            </option>
          ))}
        </select>
      </FormField>
      <FormField id={`${prefix}-capacity`} label="Places" hint="Optional" error={errors.capacity}>
        <Input
          inputMode="numeric"
          value={form.capacity}
          onChange={(e) => set("capacity", e.currentTarget.value)}
        />
      </FormField>
      <FormField id={`${prefix}-room`} label="Room" hint="Optional" error={errors.room}>
        <Input
          value={form.room}
          maxLength={40}
          onChange={(e) => set("room", e.currentTarget.value)}
        />
      </FormField>
      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {failure}
        </p>
      ) : null}
      <span className="people-confirm">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : existing ? "Save changes" : "Add class"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

// ---------------------------------------------------------------------------
// School → Classes → one class

export function ClassPage({ classId }: { classId: string }) {
  return (
    <SchoolShell
      title="Class"
      description="Who is in this class now, who was, and when they joined or left."
    >
      {(school) => <ClassBody institutionId={school.institutionId} classId={classId} />}
    </SchoolShell>
  );
}

function ClassBody({ institutionId, classId }: { institutionId: string; classId: string }) {
  const queryClient = useQueryClient();
  const classes = useQuery({
    queryKey: classesKey(institutionId),
    retry: false,
    queryFn: () => listClasses(institutionId),
  });
  const listKey = ["class-list", classId] as const;
  const members = useQuery({ queryKey: listKey, retry: false, queryFn: () => classList(classId) });
  const learners = useQuery({
    queryKey: learnersKey(institutionId),
    retry: false,
    queryFn: () => listLearners(institutionId),
  });
  const options = useLearnerOptions(institutionId);
  const years = useYears(institutionId);
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [promoteTo, setPromoteTo] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: classesKey(institutionId) });
    await queryClient.invalidateQueries({ queryKey: listKey });
    await queryClient.invalidateQueries({ queryKey: learnersKey(institutionId) });
  };

  const assign = useMutation({
    mutationFn: ({
      ids,
      target,
      reason,
    }: {
      ids: string[];
      target: string | null;
      reason: string;
    }) => assignToClass(institutionId, ids, target, reason),
    onSuccess: async (n, v) => {
      await refresh();
      setPicking(false);
      setChosen([]);
      setMessage({
        ok: true,
        text: v.target
          ? `${n} learner${n === 1 ? "" : "s"} added to the class.`
          : "Taken out of the class. Their history is kept.",
      });
    },
    onError: (e) => setMessage({ ok: false, text: classError(e).message }),
  });

  const promote = useMutation({
    mutationFn: () => promoteClass(classId, promoteTo),
    onSuccess: async (n) => {
      await refresh();
      setMessage({ ok: true, text: `${n} learner${n === 1 ? "" : "s"} promoted.` });
    },
    onError: (e) => setMessage({ ok: false, text: classError(e).message }),
  });

  const archive = useMutation({
    mutationFn: (status: "active" | "archived") => setClassStatus(classId, status),
    onSuccess: async (_r, status) => {
      await refresh();
      setMessage({ ok: true, text: status === "archived" ? "Class archived." : "Class restored." });
    },
    onError: (e) => setMessage({ ok: false, text: classError(e).message }),
  });

  if (classes.isLoading || members.isLoading)
    return <LoadingState label="Loading the class…" rows={4} />;
  const c = classes.data?.find((x) => x.id === classId);
  if (classes.isError || members.isError || !c) {
    return (
      <ErrorState
        title="This class didn't load"
        description={classError(classes.error ?? members.error).message}
        onRetry={() => void members.refetch()}
      />
    );
  }
  const grades = options.data?.allGrades ?? [];
  const current = (members.data ?? []).filter((m) => m.endedOn === null);
  const past = (members.data ?? []).filter((m) => m.endedOn !== null);
  const inClass = new Set(current.map((m) => m.learnerId));
  const candidates = (learners.data ?? []).filter(
    (l) => l.enrolled && l.gradeCode === c.gradeCode && !inClass.has(l.id),
  );
  const thisYear = years.data?.find((y) => y.id === c.academicYearId);
  const laterClasses = (classes.data ?? []).filter((x) => {
    const y = years.data?.find((yy) => yy.id === x.academicYearId);
    return x.status === "active" && thisYear && y && y.startsOn > thisYear.startsOn;
  });

  return (
    <div className="learner-detail">
      <p className="learner-back">
        <Link to="/school/classes">← All classes</Link>
      </p>
      {message ? (
        <p
          className={`form-message ${message.ok ? "form-message--success" : "form-message--error"}`}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}
      <section className="workspace-panel" aria-label="Class details">
        <SectionHeader
          eyebrow={`${c.academicYear} · ${gradeLabel(grades, c.gradeCode)}`}
          title={`Class ${c.name}`}
          action={
            !editing ? (
              <span className="people-confirm">
                {c.status === "archived" ? <StatusPill tone="neutral">Archived</StatusPill> : null}
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={archive.isPending}
                  onClick={() => archive.mutate(c.status === "archived" ? "active" : "archived")}
                >
                  {c.status === "archived" ? "Restore" : "Archive"}
                </Button>
              </span>
            ) : null
          }
        />
        {editing && options.data && years.data ? (
          <ClassEditor
            institutionId={institutionId}
            existing={c}
            grades={options.data.grades}
            years={years.data.map((y) => ({ id: y.id, label: y.label, isCurrent: y.isCurrent }))}
            onDone={(text) => {
              setEditing(false);
              setMessage({ ok: true, text });
              void refresh();
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <p className="people-note">
            {classFill(current.length, c.capacity)}
            {c.room ? ` · Room ${c.room}` : ""}
          </p>
        )}
      </section>

      <section className="workspace-panel" aria-label="Class list">
        <SectionHeader
          eyebrow="LEARNERS"
          title="Class list"
          action={
            c.status === "active" && !picking ? (
              <Button size="sm" onClick={() => setPicking(true)} disabled={!learners.data}>
                Add learners
              </Button>
            ) : null
          }
        />
        {picking ? (
          <div className="class-picker" role="group" aria-label="Add learners to the class">
            {candidates.length === 0 ? (
              <p className="people-note">
                Every enrolled {gradeLabel(grades, c.gradeCode)} learner is already in this class.
              </p>
            ) : (
              <ul className="learner-choices learner-choices--grid">
                {candidates.map((l) => (
                  <li key={l.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={chosen.includes(l.id)}
                        onChange={(e) => {
                          // Read it now: React clears the event before the update runs.
                          const on = e.currentTarget.checked;
                          setChosen((ids) => (on ? [...ids, l.id] : ids.filter((x) => x !== l.id)));
                        }}
                      />
                      {l.firstName} {l.lastName}
                      <span className="people-note">
                        {l.className ? ` · now in ${l.className}` : ""}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <span className="people-confirm">
              <Button
                size="sm"
                disabled={chosen.length === 0 || assign.isPending}
                onClick={() => assign.mutate({ ids: chosen, target: classId, reason: "" })}
              >
                Add {chosen.length || ""} to {c.name}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>
                Cancel
              </Button>
            </span>
          </div>
        ) : null}
        {current.length === 0 ? (
          <p className="people-note">No learners in this class yet.</p>
        ) : (
          <ul className="learner-plain-list" aria-label={`Learners in ${c.name}`}>
            {current.map((m) => (
              <li key={m.learnerId} className="class-member">
                <span>
                  <Link
                    to="/school/learners/$learnerId"
                    params={{ learnerId: m.learnerId }}
                    className="learner-link"
                  >
                    <strong>
                      {m.firstName} {m.lastName}
                    </strong>
                  </Link>{" "}
                  <span className="people-note">
                    {m.learnerNumber} · since {formatDate(m.startedOn)}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={assign.isPending}
                  onClick={() => assign.mutate({ ids: [m.learnerId], target: null, reason: "" })}
                  aria-label={`Take ${m.firstName} ${m.lastName} out of the class`}
                >
                  Take out
                </Button>
              </li>
            ))}
          </ul>
        )}
        {past.length > 0 ? (
          <details className="class-past">
            <summary>Learners who left this class ({past.length})</summary>
            <ul className="learner-plain-list">
              {past.map((m) => (
                <li key={`${m.learnerId}-${m.startedOn}`}>
                  {m.firstName} {m.lastName}{" "}
                  <span className="people-note">
                    {formatDate(m.startedOn)} to {formatDate(m.endedOn ?? "")}
                    {m.endedReason ? ` · ${m.endedReason}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      {options.data ? (
        <ClassSubjectsPanel
          classId={c.id}
          className={c.name}
          gradeCode={c.gradeCode}
          institutionId={institutionId}
          options={options.data}
          learnerCount={current.length}
        />
      ) : null}

      {options.data && c.status === "active" ? (
        <ClassTeachingPanel
          classId={c.id}
          className={c.name}
          gradeCode={c.gradeCode}
          institutionId={institutionId}
          options={options.data}
        />
      ) : null}

      {current.length > 0 && c.status === "active" ? (
        <section className="workspace-panel" aria-label="Promote the class">
          <SectionHeader eyebrow="NEW YEAR" title="Promote the class" />
          {laterClasses.length === 0 ? (
            <p className="people-note">
              To promote, first add the next year in Settings and a class for the next grade in that
              year.
            </p>
          ) : (
            <div className="parents-toolbar">
              <FormField id="promote-to" label="Move everyone to">
                <select
                  className="native-select"
                  value={promoteTo}
                  onChange={(e) => setPromoteTo(e.currentTarget.value)}
                >
                  <option value="">Choose a class…</option>
                  {laterClasses.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} ({x.academicYear}, {gradeLabel(grades, x.gradeCode)})
                    </option>
                  ))}
                </select>
              </FormField>
              <Button disabled={!promoteTo || promote.isPending} onClick={() => promote.mutate()}>
                Promote {current.length} learner{current.length === 1 ? "" : "s"}
              </Button>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
