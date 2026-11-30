import { createFileRoute } from "@tanstack/react-router";

import { SubjectsPage } from "@/components/school/subjects-page";

export const Route = createFileRoute("/school/subjects")({
  head: () => ({ meta: [{ title: "Subjects | LearnBridge" }] }),
  component: SubjectsPage,
});
