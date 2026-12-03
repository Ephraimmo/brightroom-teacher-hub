import { createFileRoute } from "@tanstack/react-router";

import { LiveLessonsPage } from "@/components/live/live-lessons-page";

export const Route = createFileRoute("/family/live")({
  head: () => ({ meta: [{ title: "Live lessons | LearnBridge" }] }),
  component: () => <LiveLessonsPage audience="parent" />,
});
