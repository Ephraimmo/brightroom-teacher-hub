import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Library } from "lucide-react";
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
  answerText,
  DIFFICULTIES,
  difficultyLabel,
  EMPTY_QUESTION,
  formFromQuestion,
  QUESTION_TYPES,
  questionError,
  questionTypeLabel,
  validateQuestion,
  type Difficulty,
  type QuestionErrors,
  type QuestionForm,
  type QuestionType,
} from "@/domain/questions";
import {
  EMPTY_QUESTION_FILTER,
  listQuestions,
  saveQuestion,
  setQuestionArchived,
  type Question,
  type QuestionFilter,
} from "@/lib/questions";
import type { ResourceTarget } from "@/domain/resources";
import { listResourceTargets } from "@/lib/resources";

type Area = "teacher" | "school_admin";

/** The school's question bank (P8-01), for teachers and school admins. */
export function QuestionBankPage({ area }: { area: Area }) {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool(
    area === "teacher" ? "teacher" : "school_admin",
  );
  return (
    <AppShell
      role={area}
      eyebrow="ASSESSMENT"
      title="Question bank"
      description="Reusable questions by grade, subject, topic and difficulty. Learners never see this."
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState icon={Library} title="No school linked to your account yet" />
      ) : (
        <Bank key={current.institutionId} institutionId={current.institutionId} />
      )}
    </AppShell>
  );
}

const unique = <T,>(items: T[], key: (item: T) => string) => [
  ...new Map(items.map((i) => [key(i), i])).values(),
];

function Bank({ institutionId }: { institutionId: string }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<QuestionFilter>(EMPTY_QUESTION_FILTER);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ id: string | null; form: QuestionForm } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const targets = useQuery({
    queryKey: ["resource-targets", institutionId],
    queryFn: () => listResourceTargets(institutionId),
    retry: false,
  });
  const questions = useQuery({
    queryKey: ["questions", institutionId, filter],
    queryFn: () => listQuestions(institutionId, filter),
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["questions", institutionId] });

  const archive = useMutation({
    mutationFn: (q: Question) => setQuestionArchived(q.id, !q.archived),
    onSuccess: async (_r, q) => {
      setNotice(q.archived ? "Question restored." : "Question archived.");
      await refresh();
    },
    onError: (e) => setNotice(questionError(e).message),
  });

  const all = targets.data ?? [];
  const set = <K extends keyof QuestionFilter>(k: K, v: QuestionFilter[K]) =>
    setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      {notice ? (
        <p className="form-message form-message--success" role="status">
          {notice}
        </p>
      ) : null}
      {editing ? (
        <section className="workspace-panel people-panel" aria-label="Question editor">
          <SectionHeader eyebrow="QUESTION" title={editing.id ? "Edit question" : "New question"} />
          <QuestionEditor
            key={editing.id ?? "new"}
            institutionId={institutionId}
            targets={all}
            id={editing.id}
            initial={editing.form}
            onDone={async (message) => {
              setEditing(null);
              setNotice(message);
              await refresh();
            }}
            onCancel={() => setEditing(null)}
          />
        </section>
      ) : (
        <div className="parents-toolbar">
          <Button
            disabled={all.length === 0}
            onClick={() => {
              setNotice(null);
              setEditing({ id: null, form: EMPTY_QUESTION });
            }}
          >
            New question
          </Button>
        </div>
      )}

      <form
        className="parents-toolbar"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          set("query", search);
        }}
      >
        <FormField id="q-search" label="Search">
          <Input
            type="search"
            value={search}
            placeholder="Words in the question or topic"
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </FormField>
        <FormField id="q-grade" label="Grade">
          <select
            className="native-select"
            value={filter.gradeCode}
            onChange={(e) => set("gradeCode", e.currentTarget.value)}
          >
            <option value="">All</option>
            {unique(all, (t) => t.gradeCode).map((t) => (
              <option key={t.gradeCode} value={t.gradeCode}>
                {t.gradeLabel}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="q-subject" label="Subject">
          <select
            className="native-select"
            value={filter.subjectCode}
            onChange={(e) => set("subjectCode", e.currentTarget.value)}
          >
            <option value="">All</option>
            {unique(all, (t) => t.subjectCode).map((t) => (
              <option key={t.subjectCode} value={t.subjectCode}>
                {t.subjectName}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="q-difficulty" label="Difficulty">
          <select
            className="native-select"
            value={filter.difficulty}
            onChange={(e) => set("difficulty", e.currentTarget.value as Difficulty | "")}
          >
            <option value="">All</option>
            {DIFFICULTIES.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="q-type" label="Type">
          <select
            className="native-select"
            value={filter.type}
            onChange={(e) => set("type", e.currentTarget.value as QuestionType | "")}
          >
            <option value="">All</option>
            {QUESTION_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </FormField>
        <label className="learners-withdrawn-toggle">
          <input
            type="checkbox"
            checked={filter.archived}
            onChange={(e) => set("archived", e.currentTarget.checked)}
          />
          Archived
        </label>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {questions.isLoading ? (
        <LoadingState label="Loading questions…" rows={3} />
      ) : questions.isError ? (
        <ErrorState
          title="Questions didn't load"
          description={questionError(questions.error).message}
          onRetry={() => void questions.refetch()}
        />
      ) : (questions.data ?? []).length === 0 ? (
        <EmptyState
          icon={Library}
          title="No questions found"
          description="Add a question, or change the filters."
        />
      ) : (
        <ul className="school-list" aria-label="Questions">
          {(questions.data ?? []).map((q) => (
            <li key={q.id} className="workspace-panel school-row" aria-label={q.prompt}>
              <div className="school-row-main">
                <div>
                  <h2 className="question-prompt">{q.prompt}</h2>
                  <p className="people-note">
                    {q.gradeLabel} · {q.subjectName}
                    {q.topic ? ` · ${q.topic}` : ""} · {questionTypeLabel(q.type)} · {q.marks} mark
                    {q.marks === 1 ? "" : "s"}
                    {q.author ? ` · by ${q.author}` : ""}
                  </p>
                  <p className="people-note">Answer: {answerText(q.type, q.body)}</p>
                </div>
                <StatusPill
                  tone={
                    q.difficulty === "easy"
                      ? "success"
                      : q.difficulty === "hard"
                        ? "warning"
                        : "info"
                  }
                >
                  {difficultyLabel(q.difficulty)}
                </StatusPill>
                <span className="people-confirm">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setNotice(null);
                      setEditing({ id: null, form: formFromQuestion(q) });
                    }}
                  >
                    Copy
                  </Button>
                  {q.canEdit ? (
                    <>
                      {!q.archived ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setNotice(null);
                            setEditing({ id: q.id, form: formFromQuestion(q) });
                          }}
                        >
                          Edit
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" onClick={() => archive.mutate(q)}>
                        {q.archived ? "Restore" : "Archive"}
                      </Button>
                    </>
                  ) : null}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function QuestionEditor({
  institutionId,
  targets,
  id,
  initial,
  onDone,
  onCancel,
}: {
  institutionId: string;
  targets: ResourceTarget[];
  id: string | null;
  initial: QuestionForm;
  onDone: (message: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<QuestionForm>(initial);
  const [errors, setErrors] = useState<QuestionErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const set = <K extends keyof QuestionForm>(k: K, v: QuestionForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const choice = form.type === "multiple_choice" || form.type === "multiple_select";

  const save = useMutation({
    mutationFn: () => saveQuestion(institutionId, id, form),
    onSuccess: () => onDone(id ? "Question saved." : "Question added."),
    onError: (e) => {
      const { field, message } = questionError(e);
      if (field) setErrors({ [field]: message });
      else setFailure(message);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const problems = validateQuestion(form);
    setErrors(problems);
    if (Object.keys(problems).length === 0) save.mutate();
  }

  function setOption(index: number, text: string | null, correct: boolean | null) {
    set(
      "options",
      form.options.map((o, i) => {
        if (i === index) {
          return { text: text ?? o.text, correct: correct ?? o.correct };
        }
        // Single choice: choosing one clears the others.
        return correct && form.type === "multiple_choice" ? { ...o, correct: false } : o;
      }),
    );
  }

  const targetKey = form.gradeCode ? `${form.gradeCode}|${form.subjectCode}` : "";

  return (
    <form className="learner-form" onSubmit={submit} noValidate>
      <div className="school-form">
        <FormField id="question-target" label="Grade and subject" error={errors.target} required>
          <select
            className="native-select"
            value={targetKey}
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
        <FormField id="question-topic" label="Topic" hint="Optional" error={errors.topic}>
          <Input
            value={form.topic}
            maxLength={100}
            onChange={(e) => set("topic", e.currentTarget.value)}
          />
        </FormField>
        <FormField id="question-type" label="Type">
          <select
            className="native-select"
            value={form.type}
            onChange={(e) => {
              const type = e.currentTarget.value as QuestionType;
              setForm((f) => {
                // Going back to single choice keeps only the first correct option.
                const first = f.options.findIndex((o) => o.correct);
                return {
                  ...f,
                  type,
                  options:
                    type === "multiple_choice"
                      ? f.options.map((o, i) => ({ ...o, correct: i === Math.max(first, 0) }))
                      : f.options,
                };
              });
            }}
          >
            {QUESTION_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="question-difficulty" label="Difficulty">
          <select
            className="native-select"
            value={form.difficulty}
            onChange={(e) => set("difficulty", e.currentTarget.value as Difficulty)}
          >
            {DIFFICULTIES.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="question-marks" label="Marks" error={errors.marks} required>
          <Input
            inputMode="numeric"
            value={form.marks}
            onChange={(e) => set("marks", e.currentTarget.value)}
          />
        </FormField>
      </div>
      <FormField id="question-prompt" label="Question" error={errors.prompt} required>
        <Textarea
          rows={3}
          value={form.prompt}
          maxLength={4000}
          onChange={(e) => set("prompt", e.currentTarget.value)}
        />
      </FormField>

      <fieldset className="learner-form-section">
        <legend>Answer</legend>
        {choice ? (
          <>
            {form.options.map((o, i) => (
              <div key={i} className="question-option">
                <input
                  type={form.type === "multiple_choice" ? "radio" : "checkbox"}
                  name="question-correct"
                  aria-label={`Option ${i + 1} is correct`}
                  checked={o.correct}
                  onChange={(e) => setOption(i, null, e.currentTarget.checked)}
                />
                <Input
                  aria-label={`Option ${i + 1}`}
                  value={o.text}
                  maxLength={500}
                  onChange={(e) => setOption(i, e.currentTarget.value, null)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={form.options.length <= 2}
                  onClick={() =>
                    set(
                      "options",
                      form.options.filter((_, j) => j !== i),
                    )
                  }
                >
                  Remove
                </Button>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={form.options.length >= 8}
              onClick={() => set("options", [...form.options, { text: "", correct: false }])}
            >
              Add an option
            </Button>
          </>
        ) : form.type === "true_false" ? (
          <FormField id="question-answer" label="The statement is">
            <select
              className="native-select"
              value={form.answer ? "true" : "false"}
              onChange={(e) => set("answer", e.currentTarget.value === "true")}
            >
              <option value="true">True</option>
              <option value="false">False</option>
            </select>
          </FormField>
        ) : form.type === "short_answer" ? (
          <FormField
            id="question-accepted"
            label="Accepted answers"
            hint="One per line. Capital letters and extra spaces don't matter."
          >
            <Textarea
              rows={3}
              value={form.accepted}
              onChange={(e) => set("accepted", e.currentTarget.value)}
            />
          </FormField>
        ) : form.type === "numeric" ? (
          <div className="school-form">
            <FormField id="question-value" label="Correct number">
              <Input
                inputMode="decimal"
                value={form.value}
                onChange={(e) => set("value", e.currentTarget.value)}
              />
            </FormField>
            <FormField id="question-tolerance" label="Allowed difference">
              <Input
                inputMode="decimal"
                value={form.tolerance}
                onChange={(e) => set("tolerance", e.currentTarget.value)}
              />
            </FormField>
          </div>
        ) : (
          <FormField id="question-guide" label="Marking guide" hint="Optional, for markers only">
            <Textarea
              rows={4}
              value={form.guide}
              maxLength={5000}
              onChange={(e) => set("guide", e.currentTarget.value)}
            />
          </FormField>
        )}
        {errors.body ? <p className="form-error">{errors.body}</p> : null}
      </fieldset>
      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {failure}
        </p>
      ) : null}
      <span className="people-confirm">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save question"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </form>
  );
}
