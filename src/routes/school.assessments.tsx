import { createFileRoute } from "@tanstack/react-router";

import { AssessmentsPage } from "@/components/assessments/assessments-page";

export const Route = createFileRoute("/school/assessments")({
  head: () => ({ meta: [{ title: "Tests & exams | LearnBridge" }] }),
  component: () => <AssessmentsPage area="school_admin" />,
});
