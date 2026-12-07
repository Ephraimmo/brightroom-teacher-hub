import { createFileRoute } from "@tanstack/react-router";

import { LearnerPage } from "@/components/school/learners-page";

export const Route = createFileRoute("/school/learners/$learnerId")({
  head: () => ({ meta: [{ title: "Learner | LearnBridge" }] }),
  // `?registered=LB26-…` shows the new learner number once, after registering.
  validateSearch: (search: Record<string, unknown>): { registered?: string } =>
    typeof search["registered"] === "string" ? { registered: search["registered"] } : {},
  component: LearnerRoute,
});

function LearnerRoute() {
  const { learnerId } = Route.useParams();
  const { registered } = Route.useSearch();
  return <LearnerPage learnerId={learnerId} registered={registered} />;
}
