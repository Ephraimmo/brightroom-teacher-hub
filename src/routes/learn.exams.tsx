import { createFileRoute } from "@tanstack/react-router";

import { LearnerExamsPage } from "@/components/assessments/learner-exams";

export const Route = createFileRoute("/learn/exams")({
  head: () => ({ meta: [{ title: "Tests & exams | LearnBridge" }] }),
  component: () => <LearnerExamsPage />,
});
