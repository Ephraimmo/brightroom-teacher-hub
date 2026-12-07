import { createFileRoute } from "@tanstack/react-router";

import { FamilyReportPage } from "@/components/reports/learner-report";

export const Route = createFileRoute("/family/report")({
  head: () => ({ meta: [{ title: "Reports | LearnBridge" }] }),
  component: FamilyReportPage,
});
