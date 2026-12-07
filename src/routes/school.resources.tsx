import { createFileRoute } from "@tanstack/react-router";

import { ResourceLibraryPage } from "@/components/resources/resource-library";

export const Route = createFileRoute("/school/resources")({
  head: () => ({ meta: [{ title: "Resources | LearnBridge" }] }),
  component: () => <ResourceLibraryPage area="school_admin" />,
});
