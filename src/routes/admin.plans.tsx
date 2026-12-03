import { createFileRoute } from "@tanstack/react-router";

import { AdminPlansPage } from "@/components/plans/plans-page";

export const Route = createFileRoute("/admin/plans")({
  head: () => ({ meta: [{ title: "Plans | LearnBridge" }] }),
  component: AdminPlansPage,
});
