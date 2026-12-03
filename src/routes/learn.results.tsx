import { createFileRoute } from "@tanstack/react-router";

import { LearnerResultsPage } from "@/components/assessments/exam-results-view";

export const Route = createFileRoute("/learn/results")({
  head: () => ({ meta: [{ title: "My results | LearnBridge" }] }),
  component: LearnerResultsPage,
});
