import { createFileRoute } from "@tanstack/react-router";

import { OfflineLibraryPage } from "@/components/resources/offline-library";

export const Route = createFileRoute("/learn/offline")({
  head: () => ({ meta: [{ title: "Offline | LearnBridge" }] }),
  component: OfflineLibraryPage,
});
