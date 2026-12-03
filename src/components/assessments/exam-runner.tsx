import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ClipboardCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { whenText } from "@/domain/assignments";
import { formatDuration } from "@/domain/assessments";
import {
  clockSkew,
  countdown,
  emptyAnswer,
  examError,
  isAnswered,
  remainingMs,
  type ExamAnswer,
  type ExamPaper,
  type PaperQuestion,
} from "@/domain/exams";
import { ACCESS_LABEL } from "@/domain/sittings";
import { attemptPaper, paperKey, saveAnswers, startAttempt, submitAttempt } from "@/lib/exams";
import { listMySittings, MY_SITTINGS_KEY } from "@/lib/sittings";

/** One test or exam, from instructions to hand-in (P8-04). */
export function ExamPage({ sittingId }: { sittingId: string }) {
  const queryClient = useQueryClient();
  const sittings = useQuery({ queryKey: MY_SITTINGS_KEY, queryFn: listMySittings, retry: false });
  const sitting = (sittings.data ?? []).find((s) => s.id === sittingId);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: () => startAttempt(sittingId),
    onSuccess: async (id) => {
      setAttemptId(id);
      await queryClient.invalidateQueries({ queryKey: MY_SITTINGS_KEY });
    },
  });
  const activeId = attemptId ?? sitting?.attemptId ?? null;

  return (
    <AppShell
      role="learner"
      eyebrow="TESTS & EXAMS"
      title={sitting?.title ?? "Test"}
      description={sitting ? `${sitting.subjectName} · ${sitting.totalMarks} marks` : ""}
    >
      <p>
        <Link to="/learn/exams" className="text-link">
          ← All tests and exams
        </Link>
      </p>
      {sittings.isLoading ? (
        <LoadingState label="Loading…" rows={2} />
      ) : sittings.isError ? (
        <ErrorState title="This test didn't load" onRetry={() => void sittings.refetch()} />
      ) : !sitting ? (
        <EmptyState icon={ClipboardCheck} title="This test isn't scheduled for you" />
      ) : activeId ? (
        <ExamRunner attemptId={activeId} />
      ) : (
        <section className="workspace-panel people-panel" aria-label="Before you start">
          <h2>Before you start</h2>
          <p className="exam-instructions">{sitting.instructions}</p>
          <ul className="exam-facts">
            <li>
              Time: <strong>{formatDuration(sitting.durationMinutes)}</strong> once you start, but
              it ends when the test closes at {whenText(sitting.closesAt)}.
            </li>
            <li>
              {sitting.questionCount} questions, {sitting.totalMarks} marks.
            </li>
            <li>
              Your answers save as you go. If you lose connection, keep going and reopen this page.
            </li>
          </ul>
          {sitting.access === "open" ? (
            <Button disabled={start.isPending} onClick={() => start.mutate()}>
              {start.isPending ? "Starting…" : "Start now"}
            </Button>
          ) : (
            <p className="form-message form-message--error">{ACCESS_LABEL[sitting.access]}</p>
          )}
          {start.isError ? (
            <p className="form-message form-message--error" role="alert">
              {examError(start.error)}
            </p>
          ) : null}
        </section>
      )}
    </AppShell>
  );
}

type SaveState = "saved" | "saving" | "unsaved" | "failed";

function ExamRunner({ attemptId }: { attemptId: string }) {
  const queryClient = useQueryClient();
  const paper = useQuery({
    queryKey: paperKey(attemptId),
    queryFn: async () => ({ paper: await attemptPaper(attemptId), readAt: Date.now() }),
    retry: 2,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  if (paper.isLoading) return <LoadingState label="Opening your paper…" rows={3} />;
  if (paper.isError || !paper.data) {
    return (
      <ErrorState
        title="Your paper didn't open"
        description={examError(paper.error)}
        onRetry={() => void paper.refetch()}
      />
    );
  }
  if (paper.data.paper.attempt.submittedAt) {
    return <HandedIn at={paper.data.paper.attempt.submittedAt} />;
  }
  return (
    <Runner
      paper={paper.data.paper}
      skew={clockSkew(paper.data.paper.attempt.serverNow, paper.data.readAt)}
      onSubmitted={async () => {
        await queryClient.invalidateQueries({ queryKey: paperKey(attemptId) });
        await queryClient.invalidateQueries({ queryKey: MY_SITTINGS_KEY });
      }}
    />
  );
}

function HandedIn({ at }: { at: string }) {
  return (
    <section className="workspace-panel people-panel" aria-label="Handed in" role="status">
      <h2>Handed in</h2>
      <p>We received your answers at {whenText(at)}. Your teacher will release your marks.</p>
    </section>
  );
}

function Runner({
  paper,
  skew,
  onSubmitted,
}: {
  paper: ExamPaper;
  skew: number;
  onSubmitted: () => Promise<void>;
}) {
  const { attempt, questions } = paper;
  const [answers, setAnswers] = useState<Record<string, ExamAnswer>>(paper.answers);
  const [index, setIndex] = useState(0);
  const [furthest, setFurthest] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [left, setLeft] = useState(() => remainingMs(attempt.deadlineAt, skew));
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const dirty = useRef(new Set<string>());
  const latest = useRef(answers);
  latest.current = answers;

  const flush = useCallback(async () => {
    if (dirty.current.size === 0) return true;
    const ids = [...dirty.current];
    dirty.current.clear();
    setSaveState("saving");
    try {
      const at = await saveAnswers(
        attempt.id,
        Object.fromEntries(ids.map((id) => [id, latest.current[id]!])),
      );
      setSavedAt(at);
      setSaveState(dirty.current.size ? "unsaved" : "saved");
      return true;
    } catch (e) {
      ids.forEach((id) => dirty.current.add(id));
      setSaveState("failed");
      setFailure(examError(e));
      return false;
    }
  }, [attempt.id]);

  // Autosave a moment after the last change, and keep retrying failures.
  useEffect(() => {
    if (saveState !== "unsaved" && saveState !== "failed") return;
    const t = setTimeout(() => void flush(), saveState === "failed" ? 5000 : 1200);
    return () => clearTimeout(t);
  }, [saveState, answers, flush]);

  const submit = useMutation({
    mutationFn: async () => {
      await flush();
      return submitAttempt(attempt.id);
    },
    onSuccess: () => onSubmitted(),
    onError: (e) => setFailure(examError(e)),
  });

  // The clock, from the server's deadline. At zero, save and hand in.
  useEffect(() => {
    const t = setInterval(() => setLeft(remainingMs(attempt.deadlineAt, skew)), 1000);
    return () => clearInterval(t);
  }, [attempt.deadlineAt, skew]);
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (left === 0 && !autoSubmitted.current) {
      autoSubmitted.current = true;
      submit.mutate();
    }
  }, [left, submit]);

  function answer(id: string, value: ExamAnswer) {
    setAnswers((a) => ({ ...a, [id]: value }));
    dirty.current.add(id);
    setSaveState("unsaved");
  }

  function go(to: number) {
    if (to < 0 || to >= questions.length) return;
    if (!attempt.allowBack && to < furthest) return;
    setIndex(to);
    setFurthest((f) => Math.max(f, to));
    setConfirming(false);
  }

  const q = questions[index];
  const answered = questions.filter((x) => isAnswered(answers[x.id])).length;
  const unanswered = questions.length - answered;
  const lowTime = left < 5 * 60_000;

  return (
    <div className="exam">
      <div className="exam-bar" role="region" aria-label="Test progress">
        <span className={lowTime ? "exam-clock exam-clock--low" : "exam-clock"}>
          <span className="sr-only">Time left: </span>
          <span aria-live={lowTime ? "polite" : "off"}>{countdown(left)}</span>
        </span>
        <span>
          {answered} of {questions.length} answered
        </span>
        <span className="people-note" aria-live="polite">
          {saveState === "saving"
            ? "Saving…"
            : saveState === "failed"
              ? "Not saved yet: retrying"
              : saveState === "unsaved"
                ? "Changes not saved yet"
                : savedAt
                  ? `Saved ${new Date(savedAt).toLocaleTimeString("en-ZA", { timeZone: "Africa/Johannesburg" })}`
                  : "All saved"}
        </span>
      </div>
      <progress
        className="exam-progress"
        max={questions.length}
        value={answered}
        aria-label="Answered questions"
      />

      <nav className="exam-numbers" aria-label="Questions">
        {questions.map((x, i) => (
          <button
            key={x.id}
            type="button"
            className={[
              "exam-number",
              isAnswered(answers[x.id]) ? "exam-number--done" : "",
              i === index ? "exam-number--current" : "",
            ].join(" ")}
            aria-current={i === index ? "step" : undefined}
            aria-label={`Question ${i + 1}${isAnswered(answers[x.id]) ? ", answered" : ""}`}
            disabled={!attempt.allowBack && i < furthest}
            onClick={() => go(i)}
          >
            {i + 1}
          </button>
        ))}
      </nav>

      {q ? (
        <section className="workspace-panel exam-question" aria-labelledby="exam-q-title">
          <h2 id="exam-q-title">
            Question {index + 1} of {questions.length}{" "}
            <span className="people-note">
              ({q.marks} mark{q.marks === 1 ? "" : "s"})
            </span>
          </h2>
          <QuestionInput
            question={q}
            value={answers[q.id] ?? emptyAnswer(q.type)}
            onChange={(v) => answer(q.id, v)}
          />
          <div className="people-confirm">
            <Button
              variant="outline"
              disabled={index === 0 || !attempt.allowBack}
              onClick={() => go(index - 1)}
            >
              Previous
            </Button>
            {index < questions.length - 1 ? (
              <Button onClick={() => go(index + 1)}>Next</Button>
            ) : null}
            <Button variant="outline" onClick={() => setConfirming(true)}>
              Finish
            </Button>
          </div>
          {!attempt.allowBack ? (
            <p className="people-note">You can't go back to a question once you move on.</p>
          ) : null}
        </section>
      ) : null}

      {confirming ? (
        <section
          className="workspace-panel exam-confirm"
          role="alertdialog"
          aria-labelledby="exam-confirm-title"
        >
          <h2 id="exam-confirm-title">Hand in now?</h2>
          <p>
            {unanswered === 0
              ? "You've answered every question."
              : `${unanswered} question${unanswered === 1 ? " is" : "s are"} not answered.`}{" "}
            Once you hand in, you can't change your answers.
          </p>
          <div className="people-confirm">
            <Button disabled={submit.isPending} onClick={() => submit.mutate()}>
              {submit.isPending ? "Handing in…" : "Hand in"}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Keep working
            </Button>
          </div>
        </section>
      ) : null}
      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {failure}
        </p>
      ) : null}
    </div>
  );
}

function QuestionInput({
  question: q,
  value,
  onChange,
}: {
  question: PaperQuestion;
  value: ExamAnswer;
  onChange: (v: ExamAnswer) => void;
}) {
  const legend = <legend className="exam-prompt">{q.prompt}</legend>;
  if (q.type === "multiple_choice" || q.type === "multiple_select") {
    const selected = "selected" in value ? value.selected : [];
    const single = q.type === "multiple_choice";
    return (
      <fieldset className="exam-options">
        {legend}
        {!single ? <p className="people-note">Choose all that apply.</p> : null}
        {(q.options ?? []).map((o) => (
          <label key={o.index} className="exam-option">
            <input
              type={single ? "radio" : "checkbox"}
              name={`q-${q.id}`}
              checked={selected.includes(o.index)}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                onChange({
                  selected: single
                    ? [o.index]
                    : on
                      ? [...selected, o.index].sort((a, b) => a - b)
                      : selected.filter((x) => x !== o.index),
                });
              }}
            />
            <span>{o.text}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  if (q.type === "true_false") {
    const v = "value" in value ? value.value : null;
    return (
      <fieldset className="exam-options">
        {legend}
        {[true, false].map((b) => (
          <label key={String(b)} className="exam-option">
            <input
              type="radio"
              name={`q-${q.id}`}
              checked={v === b}
              onChange={() => onChange({ value: b })}
            />
            <span>{b ? "True" : "False"}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  const text = "text" in value ? value.text : "";
  return (
    <fieldset className="exam-options">
      {legend}
      {q.type === "long_answer" ? (
        <Textarea
          aria-label="Your answer"
          rows={8}
          maxLength={20000}
          value={text}
          onChange={(e) => onChange({ text: e.currentTarget.value })}
        />
      ) : (
        <Input
          aria-label="Your answer"
          inputMode={q.type === "numeric" ? "decimal" : "text"}
          maxLength={500}
          value={text}
          onChange={(e) => onChange({ text: e.currentTarget.value })}
        />
      )}
    </fieldset>
  );
}
