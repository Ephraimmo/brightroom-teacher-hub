import { createFileRoute } from "@tanstack/react-router";

import { LearnerTimetable } from "@/components/timetable/timetable-pages";

export const Route = createFileRoute("/learn/timetable")({
  head: () => ({ meta: [{ title: "Timetable | LearnBridge" }] }),
  component: LearnerTimetable,
});
