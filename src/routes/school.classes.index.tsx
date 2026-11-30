import { createFileRoute } from "@tanstack/react-router";

import { ClassesPage } from "@/components/school/classes-page";

export const Route = createFileRoute("/school/classes/")({
  head: () => ({ meta: [{ title: "Classes | LearnBridge" }] }),
  component: ClassesPage,
});
