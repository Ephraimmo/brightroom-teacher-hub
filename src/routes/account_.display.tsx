import { createFileRoute } from "@tanstack/react-router";

import { DisplaySettingsPage } from "@/components/account/display-settings";

export const Route = createFileRoute("/account_/display")({
  head: () => ({ meta: [{ title: "Display and language | LearnBridge" }] }),
  component: DisplaySettingsPage,
});
