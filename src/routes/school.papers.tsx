import { createFileRoute } from "@tanstack/react-router";

import { QuestionPapersPage } from "@/components/papers/question-papers-page";

export const Route = createFileRoute("/school/papers")({
  validateSearch: (search: Record<string, unknown>): { paper?: string } =>
    typeof search["paper"] === "string" ? { paper: search["paper"] } : {},
  head: () => ({ meta: [{ title: "Question papers | LearnBridge" }] }),
  component: Page,
});

function Page() {
  const { paper } = Route.useSearch();
  return <QuestionPapersPage area="school_admin" paperId={paper ?? null} />;
}
