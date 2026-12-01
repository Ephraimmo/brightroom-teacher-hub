import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormField } from "@/components/design/form-field";
import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { FileButton } from "@/components/resources/file-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { whenText } from "@/domain/assignments";
import {
  markingError,
  parseScore,
  rubricProblem,
  scoreText,
  type RubricRow,
} from "@/domain/marking";
import { submissionSummary } from "@/domain/submissions";
import {
  loadMarking,
  releaseAllMarks,
  releaseMark,
  returnSubmission,
  saveMark,
  setRubric,
  type Marking,
  type MarkingLearner,
} from "@/lib/marking";

const markingKey = (assignmentId: string) => ["assignment-marking", assignmentId] as const;

/** Mark an assignment's handed-in work, give feedback and release it (P7-03). */
export function MarkingPanel({ assignmentId }: { assignmentId: string }) {
  const queryClient = useQueryClient();
  const marking = useQuery({
    queryKey: markingKey(assignmentId),
    retry: false,
    queryFn: () => loadMarking(assignmentId),
  });
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: markingKey(assignmentId) });

  const releaseAll = useMutation({
    mutationFn: () => releaseAllMarks(assignmentId),
    onSuccess: async (n) => {
      setMessage({ ok: true, text: `${n} mark${n === 1 ? "" : "s"} released.` });
      await refresh();
    },
    onError: (e) => setMessage({ ok: false, text: markingError(e) }),
  });

  if (marking.isLoading) return <LoadingState label="Loading the work…" rows={3} />;
  if (marking.isError || !marking.data) {
    return (
      <ErrorState
        title="The work didn't load"
        description={markingError(marking.error)}
        onRetry={() => void marking.refetch()}
      />
    );
  }
  const data = marking.data;
  const waiting = data.learners.filter((l) => l.status === "submitted" && !l.mark).length;
  const unreleased = data.learners.filter(
    (l) => l.status === "submitted" && l.mark && !l.mark.releasedAt,
  ).length;

  return (
    <div className="marking-panel">
      <p className="people-note">
        {data.learners.filter((l) => l.version > 0).length} of {data.learners.length} handed in ·{" "}
        {waiting} waiting for marking · {unreleased} marked but not released
      </p>
      <RubricEditor marking={data} onSaved={refresh} />
      {unreleased > 0 ? (
        <Button size="sm" disabled={releaseAll.isPending} onClick={() => releaseAll.mutate()}>
          Release {unreleased} saved mark{unreleased === 1 ? "" : "s"}
        </Button>
      ) : null}
      {message ? (
        <p
          className={`form-message ${message.ok ? "form-message--success" : "form-message--error"}`}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}
      <ul className="learner-plain-list" aria-label={`Work for ${data.title}`}>
        {data.learners.map((l) => {
          const summary = l.status
            ? submissionSummary({ status: l.status, late: l.late }, data.dueAt)
            : submissionSummary(null, data.dueAt);
          return (
            <li key={l.learnerId} aria-label={l.name}>
              <div className="class-member">
                <span>
                  <strong>{l.name}</strong>{" "}
                  <span className="people-note">
                    {l.className}
                    {l.submittedAt ? ` · ${whenText(l.submittedAt)}` : ""}
                    {l.mark && !l.mark.returned
                      ? ` · ${scoreText(l.mark.score, data.maxMarks)}${l.mark.releasedAt ? "" : " (not released)"}`
                      : ""}
                  </span>
                </span>
                <span className="people-confirm">
                  <StatusPill tone={summary.tone}>{summary.label}</StatusPill>
                  {l.version > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-expanded={open === l.learnerId}
                      onClick={() => setOpen((x) => (x === l.learnerId ? null : l.learnerId))}
                    >
                      {open === l.learnerId ? "Close" : "View work"}
                    </Button>
                  ) : null}
                </span>
              </div>
              {open === l.learnerId ? (
                <Work
                  key={`${l.learnerId}-${l.version}`}
                  learner={l}
                  marking={data}
                  onSaved={refresh}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RubricEditor({ marking, onSaved }: { marking: Marking; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<{ criterion: string; marks: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const asRubric = (): RubricRow[] =>
    rows.map((r) => ({ criterion: r.criterion.trim(), marks: Number(r.marks) }));

  const save = useMutation({
    mutationFn: () => setRubric(marking.assignmentId, asRubric()),
    onSuccess: async () => {
      setEditing(false);
      await onSaved();
    },
    onError: (e) => setError(markingError(e)),
  });

  if (!editing) {
    return (
      <p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setRows(
              marking.rubric.map((r) => ({ criterion: r.criterion, marks: String(r.marks) })),
            );
            setError(null);
            setEditing(true);
          }}
        >
          {marking.rubric.length > 0 ? `Rubric (${marking.rubric.length} rows)` : "Add a rubric"}
        </Button>
      </p>
    );
  }
  return (
    <fieldset className="learner-form-section">
      <legend>Rubric</legend>
      {rows.map((r, i) => (
        <div key={i} className="rubric-row">
          <Input
            aria-label={`Rubric row ${i + 1} description`}
            value={r.criterion}
            maxLength={150}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setRows((x) => x.map((y, j) => (j === i ? { ...y, criterion: value } : y)));
            }}
          />
          <Input
            aria-label={`Rubric row ${i + 1} marks`}
            inputMode="numeric"
            value={r.marks}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setRows((x) => x.map((y, j) => (j === i ? { ...y, marks: value } : y)));
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setRows((x) => x.filter((_, j) => j !== i))}
          >
            Remove
          </Button>
        </div>
      ))}
      <span className="people-confirm">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setRows((x) => [...x, { criterion: "", marks: "" }])}
        >
          Add a row
        </Button>
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() => {
            const problem = rubricProblem(asRubric(), marking.maxMarks);
            if (problem) setError(problem);
            else save.mutate();
          }}
        >
          Save rubric
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </span>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

function Work({
  learner: l,
  marking,
  onSaved,
}: {
  learner: MarkingLearner;
  marking: Marking;
  onSaved: () => Promise<void>;
}) {
  const [score, setScore] = useState(l.mark?.score != null ? String(l.mark.score) : "");
  const [rubricScores, setRubricScores] = useState<string[]>(() =>
    marking.rubric.map((_, i) =>
      l.mark?.rubricScores?.[i] != null ? String(l.mark.rubricScores[i]) : "",
    ),
  );
  const [comment, setComment] = useState(l.mark?.comment ?? "");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const hasRubric = marking.rubric.length > 0;

  const act = useMutation({
    mutationFn: async (action: "save" | "release" | "return") => {
      const id = l.submissionId!;
      if (action === "return") {
        await returnSubmission(id, comment);
        return `Sent back to ${l.name}.`;
      }
      let total: number | null = null;
      let parts: number[] | null = null;
      if (hasRubric) {
        const parsed = marking.rubric.map((r, i) => parseScore(rubricScores[i] ?? "", r.marks));
        if (parsed.some((p) => p === null)) throw { code: "LBRM1", hint: "rubric" };
        parts = parsed as number[];
      } else if (marking.maxMarks !== null) {
        total = parseScore(score, marking.maxMarks);
        if (total === null) throw { code: "LBRM1", hint: "score" };
      }
      await saveMark(id, total, parts, comment);
      if (action === "release") {
        await releaseMark(id);
        return `Mark released to ${l.name}.`;
      }
      return "Mark saved. It's private until you release it.";
    },
    onSuccess: async (text) => {
      setMessage({ ok: true, text });
      await onSaved();
    },
    onError: (e) => setMessage({ ok: false, text: markingError(e) }),
  });

  const markable = l.canMark && (l.status === "submitted" || l.status === "marked");
  const released = Boolean(l.mark?.releasedAt) && !l.mark?.returned;

  return (
    <div className="marking-work">
      <p className="people-note">Version {l.version}</p>
      {l.text ? <p className="homework-instructions">{l.text}</p> : null}
      {l.files.map((f) => (
        <p key={f.id}>
          {f.name} <FileButton file={f} />
        </p>
      ))}
      {markable ? (
        <>
          {hasRubric ? (
            <div className="school-form">
              {marking.rubric.map((r, i) => (
                <FormField
                  key={i}
                  id={`rubric-${l.learnerId}-${i}`}
                  label={`${r.criterion} (out of ${r.marks})`}
                >
                  <Input
                    inputMode="numeric"
                    value={rubricScores[i] ?? ""}
                    onChange={(e) => {
                      const value = e.currentTarget.value;
                      setRubricScores((x) => x.map((y, j) => (j === i ? value : y)));
                    }}
                  />
                </FormField>
              ))}
            </div>
          ) : marking.maxMarks !== null ? (
            <FormField id={`score-${l.learnerId}`} label={`Score out of ${marking.maxMarks}`}>
              <Input
                inputMode="numeric"
                value={score}
                onChange={(e) => setScore(e.currentTarget.value)}
              />
            </FormField>
          ) : null}
          <FormField id={`comment-${l.learnerId}`} label="Comment to the learner">
            <Textarea
              rows={3}
              value={comment}
              maxLength={5000}
              onChange={(e) => setComment(e.currentTarget.value)}
            />
          </FormField>
          <span className="people-confirm">
            <Button
              size="sm"
              variant="outline"
              disabled={act.isPending}
              onClick={() => act.mutate("save")}
            >
              {released ? "Save change" : "Save"}
            </Button>
            {!released ? (
              <Button size="sm" disabled={act.isPending} onClick={() => act.mutate("release")}>
                Save and release
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              disabled={act.isPending}
              onClick={() => act.mutate("return")}
            >
              Return for correction
            </Button>
          </span>
        </>
      ) : l.status === "returned" ? (
        <p className="people-note">
          Sent back. Waiting for a new version. Comment: {l.mark?.comment}
        </p>
      ) : null}
      {message ? (
        <p
          className={`form-message ${message.ok ? "form-message--success" : "form-message--error"}`}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
