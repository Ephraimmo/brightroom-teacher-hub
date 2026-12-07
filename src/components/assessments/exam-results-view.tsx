import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { whenText } from "@/domain/assignments";
import { assessmentKindLabel } from "@/domain/assessments";
import type { ExamAnswer } from "@/domain/exams";
import { answerText } from "@/domain/questions";
import { levelLabel } from "@/domain/results";
import { examResultsKey, learnerExamResults, type ResultQuestion } from "@/lib/exam-reports";
import { myChildren } from "@/lib/learners";

/** The learner's own results (P8-08). */
export function LearnerResultsPage() {
  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="My results"
      description="Marks and feedback for tests and exams once your teacher releases them."
    >
      <ExamResultsView learnerId={null} />
    </AppShell>
  );
}

/** A parent's children's results (P8-08). */
export function FamilyResultsPage() {
  const children = useQuery({ queryKey: ["my-children"], queryFn: myChildren, retry: false });
  const [chosen, setChosen] = useState<string | null>(null);
  const list = children.data ?? [];
  const learnerId = chosen ?? list[0]?.id ?? null;
  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="Test results"
      description="Released marks and feedback for your children's tests and exams."
    >
      {children.isLoading ? (
        <LoadingState label="Loading your children…" rows={2} />
      ) : children.isError ? (
        <ErrorState title="Your children didn't load" onRetry={() => void children.refetch()} />
      ) : !learnerId ? (
        <EmptyState icon={ClipboardCheck} title="No children linked to your account yet" />
      ) : (
        <>
          {list.length > 1 ? (
            <FormField id="results-child" label="Child">
              <select
                className="native-select"
                value={learnerId}
                onChange={(e) => setChosen(e.currentTarget.value)}
              >
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.preferredName || c.firstName} {c.lastName}
                  </option>
                ))}
              </select>
            </FormField>
          ) : null}
          <ExamResultsView key={learnerId} learnerId={learnerId} />
        </>
      )}
    </AppShell>
  );
}

function shownAnswer(q: ResultQuestion, a: ExamAnswer | null): string {
  if (!a) return "No answer";
  if ("selected" in a) {
    const options = (q.body as { options?: { text: string }[] }).options ?? [];
    return a.selected.length
      ? a.selected.map((i) => options[i]?.text ?? "?").join("; ")
      : "No answer";
  }
  if ("value" in a) return a.value === null ? "No answer" : a.value ? "True" : "False";
  return a.text.trim() || "No answer";
}

export function ExamResultsView({ learnerId }: { learnerId: string | null }) {
  const results = useQuery({
    queryKey: examResultsKey(learnerId),
    queryFn: () => learnerExamResults(learnerId),
    retry: false,
  });
  const [open, setOpen] = useState<string | null>(null);
  if (results.isLoading) return <LoadingState label="Loading results…" rows={3} />;
  if (results.isError || !results.data) {
    return <ErrorState title="Results didn't load" onRetry={() => void results.refetch()} />;
  }
  const { learnerName, results: list } = results.data;
  const released = list.filter((r) => r.visible);
  return (
    <div className="exam-report">
      <div className="exam-report-head">
        <h2>{learnerName}</h2>
        {released.length > 0 ? (
          <Button variant="outline" size="sm" className="no-print" onClick={() => window.print()}>
            Print or save as PDF
          </Button>
        ) : null}
      </div>
      {list.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="No tests or exams handed in yet" />
      ) : (
        <ul className="school-list" aria-label="Results">
          {list.map((r) => (
            <li key={r.attemptId} className="workspace-panel school-row exam-report-item">
              <div className="school-row-main">
                <div>
                  <h3>{r.title}</h3>
                  <p className="people-note">
                    {assessmentKindLabel(r.kind)} · {r.subjectName} · handed in{" "}
                    {whenText(r.submittedAt)}
                  </p>
                  {r.visible ? (
                    <p>
                      <strong>
                        {r.score} / {r.totalMarks} ({r.percent}%)
                      </strong>{" "}
                      · Level {r.level}: {levelLabel(r.level)}
                    </p>
                  ) : null}
                  {r.visible && r.feedback ? (
                    <p className="exam-report-feedback">Teacher: {r.feedback}</p>
                  ) : null}
                </div>
                {r.visible ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="no-print"
                    aria-expanded={open === r.attemptId}
                    onClick={() => setOpen(open === r.attemptId ? null : r.attemptId)}
                  >
                    {open === r.attemptId ? "Hide details" : "Details"}
                  </Button>
                ) : (
                  <StatusPill tone="info">Waiting for marks</StatusPill>
                )}
              </div>
              {r.visible && r.questions && open === r.attemptId ? (
                <ol className="exam-marking-list">
                  {r.questions.map((q) => (
                    <li key={q.number} className="exam-mark-row">
                      <p>
                        <strong>
                          {q.number}. {q.prompt}
                        </strong>
                      </p>
                      <p className="exam-mark-answer">Your answer: {shownAnswer(q, q.answer)}</p>
                      <p className="people-note">
                        {q.keyHidden
                          ? "Expected answer: shown once everyone has finished this test."
                          : `Expected: ${answerText(q.type, q.body)}`}
                      </p>
                      <p>
                        {q.awarded ?? 0} / {q.marks}
                        {q.feedback ? ` · ${q.feedback}` : ""}
                      </p>
                    </li>
                  ))}
                </ol>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
