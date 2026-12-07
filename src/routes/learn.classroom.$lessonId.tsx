import { createFileRoute } from "@tanstack/react-router";

import { ClassroomPage } from "@/components/live/classroom";

export const Route = createFileRoute("/learn/classroom/$lessonId")({
  head: () => ({ meta: [{ title: "Classroom | LearnBridge" }] }),
  component: function Classroom() {
    const { lessonId } = Route.useParams();
    return <ClassroomPage lessonId={lessonId} audience="learner" />;
  },
});
