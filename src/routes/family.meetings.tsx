import { createFileRoute } from "@tanstack/react-router";

import { FamilyMeetingsPage } from "@/components/meetings/meetings-page";

export const Route = createFileRoute("/family/meetings")({
  head: () => ({ meta: [{ title: "Teacher meetings | LearnBridge" }] }),
  component: FamilyMeetingsPage,
});
