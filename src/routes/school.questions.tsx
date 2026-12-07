import { createFileRoute } from "@tanstack/react-router";

import { QuestionBankPage } from "@/components/assessments/question-bank";

export const Route = createFileRoute("/school/questions")({
  head: () => ({ meta: [{ title: "Question bank | LearnBridge" }] }),
  component: () => <QuestionBankPage area="school_admin" />,
});
