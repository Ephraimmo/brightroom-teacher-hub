import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { useState, type FormEvent } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { subjectsForGrade, type GradeOption } from "@/domain/learners";
import {
  addSchoolSubject,
  listSchoolSubjects,
  setSubjectOffering,
  subjectError,
  type OfferedSubject,
} from "@/lib/subjects";

import { SchoolShell } from "./school-shell";
import { schoolSubjectsKey, useLearnerOptions } from "./use-learner-options";

/** School admin → Subjects: which subjects the school offers in which grades (P3-09). */
export function SubjectsPage() {
  return (
    <SchoolShell
      title="Subjects"
      description="Choose the subjects your school offers in each grade. Learners and classes can only take offered subjects."
    >
      {(school) => <SubjectsBody institutionId={school.institutionId} />}
    </SchoolShell>
  );
}

function SubjectsBody({ institutionId }: { institutionId: string }) {
  const subjects = useQuery({
    queryKey: schoolSubjectsKey(institutionId),
    retry: false,
    queryFn: () => listSchoolSubjects(institutionId),
  });
  const options = useLearnerOptions(institutionId);
  const [filter, setFilter] = useState<"offered" | "all">("offered");

  if (subjects.isLoading || options.isLoading)
    return <LoadingState label="Loading subjects…" rows={4} />;
  if (subjects.isError || !subjects.data || !options.data) {
    return (
      <ErrorState
        title="Subjects didn't load"
        description={subjectError(subjects.error)}
        onRetry={() => void subjects.refetch()}
      />
    );
  }
  const grades = options.data.grades;
  if (grades.length === 0) {
    return (
      <EmptyState
        icon={BookOpen}
        title="Choose your grades first"
        description="Add the grades your school offers in Settings, then come back to choose subjects for them."
      />
    );
  }
  const offeredAny = subjects.data.some((s) => s.grades.length > 0);
  // Only subjects that can be offered in at least one of the school's grades.
  const relevant = subjects.data.filter(
    (s) => s.isOwn || grades.some((g) => subjectsForGrade([s], g).length > 0),
  );
  const list =
    filter === "offered" && offeredAny
      ? relevant.filter((s) => s.grades.length > 0 || s.isOwn)
      : relevant;

  return (
    <>
      {!offeredAny ? (
        <p className="form-message form-message--success" role="status">
          No subjects chosen yet, so every CAPS subject for a learner's phase is allowed. Once you
          offer a subject, only offered subjects can be chosen.
        </p>
      ) : null}
      <AddOwnSubject institutionId={institutionId} grades={grades} />
      {offeredAny ? (
        <div className="parents-toolbar">
          <FormField id="subjects-filter" label="Show">
            <select
              className="native-select"
              value={filter}
              onChange={(e) => setFilter(e.currentTarget.value as "offered" | "all")}
            >
              <option value="offered">Subjects you offer</option>
              <option value="all">All subjects you could offer</option>
            </select>
          </FormField>
        </div>
      ) : null}
      <ul className="school-list" aria-label="Subjects">
        {list.map((s) => (
          <SubjectRow key={s.code} subject={s} grades={grades} institutionId={institutionId} />
        ))}
      </ul>
    </>
  );
}

function SubjectRow({
  subject,
  grades,
  institutionId,
}: {
  subject: OfferedSubject;
  grades: GradeOption[];
  institutionId: string;
}) {
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<string[]>(subject.grades);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = [...chosen].sort().join() !== [...subject.grades].sort().join();
  const fits = (g: GradeOption) => subject.isOwn || subjectsForGrade([subject], g).length > 0;

  const save = useMutation({
    mutationFn: () => setSubjectOffering(institutionId, subject.code, chosen),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: schoolSubjectsKey(institutionId) });
      await queryClient.invalidateQueries({ queryKey: ["learner-options", institutionId] });
      setMessage({ ok: true, text: "Saved." });
    },
    onError: (e) => setMessage({ ok: false, text: subjectError(e) }),
  });

  return (
    <li className="workspace-panel school-row" aria-label={subject.name}>
      <div className="school-row-main">
        <div>
          <h2>
            {subject.name}{" "}
            {subject.isOwn ? <StatusPill tone="info">Your school's own</StatusPill> : null}
          </h2>
          <p className="people-note">
            {subject.learnerCount} learner{subject.learnerCount === 1 ? "" : "s"} take it
          </p>
        </div>
      </div>
      <fieldset className="subject-grades">
        <legend className="sr-only">Grades offering {subject.name}</legend>
        {grades.filter(fits).map((g) => (
          <label key={g.code}>
            <input
              type="checkbox"
              checked={chosen.includes(g.code)}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                setMessage(null);
                setChosen((c) => (on ? [...c, g.code] : c.filter((x) => x !== g.code)));
              }}
            />
            {g.label}
          </label>
        ))}
      </fieldset>
      {dirty ? (
        <span className="people-confirm">
          <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
            Save {subject.name}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setChosen(subject.grades)}>
            Undo
          </Button>
        </span>
      ) : null}
      {message ? (
        <p
          className={`form-message ${message.ok ? "form-message--success" : "form-message--error"}`}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}
    </li>
  );
}

function AddOwnSubject({
  institutionId,
  grades,
}: {
  institutionId: string;
  grades: GradeOption[];
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: () => addSchoolSubject(institutionId, name, chosen),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: schoolSubjectsKey(institutionId) });
      await queryClient.invalidateQueries({ queryKey: ["learner-options", institutionId] });
      setNotice(`${name.trim()} added.`);
      setName("");
      setChosen([]);
      setOpen(false);
    },
    onError: (e) => setError(subjectError(e)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (name.trim().length < 2 || name.trim().length > 60) {
      setError("Give the subject a name of 2 to 60 characters.");
      return;
    }
    add.mutate();
  }

  return (
    <section className="workspace-panel people-panel" aria-label="Your own subject">
      {notice ? (
        <p className="form-message form-message--success" role="status">
          {notice}
        </p>
      ) : null}
      {!open ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          Add your own subject
        </Button>
      ) : (
        <>
          <SectionHeader eyebrow="NEW" title="Add your own subject" />
          <form className="school-form" onSubmit={submit} noValidate>
            <FormField
              id="own-subject-name"
              label="Subject name"
              error={error ?? undefined}
              required
            >
              <Input value={name} maxLength={60} onChange={(e) => setName(e.currentTarget.value)} />
            </FormField>
            <fieldset className="subject-grades">
              <legend>Offered in</legend>
              {grades.map((g) => (
                <label key={g.code}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(g.code)}
                    onChange={(e) => {
                      const on = e.currentTarget.checked;
                      setChosen((c) => (on ? [...c, g.code] : c.filter((x) => x !== g.code)));
                    }}
                  />
                  {g.label}
                </label>
              ))}
            </fieldset>
            <span className="people-confirm">
              <Button type="submit" disabled={add.isPending}>
                Add subject
              </Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </span>
          </form>
        </>
      )}
    </section>
  );
}
