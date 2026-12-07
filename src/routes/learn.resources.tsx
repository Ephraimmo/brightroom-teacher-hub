import { createFileRoute } from "@tanstack/react-router";

import { MyResourcesPage } from "@/components/resources/my-resources";

export const Route = createFileRoute("/learn/resources")({
  head: () => ({ meta: [{ title: "My resources | LearnBridge" }] }),
  component: MyResourcesPage,
});
