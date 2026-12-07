import { createFileRoute } from "@tanstack/react-router";

import { TeacherMeetingsPage } from "@/components/meetings/meetings-page";

export const Route = createFileRoute("/teach/meetings")({
  head: () => ({ meta: [{ title: "Parent meetings | LearnBridge" }] }),
  component: TeacherMeetingsPage,
});
