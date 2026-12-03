import { createFileRoute, Link } from "@tanstack/react-router";

import { LearnerExamsPage } from "@/components/assessments/learner-exams";

export const Route = createFileRoute("/learn/exams/")({
  head: () => ({ meta: [{ title: "Tests & exams | LearnBridge" }] }),
  component: () => (
    <LearnerExamsPage
      action={(s) =>
        s.submittedAt ? (
          <span className="people-note">Handed in</span>
        ) : s.attemptId || s.access === "open" ? (
          <Link to="/learn/exams/$sittingId" params={{ sittingId: s.id }} className="button-link">
            {s.attemptId ? "Continue" : "Open"}
          </Link>
        ) : null
      }
    />
  ),
});
