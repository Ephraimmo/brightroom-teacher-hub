import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { SchoolSwitcher } from "@/components/school/school-switcher";
import { useCurrentSchool } from "@/components/school/use-current-school";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ASSESSMENT_KINDS,
  assessmentError,
  assessmentKindLabel,
  EMPTY_ASSESSMENT,
  formatDuration,
  publishProblems,
  validateAssessment,
  withDefaults,
  type AssessmentErrors,
  type AssessmentForm,
  type AssessmentKind,
} from "@/domain/assessments";
import { SittingsPanel } from "@/components/assessments/sittings-panel";
import { questionTypeLabel } from "@/domain/questions";
import type { ResourceTarget } from "@/domain/resources";
import {
  assessmentsKey,
  listAssessments,
  publishAssessment,
  saveAssessment,
  setAssessmentQuestions,
  setAssessmentStatus,
  type Assessment,
} from "@/lib/assessments";
import { EMPTY_QUESTION_FILTER, listQuestions } from "@/lib/questions";
import { listResourceTargets } from "@/lib/resources";

type Area = "teacher" | "school_admin";

/** Tests and exams (P8-02), for teachers and school admins. */
export function AssessmentsPage({ area }: { area: Area }) {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool(area);
  return (
    <AppShell
      role={area}
      eyebrow="ASSESSMENT"
      title="Tests & exams"
      description="Build an assessment from the question bank, check it, then publish a fixed version."
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState icon={ClipboardCheck} title="No school linked to your account yet" />
      ) : (
        <Assessments key={current.institutionId} institutionId={current.institutionId} />
      )}
    </AppShell>
  );
}

const STATUS_TONE = { draft: "info", published: "success", archived: "neutral" } as const;
const STATUS_LABEL = { draft: "Draft", published: "Published", archived: "Archived" } as const;

function formOf(a: Assessment): AssessmentForm {
  return {
    gradeCode: a.gradeCode,
    subjectCode: a.subjectCode,
    kind: a.kind,
    title: a.title,
    instructions: a.instructions,
    duration: String(a.durationMinutes),
    rules: withDefaults(a.rules),
  };
}

function Assessments({ institutionId }: { institutionId: string }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ id: string | null; form: AssessmentForm } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [scheduleId, setScheduleId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const targets = useQuery({
    queryKey: ["resource-targets", institutionId],
    queryFn: () => listResourceTargets(institutionId),
    retry: false,
  });
  const list = useQuery({
    queryKey: assessmentsKey(institutionId),
    queryFn: () => listAssessments(institutionId),
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: assessmentsKey(institutionId) });

  const status = useMutation({
    mutationFn: ({ a, to }: { a: Assessment; to: "draft" | "archived" }) =>
      setAssessmentStatus(a.id, to),
    onSuccess: async (_r, { to }) => {
      setNotice(to === "draft" ? "Reopened as a draft." : "Archived.");
      await refresh();
    },
    onError: (e) => setNotice(assessmentError(e).message),
  });
  const publish = useMutation({
    mutationFn: (a: Assessment) => publishAssessment(a.id),
    onSuccess: async (version) => {
      setNotice(`Published as version ${version}.`);
      await refresh();
    },
    onError: (e) => setNotice(assessmentError(e).message),
  });

  const all = (list.data ?? []).filter((a) => showArchived === (a.status === "archived"));
  const open = (list.data ?? []).find((a) => a.id === openId) ?? null;
  const scheduled = (list.data ?? []).find((a) => a.id === scheduleId) ?? null;

  return (
    <>
      {notice ? (
        <p className="form-message form-message--success" role="status">
          {notice}
        </p>
      ) : null}
      {editing ? (
        <section className="workspace-panel people-panel" aria-label="Assessment settings">
          <SectionHeader
            eyebrow="SETTINGS"
            title={editing.id ? "Edit assessment" : "New assessment"}
          />
          <AssessmentEditor
            institutionId={institutionId}
            targets={targets.data ?? []}
            id={editing.id}
            initial={editing.form}
            locked={Boolean(
              editing.id && (list.data ?? []).find((a) => a.id === editing.id)?.questionCount,
            )}
            onDone={async (id, message) => {
              setEditing(null);
              setNotice(message);
              setOpenId(id);
              await refresh();
            }}
            onCancel={() => setEditing(null)}
          />
        </section>
      ) : (
        <div className="parents-toolbar">
          <Button
            disabled={(targets.data ?? []).length === 0}
            onClick={() => {
              setNotice(null);
              setEditing({ id: null, form: EMPTY_ASSESSMENT });
            }}
          >
            New assessment
          </Button>
          <label className="learners-withdrawn-toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.currentTarget.checked)}
            />
            Archived
          </label>
        </div>
      )}

      {scheduled && !editing ? (
        <SittingsPanel
          key={scheduled.id}
          assessment={scheduled}
          onClose={() => setScheduleId(null)}
        />
      ) : null}

      {open && open.status === "draft" && open.canManage && !editing ? (
        <QuestionPicker
          key={`${open.id}-${open.questions.map((q) => q.id).join()}`}
          institutionId={institutionId}
          assessment={open}
          onSaved={async () => {
            setNotice("Questions saved.");
            await refresh();
          }}
          onClose={() => setOpenId(null)}
        />
      ) : null}

      {list.isLoading ? (
        <LoadingState label="Loading assessments…" rows={3} />
      ) : list.isError ? (
        <ErrorState
          title="Assessments didn't load"
          description={assessmentError(list.error).message}
          onRetry={() => void list.refetch()}
        />
      ) : all.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title={showArchived ? "Nothing archived" : "No assessments yet"}
          description={
            showArchived ? undefined : "Create one, then add questions from the question bank."
          }
        />
      ) : (
        <ul className="school-list" aria-label="Assessments">
          {all.map((a) => {
            const problems = publishProblems(a);
            return (
              <li key={a.id} className="workspace-panel school-row" aria-label={a.title}>
                <div className="school-row-main">
                  <div>
                    <h2>{a.title}</h2>
                    <p className="people-note">
                      {assessmentKindLabel(a.kind)} · {a.gradeLabel} · {a.subjectName} ·{" "}
                      {formatDuration(a.durationMinutes)} · {a.questionCount} question
                      {a.questionCount === 1 ? "" : "s"} · {a.totalMarks} marks
                      {a.author ? ` · by ${a.author}` : ""}
                    </p>
                    {a.version > 0 ? (
                      <p className="people-note">
                        Version {a.version}
                        {a.status === "draft"
                          ? " published before; this draft becomes the next"
                          : ""}
                      </p>
                    ) : null}
                    {a.status === "draft" && a.canManage && problems.length > 0 ? (
                      <p className="people-note">Before publishing: {problems.join(" ")}</p>
                    ) : null}
                  </div>
                  <StatusPill tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</StatusPill>
                  {a.canManage ? (
                    <span className="people-confirm">
                      {a.status === "draft" ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setNotice(null);
                              setEditing({ id: a.id, form: formOf(a) });
                            }}
                          >
                            Settings
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setNotice(null);
                              setOpenId(a.id);
                            }}
                          >
                            Questions
                          </Button>
                          <Button
                            size="sm"
                            disabled={problems.length > 0 || publish.isPending}
                            onClick={() => publish.mutate(a)}
                          >
                            Publish
                          </Button>
                        </>
                      ) : (
                        <>
                          {a.status === "published" ? (
                            <Button
                              size="sm"
                              onClick={() => {
                                setNotice(null);
                                setScheduleId(a.id);
                              }}
                            >
                              Schedule
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => status.mutate({ a, to: "draft" })}
                          >
                            {a.status === "archived" ? "Restore as draft" : "Reopen as draft"}
                          </Button>
                        </>
                      )}
                      {a.status !== "archived" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => status.mutate({ a, to: "archived" })}
                        >
                          Archive
                        </Button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function AssessmentEditor({
  institutionId,
  targets,
  id,
  initial,
  locked,
  onDone,
  onCancel,
}: {
  institutionId: string;
  targets: ResourceTarget[];
  id: string | null;
  initial: AssessmentForm;
  /** It has questions, so grade and subject stay fixed. */
  locked: boolean;
  onDone: (id: string, message: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<AssessmentForm>(initial);
  const [errors, setErrors] = useState<AssessmentErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const set = <K extends keyof AssessmentForm>(k: K, v: AssessmentForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const rule = <K extends keyof AssessmentForm["rules"]>(k: K, v: AssessmentForm["rules"][K]) =>
    setForm((f) => ({ ...f, rules: { ...f.rules, [k]: v } }));

  const save = useMutation({
    mutationFn: () => saveAssessment(institutionId, id, form),
    onSuccess: (newId) =>
      onDone(newId, id ? "Settings saved." : "Assessment created. Now add questions."),
    onError: (e) => {
      const { field, message } = assessmentError(e);
      if (field) setErrors({ [field]: message });
      else setFailure(message);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const problems = validateAssessment(form);
    setErrors(problems);
    if (Object.keys(problems).length === 0) save.mutate();
  }

  const targetKey = form.gradeCode ? `${form.gradeCode}|${form.subjectCode}` : "";

  return (
    <form className="learner-form" onSubmit={submit} noValidate>
      <div className="school-form">
        <FormField id="assessment-title" label="Title" error={errors.title} required>
          <Input
            value={form.title}
            maxLength={150}
            onChange={(e) => set("title", e.currentTarget.value)}
          />
        </FormField>
        <FormField
          id="assessment-target"
          label="Grade and subject"
          error={errors.target}
          hint={locked ? "Fixed while it has questions" : undefined}
          required
        >
          <select
            className="native-select"
            value={targetKey}
            disabled={locked}
            onChange={(e) => {
              const [gradeCode = "", subjectCode = ""] = e.currentTarget.value.split("|");
              setForm((f) => ({ ...f, gradeCode, subjectCode }));
            }}
          >
            <option value="">Choose…</option>
            {targets.map((t) => (
              <option
                key={`${t.gradeCode}|${t.subjectCode}`}
                value={`${t.gradeCode}|${t.subjectCode}`}
              >
                {t.gradeLabel} · {t.subjectName}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="assessment-kind" label="Kind">
          <select
            className="native-select"
            value={form.kind}
            onChange={(e) => set("kind", e.currentTarget.value as AssessmentKind)}
          >
            {ASSESSMENT_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          id="assessment-duration"
          label="Duration (minutes)"
          error={errors.duration}
          required
        >
          <Input
            inputMode="numeric"
            value={form.duration}
            onChange={(e) => set("duration", e.currentTarget.value)}
          />
        </FormField>
      </div>
      <FormField
        id="assessment-instructions"
        label="Instructions for learners"
        hint="Needed before publishing"
        error={errors.instructions}
      >
        <Textarea
          rows={4}
          value={form.instructions}
          maxLength={5000}
          onChange={(e) => set("instructions", e.currentTarget.value)}
        />
      </FormField>
      <fieldset className="learner-form-section">
        <legend>Rules</legend>
        <label className="learners-withdrawn-toggle">
          <input
            type="checkbox"
            checked={form.rules.allow_back}
            onChange={(e) => rule("allow_back", e.currentTarget.checked)}
          />
          Learners may go back to earlier questions
        </label>
        <label className="learners-withdrawn-toggle">
          <input
            type="checkbox"
            checked={form.rules.shuffle_questions}
            onChange={(e) => rule("shuffle_questions", e.currentTarget.checked)}
          />
          Shuffle the question order for each learner
        </label>
        <label className="learners-withdrawn-toggle">
          <input
            type="checkbox"
            checked={form.rules.shuffle_options}
            onChange={(e) => rule("shuffle_options", e.currentTarget.checked)}
          />
          Shuffle multiple-choice options
        </label>
        <FormField id="assessment-release" label="Marks reach learners">
          <select
            className="native-select"
            value={form.rules.release}
            onChange={(e) => rule("release", e.currentTarget.value as "manual" | "on_submit")}
          >
            <option value="manual">When I release them</option>
            <option value="on_submit">As soon as they hand in (auto-marked questions only)</option>
          </select>
        </FormField>
      </fieldset>
      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {failure}
        </p>
      ) : null}
      <span className="people-confirm">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : id ? "Save settings" : "Create"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

interface Picked {
  /** The bank question id. */
  id: string;
  prompt: string;
  type: string;
  marks: number;
}

function QuestionPicker({
  institutionId,
  assessment,
  onSaved,
  onClose,
}: {
  institutionId: string;
  assessment: Assessment;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Picked[]>(
    assessment.questions
      .filter((q) => q.sourceQuestionId)
      .map((q) => ({ id: q.sourceQuestionId!, prompt: q.prompt, type: q.type, marks: q.marks })),
  );
  const [failure, setFailure] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const bank = useQuery({
    queryKey: ["questions", institutionId, "pick", assessment.gradeCode, assessment.subjectCode],
    queryFn: () =>
      listQuestions(institutionId, {
        ...EMPTY_QUESTION_FILTER,
        gradeCode: assessment.gradeCode,
        subjectCode: assessment.subjectCode,
      }),
    retry: false,
  });
  const save = useMutation({
    mutationFn: () =>
      setAssessmentQuestions(
        assessment.id,
        picked.map((p) => p.id),
      ),
    onSuccess: () => onSaved(),
    onError: (e) => setFailure(assessmentError(e).message),
  });
  const move = (i: number, by: -1 | 1) =>
    setPicked((list) => {
      const next = [...list];
      const [item] = next.splice(i, 1);
      next.splice(i + by, 0, item!);
      return next;
    });
  const words = search.trim().toLowerCase();
  const available = (bank.data ?? []).filter(
    (q) =>
      !picked.some((p) => p.id === q.id) &&
      (!words || `${q.prompt} ${q.topic}`.toLowerCase().includes(words)),
  );
  const total = picked.reduce((n, p) => n + p.marks, 0);

  return (
    <section className="workspace-panel people-panel" aria-label="Assessment questions">
      <SectionHeader eyebrow="QUESTIONS" title={assessment.title} />
      <p className="people-note">
        {picked.length} question{picked.length === 1 ? "" : "s"} · {total} marks
      </p>
      {picked.length === 0 ? (
        <p className="people-note">No questions yet. Add some from the bank below.</p>
      ) : (
        <ol className="assessment-picked" aria-label="Chosen questions">
          {picked.map((p, i) => (
            <li key={p.id} className="assessment-picked-row">
              <span>
                {p.prompt}{" "}
                <span className="people-note">
                  ({questionTypeLabel(p.type)}, {p.marks} mark{p.marks === 1 ? "" : "s"})
                </span>
              </span>
              <span className="people-confirm">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move question ${i + 1} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move question ${i + 1} down`}
                  disabled={i === picked.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPicked((list) => list.filter((x) => x.id !== p.id))}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
        </ol>
      )}

      <h3 className="assessment-bank-heading">
        From the bank ({assessment.gradeLabel} · {assessment.subjectName})
      </h3>
      <FormField id="assessment-bank-search" label="Search the bank">
        <Input type="search" value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
      </FormField>
      {bank.isLoading ? (
        <LoadingState label="Loading the bank…" rows={2} />
      ) : bank.isError ? (
        <ErrorState title="The bank didn't load" onRetry={() => void bank.refetch()} />
      ) : available.length === 0 ? (
        <p className="people-note">
          No more questions for this grade and subject. Add some in the question bank.
        </p>
      ) : (
        <ul className="assessment-picked" aria-label="Bank questions">
          {available.map((q) => (
            <li key={q.id} className="assessment-picked-row">
              <span>
                {q.prompt}{" "}
                <span className="people-note">
                  ({questionTypeLabel(q.type)}
                  {q.topic ? `, ${q.topic}` : ""}, {q.marks} mark{q.marks === 1 ? "" : "s"})
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setPicked((list) => [
                    ...list,
                    { id: q.id, prompt: q.prompt, type: q.type, marks: q.marks },
                  ])
                }
              >
                Add
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {failure}
        </p>
      ) : null}
      <span className="people-confirm">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save questions"}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </span>
    </section>
  );
}
