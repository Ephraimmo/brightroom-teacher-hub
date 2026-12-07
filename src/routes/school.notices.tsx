import { createFileRoute } from "@tanstack/react-router";

import { SchoolNoticesPage } from "@/components/notifications/notice-pages";

export const Route = createFileRoute("/school/notices")({
  head: () => ({ meta: [{ title: "Notices | LearnBridge" }] }),
  component: SchoolNoticesPage,
});
