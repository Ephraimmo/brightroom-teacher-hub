import { createFileRoute } from "@tanstack/react-router";

import { AnalyticsPage } from "@/components/analytics/analytics-page";

export const Route = createFileRoute("/school/analytics")({
  head: () => ({ meta: [{ title: "Academic analytics | LearnBridge" }] }),
  component: () => <AnalyticsPage area="school_admin" />,
});
