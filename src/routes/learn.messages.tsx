import { createFileRoute } from "@tanstack/react-router";

import { MessagesPage } from "@/components/messaging/messages-page";

export const Route = createFileRoute("/learn/messages")({
  head: () => ({ meta: [{ title: "Messages | LearnBridge" }] }),
  component: () => <MessagesPage audience="learner" />,
});
