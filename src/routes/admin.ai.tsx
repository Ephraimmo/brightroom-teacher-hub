import { createFileRoute } from "@tanstack/react-router";

import { PlatformAiPage } from "@/components/ai/ai-settings-page";

export const Route = createFileRoute("/admin/ai")({
  head: () => ({ meta: [{ title: "AI | LearnBridge" }] }),
  component: PlatformAiPage,
});
