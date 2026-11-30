import { createFileRoute } from "@tanstack/react-router";

import { NotificationsPage } from "@/components/notifications/notifications-page";

export const Route = createFileRoute("/notifications")({
  head: () => ({
    meta: [
      { title: "Notifications | LearnBridge" },
      { name: "description", content: "Your LearnBridge notifications and notification settings." },
    ],
  }),
  component: NotificationsPage,
});
