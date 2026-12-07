import { createFileRoute } from "@tanstack/react-router";

import { TeacherTutorPage } from "@/components/ai/tutor-switches";

export const Route = createFileRoute("/teach/tutor")({
  head: () => ({ meta: [{ title: "AI tutor | LearnBridge" }] }),
  component: TeacherTutorPage,
});
