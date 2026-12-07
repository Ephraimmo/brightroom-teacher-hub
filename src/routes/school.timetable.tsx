import { createFileRoute } from "@tanstack/react-router";

import { SchoolTimetablePage } from "@/components/timetable/school-timetable-page";

export const Route = createFileRoute("/school/timetable")({
  head: () => ({ meta: [{ title: "Timetable | LearnBridge" }] }),
  component: SchoolTimetablePage,
});
