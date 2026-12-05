import { createFileRoute } from "@tanstack/react-router";

import { AnalyticsPage } from "@/components/analytics/analytics-page";

export const Route = createFileRoute("/teach/analytics")({
  head: () => ({ meta: [{ title: "Academic analytics | LearnBridge" }] }),
  component: () => <AnalyticsPage area="teacher" />,
});
