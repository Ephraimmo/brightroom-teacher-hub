import { createFileRoute } from "@tanstack/react-router";

import { ExamPage } from "@/components/assessments/exam-runner";

export const Route = createFileRoute("/learn/exams/$sittingId")({
  head: () => ({ meta: [{ title: "Test | LearnBridge" }] }),
  component: function ExamRoute() {
    const { sittingId } = Route.useParams();
    return <ExamPage sittingId={sittingId} />;
  },
});
