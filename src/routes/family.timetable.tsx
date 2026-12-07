import { createFileRoute } from "@tanstack/react-router";

import { FamilyTimetable } from "@/components/timetable/timetable-pages";

export const Route = createFileRoute("/family/timetable")({
  head: () => ({ meta: [{ title: "Timetable | LearnBridge" }] }),
  component: FamilyTimetable,
});
