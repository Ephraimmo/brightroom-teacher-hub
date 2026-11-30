import { createFileRoute } from "@tanstack/react-router";

import { NewLearnerPage } from "@/components/school/learners-page";

export const Route = createFileRoute("/school/learners/new")({
  head: () => ({ meta: [{ title: "Register a learner | LearnBridge" }] }),
  component: NewLearnerPage,
});
