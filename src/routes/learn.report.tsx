import { createFileRoute } from "@tanstack/react-router";

import { MyReportPage } from "@/components/reports/learner-report";

export const Route = createFileRoute("/learn/report")({
  head: () => ({ meta: [{ title: "My report | LearnBridge" }] }),
  component: MyReportPage,
});
