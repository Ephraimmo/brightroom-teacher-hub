import { createFileRoute } from "@tanstack/react-router";

import { AssistantPage } from "@/components/ai/assistant-page";

export const Route = createFileRoute("/teach/assistant")({
  head: () => ({ meta: [{ title: "AI assistant | LearnBridge" }] }),
  component: AssistantPage,
});
