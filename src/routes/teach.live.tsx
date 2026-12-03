import { createFileRoute } from "@tanstack/react-router";

import { LiveLessonsPage } from "@/components/live/live-lessons-page";

export const Route = createFileRoute("/teach/live")({
  head: () => ({ meta: [{ title: "Live lessons | LearnBridge" }] }),
  component: () => <LiveLessonsPage audience="teacher" />,
});
