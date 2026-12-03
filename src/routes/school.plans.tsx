import { createFileRoute } from "@tanstack/react-router";

import { SchoolPlansPage } from "@/components/plans/plans-page";

export const Route = createFileRoute("/school/plans")({
  head: () => ({ meta: [{ title: "Plans | LearnBridge" }] }),
  component: SchoolPlansPage,
});
