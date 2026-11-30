import { createFileRoute } from "@tanstack/react-router";

import { ResourceLibraryPage } from "@/components/resources/resource-library";

export const Route = createFileRoute("/teach/resources")({
  head: () => ({ meta: [{ title: "Learning resources | LearnBridge" }] }),
  component: () => <ResourceLibraryPage area="teacher" />,
});
