import { createFileRoute } from "@tanstack/react-router";

import { FamilySubscriptionsPage } from "@/components/subscriptions/subscriptions-page";

export const Route = createFileRoute("/family/subscriptions")({
  head: () => ({ meta: [{ title: "Subscriptions | LearnBridge" }] }),
  component: FamilySubscriptionsPage,
});
