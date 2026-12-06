import { createFileRoute } from "@tanstack/react-router";

import { TutorPage } from "@/components/ai/tutor-page";

export const Route = createFileRoute("/learn/tutor")({
  head: () => ({ meta: [{ title: "AI tutor | LearnBridge" }] }),
  component: TutorPage,
});
