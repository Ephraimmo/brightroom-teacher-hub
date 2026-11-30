import { createFileRoute } from "@tanstack/react-router";

import { LearnerImportPage } from "@/components/school/learner-import-page";

export const Route = createFileRoute("/school/learners/import")({
  head: () => ({ meta: [{ title: "Import learners | LearnBridge" }] }),
  component: LearnerImportPage,
});
