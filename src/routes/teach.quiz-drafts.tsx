import { createFileRoute } from "@tanstack/react-router";

import { QuizDraftsPage } from "@/components/ai/quiz-drafts-page";

export const Route = createFileRoute("/teach/quiz-drafts")({
  head: () => ({ meta: [{ title: "AI quiz drafts | LearnBridge" }] }),
  component: QuizDraftsPage,
});
