import { createFileRoute } from "@tanstack/react-router";

import { MessagesPage } from "@/components/messaging/messages-page";

export const Route = createFileRoute("/family/messages")({
  head: () => ({ meta: [{ title: "Messages | LearnBridge" }] }),
  component: () => <MessagesPage audience="parent" />,
});
