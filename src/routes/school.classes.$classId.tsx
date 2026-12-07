import { createFileRoute } from "@tanstack/react-router";

import { ClassPage } from "@/components/school/classes-page";

export const Route = createFileRoute("/school/classes/$classId")({
  head: () => ({ meta: [{ title: "Class | LearnBridge" }] }),
  component: ClassRoute,
});

function ClassRoute() {
  const { classId } = Route.useParams();
  return <ClassPage classId={classId} />;
}
