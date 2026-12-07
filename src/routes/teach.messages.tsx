import { createFileRoute } from "@tanstack/react-router";

import { MessagesPage } from "@/components/messaging/messages-page";

export const Route = createFileRoute("/teach/messages")({
  head: () => ({ meta: [{ title: "Messages | LearnBridge" }] }),
  component: () => <MessagesPage audience="teacher" />,
});
