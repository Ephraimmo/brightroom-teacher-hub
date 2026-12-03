import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { SittingResults } from "@/components/assessments/sitting-results";
import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { whenText } from "@/domain/assignments";
import type { ExamAnswer } from "@/domain/exams";
import { answerText, questionTypeLabel } from "@/domain/questions";
import { sittingResultsKey } from "@/lib/exam-results";
import {
  attemptMarking,
  attemptMarkingKey,
  markingError,
  parseMark,
  releaseKey,
  setAttemptFeedback,
  setExamMark,
  setSittingRelease,
  sittingReleasedAt,
  type MarkingQuestion,
} from "@/lib/exam-marking";

/** Results with marking, moderation and release for one sitting (P8-07). */
export function SittingMarking({ sittingId }: { sittingId: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const released = useQuery({
    queryKey: releaseKey(sittingId),
    queryFn: () => sittingReleasedAt(sittingId),
    retry: false,
  });
  const release = useMutation({
    mutationFn: (on: boolean) => setSittingRelease(sittingId, on),
    onSuccess: async (_r, on) => {
      setMessage(on ? "Results released to learners and parents." : "Release withdrawn.");
      await queryClient.invalidateQueries({ queryKey: releaseKey(sittingId) });
    },
    onError: (e) => setMessage(markingError(e)),
  });
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: sittingResultsKey(sittingId) });
  };
  const isReleased = Boolean(released.data);

  return (
    <div className="sitting-marking">
      <div className="assessment-picked-row">
        <span>
          {isReleased ? (
            <>
              <StatusPill tone="success">Released</StatusPill>{" "}
              <span className="people-note">
                {whenText(released.data!)}. Mark changes now need a reason.
              </span>
            </>
          ) : (
            <span className="people-note">
              Results are hidden from learners until you release them.
            </span>
          )}
        </span>
        <Button
          size="sm"
          variant={isReleased ? "ghost" : "default"}
          disabled={release.isPending || released.isLoading}
          onClick={() => {
            setMessage(null);
            release.mutate(!isReleased);
          }}
        >
          {isReleased ? "Withdraw release" : "Release results"}
        </Button>
      </div>
      {message ? (
        <p className="people-note" role="status">
          {message}
        </p>
      ) : null}
      <SittingResults
        sittingId={sittingId}
        action={(row) => (
          <Button
            size="sm"
            variant={open === row.attemptId ? "default" : "outline"}
            onClick={() => setOpen(open === row.attemptId ? null : row.attemptId)}
          >
            {row.toReview > 0 ? "Mark" : "Review"}
          </Button>
        )}
      />
      {open ? <AttemptMarkingPanel key={open} attemptId={open} onChanged={refresh} /> : null}
    </div>
  );
}

function showAnswer(q: MarkingQuestion, answer: ExamAnswer | null): string {
  if (!answer) return "No answer";
  if ("selected" in answer) {
    const options = (q.body as { options?: { text: string }[] }).options ?? [];
    return answer.selected.length
      ? answer.selected.map((i) => options[i]?.text ?? "?").join("; ")
      : "No answer";
  }
  if ("value" in answer)
    return answer.value === null ? "No answer" : answer.value ? "True" : "False";
  return answer.text.trim() || "No answer";
}

function AttemptMarkingPanel({
  attemptId,
  onChanged,
}: {
  attemptId: string;
  onChanged: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const marking = useQuery({
    queryKey: attemptMarkingKey(attemptId),
    queryFn: () => attemptMarking(attemptId),
    retry: false,
  });
  const [overall, setOverall] = useState<string | null>(null);
  const saveOverall = useMutation({
    mutationFn: (text: string) => setAttemptFeedback(attemptId, text),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: attemptMarkingKey(attemptId) }),
  });
  if (marking.isLoading) return <LoadingState label="Opening the paper…" rows={3} />;
  if (marking.isError || !marking.data) {
    return (
      <ErrorState
        title="The paper didn't open"
        description={markingError(marking.error)}
        onRetry={() => void marking.refetch()}
      />
    );
  }
  const m = marking.data;
  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: attemptMarkingKey(attemptId) });
    await onChanged();
  };
  return (
    <section className="workspace-panel exam-marking" aria-label={`Marking ${m.learnerName}`}>
      <h3>{m.learnerName}</h3>
      <p className="people-note">
        {m.submitReason === "time_up" ? "Time ran out" : "Handed in"} {whenText(m.submittedAt)}
      </p>
      <ol className="exam-marking-list">
        {m.questions.map((q) => (
          <MarkRow
            key={q.id}
            attemptId={attemptId}
            question={q}
            released={m.released}
            history={m.changes.filter((c) => c.questionId === q.id)}
            answerShown={showAnswer(q, q.answer)}
            onSaved={reload}
          />
        ))}
      </ol>
      <label className="exam-marking-overall">
        Overall feedback for the learner
        <Textarea
          rows={3}
          maxLength={4000}
          value={overall ?? m.feedback ?? ""}
          onChange={(e) => setOverall(e.currentTarget.value)}
        />
      </label>
      <Button
        size="sm"
        variant="outline"
        disabled={overall === null || saveOverall.isPending}
        onClick={() => saveOverall.mutate(overall ?? "")}
      >
        Save overall feedback
      </Button>
    </section>
  );
}

function MarkRow({
  attemptId,
  question: q,
  released,
  history,
  answerShown,
  onSaved,
}: {
  attemptId: string;
  question: MarkingQuestion;
  released: boolean;
  history: {
    before: number | null;
    after: number | null;
    reason: string | null;
    moderation: boolean;
    at: string;
    by: string;
  }[];
  answerShown: string;
  onSaved: () => Promise<void>;
}) {
  const [marks, setMarks] = useState(q.manualMarks === null ? "" : String(q.manualMarks));
  const [feedback, setFeedback] = useState(q.feedback ?? "");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const parsed = parseMark(marks, q.marks);
  const save = useMutation({
    mutationFn: () => setExamMark(attemptId, q.id, parsed ?? null, feedback, reason),
    onSuccess: async () => {
      setMessage("Saved.");
      setReason("");
      await onSaved();
    },
    onError: (e) => setMessage(markingError(e)),
  });
  const waiting = q.manualMarks === null && (q.needsReview || q.autoMarks === null);
  const current = q.manualMarks ?? q.autoMarks;
  return (
    <li className={waiting ? "exam-mark-row exam-mark-row--waiting" : "exam-mark-row"}>
      <p>
        <strong>
          {q.number}. {q.prompt}
        </strong>{" "}
        <span className="people-note">
          ({questionTypeLabel(q.type)}, {q.marks} mark{q.marks === 1 ? "" : "s"})
        </span>
      </p>
      <p className="exam-mark-answer">
        <span className="people-note">Answer:</span> {answerShown}
      </p>
      <p className="people-note">Expected: {answerText(q.type, q.body)}</p>
      <p className="people-note">
        Automatic: {q.autoMarks === null ? "teacher marks this" : `${q.autoMarks} / ${q.marks}`}
        {q.manualMarks !== null ? ` · Teacher: ${q.manualMarks} / ${q.marks}` : ""}
        {waiting ? " · needs marking" : ""}
        {current !== null ? ` · counts: ${current}` : ""}
      </p>
      <div className="exam-mark-inputs">
        <label>
          Teacher mark
          <Input
            inputMode="decimal"
            value={marks}
            placeholder={q.autoMarks === null ? "" : "Use automatic"}
            aria-invalid={parsed === undefined}
            onChange={(e) => setMarks(e.currentTarget.value)}
          />
        </label>
        <label>
          Feedback
          <Input
            value={feedback}
            maxLength={2000}
            onChange={(e) => setFeedback(e.currentTarget.value)}
          />
        </label>
        {released ? (
          <label>
            Reason for the change
            <Input
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.currentTarget.value)}
            />
          </label>
        ) : null}
        <Button
          size="sm"
          disabled={parsed === undefined || save.isPending}
          onClick={() => {
            setMessage(null);
            save.mutate();
          }}
        >
          Save
        </Button>
      </div>
      {parsed === undefined ? (
        <p className="form-error">Use 0 to {q.marks}, in half marks.</p>
      ) : null}
      {message ? (
        <p className="people-note" role="status">
          {message}
        </p>
      ) : null}
      {history.length > 0 ? (
        <details className="exam-mark-history">
          <summary>Changes ({history.length})</summary>
          <ul>
            {history.map((c, i) => (
              <li key={i}>
                {whenText(c.at)} · {c.by}: {c.before ?? "–"} → {c.after ?? "–"}
                {c.moderation ? " (moderation)" : ""}
                {c.reason ? `: ${c.reason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}
