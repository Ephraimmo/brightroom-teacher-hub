import { createFileRoute } from "@tanstack/react-router";

import { LearnersPage } from "@/components/school/learners-page";

export const Route = createFileRoute("/school/learners/")({
  head: () => ({ meta: [{ title: "Learners | LearnBridge" }] }),
  component: LearnersPage,
});
