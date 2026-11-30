import { createFileRoute } from "@tanstack/react-router";

import { PlatformDashboard } from "@/components/admin/platform-dashboard";

export const Route = createFileRoute("/admin/")({
  head: () => ({ meta: [{ title: "Platform administration | LearnBridge" }] }),
  component: PlatformDashboard,
});
