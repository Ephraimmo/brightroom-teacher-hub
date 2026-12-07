import { createFileRoute } from "@tanstack/react-router";

import { PlatformNoticesPage } from "@/components/notifications/notice-pages";

export const Route = createFileRoute("/admin/notices")({
  head: () => ({ meta: [{ title: "Notices | LearnBridge" }] }),
  component: PlatformNoticesPage,
});
