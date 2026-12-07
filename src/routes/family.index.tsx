import { createFileRoute } from "@tanstack/react-router";

import { FamilyHome } from "@/components/family/family-home";

export const Route = createFileRoute("/family/")({
  head: () => ({ meta: [{ title: "My family | LearnBridge" }] }),
  component: FamilyHome,
});
