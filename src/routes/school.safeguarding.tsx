import { createFileRoute } from "@tanstack/react-router";

import { SafeguardingPage } from "@/components/messaging/safeguarding-page";

export const Route = createFileRoute("/school/safeguarding")({
  head: () => ({ meta: [{ title: "Safeguarding | LearnBridge" }] }),
  component: SafeguardingPage,
});
