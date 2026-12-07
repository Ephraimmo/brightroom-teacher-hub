import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { QuestionEditor } from "@/components/assessments/question-bank";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { SchoolSwitcher } from "@/components/school/school-switcher";
import { useCurrentSchool } from "@/components/school/use-current-school";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MAX_QUIZ_QUESTIONS,
  QUIZ_TYPES,
  validateQuizRequest,
  type QuizErrors,
  type QuizType,
} from "@/domain/ai-quiz";
import { aiUnavailableText } from "@/domain/ai-safety";
import {
  answerText,
  bodyFromForm,
  DIFFICULTIES,
  questionTypeLabel,
  type Difficulty,
  type QuestionForm,
} from "@/domain/questions";
import { splitTarget, targetKey } from "@/domain/resources";
import { draftQuizQuestions } from "@/lib/ai";
import { listResourceTargets, listSchoolResources } from "@/lib/resources";

import { AiLabel } from "./ai-label";

type DraftState = "new" | "saved" | "discarded";

/**
 * AI quiz and revision drafts (P10-03). A teacher asks for questions on a
 * topic, or from their notes; the drafts appear here only. Each one is
 * checked and saved into the question bank, or discarded: nothing reaches
 * learners until the teacher puts saved questions into a test.
 */
export function QuizDraftsPage() {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool("teacher");
  return (
    <AppShell
      role="teacher"
      eyebrow="TEACHING WORKSPACE"
      title="AI quiz drafts"
      description="Ask AI for practice or revision questions on a topic or from your notes. They're drafts: check each one, then save it to the question bank or throw it away."
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState icon={Sparkles} title="No school linked to your account yet" />
      ) : (
        <Drafts key={current.institutionId} institutionId={current.institutionId} />
      )}
    </AppShell>
  );
}

function Drafts({ institutionId }: { institutionId: string }) {
  const queryClient = useQueryClient();
  const targets = useQuery({
    queryKey: ["resource-targets", institutionId],
    queryFn: () => listResourceTargets(institutionId),
    retry: false,
  });
  const [target, setTarget] = useState("");
  const [topic, setTopic] = useState("");
  const [resourceId, setResourceId] = useState("");
  const [count, setCount] = useState("5");
  const [types, setTypes] = useState<QuizType[]>(["multiple_choice", "short_answer"]);
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [errors, setErrors] = useState<QuizErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<{ form: QuestionForm; state: DraftState }[]>([]);
  const [label, setLabel] = useState<string | null>(null);
  const [dropped, setDropped] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);

  const list = targets.data ?? [];
  const chosen = list.find((t) => targetKey(t.gradeCode, t.subjectCode) === target) ?? null;
  const split = splitTarget(target);
  const notes = useQuery({
    queryKey: ["quiz-sources", institutionId, target],
    enabled: Boolean(split),
    queryFn: () =>
      listSchoolResources(institutionId, {
        query: "",
        gradeCode: split!.gradeCode,
        subjectCode: split!.subjectCode,
        folderId: null,
        archived: false,
      }),
    retry: false,
  });

  const request = () => ({
    institutionId,
    gradeCode: chosen?.gradeCode ?? "",
    gradeLabel: chosen?.gradeLabel ?? "",
    subjectCode: chosen?.subjectCode ?? "",
    subjectName: chosen?.subjectName ?? "",
    topic,
    resourceId: resourceId || null,
    count: Number(count),
    types,
    difficulty,
  });

  const draft = useMutation({
    mutationFn: draftQuizQuestions,
    onMutate: () => {
      setProblem(null);
      setEditing(null);
    },
    onSuccess: (result) => {
      if (!result.ok) {
        setProblem(aiUnavailableText(result.reason));
        return;
      }
      setDrafts(result.drafts.map((form) => ({ form, state: "new" as const })));
      setLabel(result.label);
      setDropped(result.dropped);
    },
    onError: () => setProblem(aiUnavailableText("unavailable")),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const r = request();
    const found = validateQuizRequest(r);
    setErrors(found);
    if (Object.keys(found).length === 0) draft.mutate(r);
  }

  const setState = (i: number, state: DraftState) =>
    setDrafts((d) => d.map((x, j) => (j === i ? { ...x, state } : x)));

  if (targets.isLoading) return <LoadingState label="Loading what you teach…" rows={2} />;
  if (targets.isError) {
    return <ErrorState title="What you teach didn't load" onRetry={() => void targets.refetch()} />;
  }
  if (list.length === 0) {
    return (
      <EmptyState
        icon={Sparkles}
        title="No subjects to draft for yet"
        description="You can draft questions once you're assigned to teach a class and subject."
      />
    );
  }

  return (
    <>
      <section className="workspace-panel" aria-labelledby="quiz-request-title">
        <SectionHeader
          eyebrow="REQUEST"
          title={<span id="quiz-request-title">What should the questions cover?</span>}
        />
        <form onSubmit={submit} noValidate className="ai-settings-form">
          <FormField id="quiz-target" label="Grade and subject" required error={errors.target}>
            <select
              className="native-select"
              value={target}
              onChange={(e) => {
                setTarget(e.currentTarget.value);
                setResourceId("");
              }}
            >
              <option value="">Choose…</option>
              {list.map((t) => (
                <option
                  key={targetKey(t.gradeCode, t.subjectCode)}
                  value={targetKey(t.gradeCode, t.subjectCode)}
                >
                  {t.gradeLabel} {t.subjectName}
                </option>
              ))}
            </select>
          </FormField>
          <FormField
            id="quiz-topic"
            label="Topic"
            hint="For example: factorising trinomials. Needed unless you choose notes."
            error={errors.topic}
          >
            <Input
              value={topic}
              maxLength={200}
              onChange={(e) => setTopic(e.currentTarget.value)}
            />
          </FormField>
          <FormField
            id="quiz-source"
            label="Work from notes (optional)"
            hint="Your own resources, or ones with a licence recorded in the library. Their teacher notes and description are sent to the AI service."
          >
            <select
              className="native-select"
              value={resourceId}
              disabled={!split || notes.isLoading}
              onChange={(e) => setResourceId(e.currentTarget.value)}
            >
              <option value="">No notes: use the topic</option>
              {(notes.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                  {r.isMine ? " (mine)" : ` (${r.ownerName})`}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id="quiz-count" label="How many questions" error={errors.count}>
            <Input
              inputMode="numeric"
              maxLength={2}
              value={count}
              onChange={(e) => setCount(e.currentTarget.value)}
            />
          </FormField>
          <fieldset className="ai-switches">
            <legend>Question types</legend>
            {QUIZ_TYPES.map((t) => (
              <label
                key={t.value}
                className="resource-archived-toggle"
                htmlFor={`quiz-type-${t.value}`}
              >
                <input
                  id={`quiz-type-${t.value}`}
                  type="checkbox"
                  checked={types.includes(t.value)}
                  onChange={(e) =>
                    setTypes((list) =>
                      e.currentTarget.checked
                        ? [...list, t.value]
                        : list.filter((x) => x !== t.value),
                    )
                  }
                />
                {t.label}
              </label>
            ))}
            {errors.types ? (
              <p className="form-message form-message--error" role="alert">
                {errors.types}
              </p>
            ) : null}
          </fieldset>
          <FormField id="quiz-difficulty" label="Difficulty">
            <select
              className="native-select"
              value={difficulty}
              onChange={(e) => setDifficulty(e.currentTarget.value as Difficulty)}
            >
              {DIFFICULTIES.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </FormField>
          {problem ? (
            <p className="form-message form-message--error" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="timetable-form-actions">
            <Button type="submit" disabled={draft.isPending}>
              <Sparkles aria-hidden="true" />
              {draft.isPending ? "Drafting…" : `Draft up to ${MAX_QUIZ_QUESTIONS} questions`}
            </Button>
          </div>
        </form>
      </section>

      {drafts.length > 0 ? (
        <section className="workspace-panel" aria-labelledby="quiz-drafts-title">
          <SectionHeader
            eyebrow="DRAFTS"
            title={<span id="quiz-drafts-title">Check each draft</span>}
          />
          {label ? <AiLabel text={label} /> : null}
          <p className="resource-meta" role="status">
            {drafts.filter((d) => d.state === "saved").length} saved,{" "}
            {drafts.filter((d) => d.state === "new").length} to check
            {dropped
              ? `. ${dropped} unusable draft${dropped === 1 ? " was" : "s were"} left out`
              : ""}
            . These drafts are only on this page: leaving it throws away any you haven't saved.
          </p>
          <ol className="extraction-list">
            {drafts.map((d, i) => (
              <li key={i}>
                {editing === i ? (
                  <QuestionEditor
                    institutionId={institutionId}
                    targets={list}
                    id={null}
                    initial={d.form}
                    onDone={async () => {
                      setEditing(null);
                      setState(i, "saved");
                      await queryClient.invalidateQueries({ queryKey: ["questions"] });
                    }}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <article
                    className="extraction-item"
                    data-review={d.state === "discarded" ? "rejected" : undefined}
                  >
                    <header className="extraction-item-head">
                      <strong>Draft {i + 1}</strong>
                      <span>{questionTypeLabel(d.form.type)}</span>
                      <span>({d.form.marks})</span>
                      <StatusPill
                        tone={
                          d.state === "saved"
                            ? "success"
                            : d.state === "discarded"
                              ? "neutral"
                              : "info"
                        }
                      >
                        {d.state === "saved"
                          ? "Saved to the question bank"
                          : d.state === "discarded"
                            ? "Discarded"
                            : "Not checked"}
                      </StatusPill>
                    </header>
                    <p className="extraction-text">{d.form.prompt}</p>
                    {d.form.type === "multiple_choice" ? (
                      <ul className="quiz-options">
                        {d.form.options.map((o, j) => (
                          <li key={j}>
                            {o.text}
                            {o.correct ? <strong> (correct)</strong> : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="resource-meta">
                        Answer: {answerText(d.form.type, bodyFromForm(d.form)) || "—"}
                      </p>
                    )}
                    {d.state === "new" ? (
                      <div className="resource-actions">
                        <Button size="sm" onClick={() => setEditing(i)}>
                          Check and save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setState(i, "discarded")}>
                          Discard
                        </Button>
                      </div>
                    ) : d.state === "discarded" ? (
                      <div className="resource-actions">
                        <Button size="sm" variant="ghost" onClick={() => setState(i, "new")}>
                          Undo
                        </Button>
                      </div>
                    ) : null}
                  </article>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </>
  );
}
