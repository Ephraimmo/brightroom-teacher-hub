import { createFileRoute } from "@tanstack/react-router";

import { FamilyResultsPage } from "@/components/assessments/exam-results-view";

export const Route = createFileRoute("/family/results")({
  head: () => ({ meta: [{ title: "Test results | LearnBridge" }] }),
  component: FamilyResultsPage,
});
