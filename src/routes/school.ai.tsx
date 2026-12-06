import { createFileRoute } from "@tanstack/react-router";

import { SchoolAiPage } from "@/components/ai/ai-settings-page";

export const Route = createFileRoute("/school/ai")({
  head: () => ({ meta: [{ title: "AI | LearnBridge" }] }),
  component: SchoolAiPage,
});
