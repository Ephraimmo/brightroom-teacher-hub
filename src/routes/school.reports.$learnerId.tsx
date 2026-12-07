import { createFileRoute } from "@tanstack/react-router";

import { StaffReportPage } from "@/components/reports/learner-report";

export const Route = createFileRoute("/school/reports/$learnerId")({
  head: () => ({ meta: [{ title: "Learner report | LearnBridge" }] }),
  component: function Page() {
    const { learnerId } = Route.useParams();
    return <StaffReportPage key={learnerId} learnerId={learnerId} area="school_admin" />;
  },
});
