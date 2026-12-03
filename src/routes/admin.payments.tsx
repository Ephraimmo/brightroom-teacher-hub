import { createFileRoute } from "@tanstack/react-router";

import { ReconciliationPage } from "@/components/payments/reconciliation-page";

export const Route = createFileRoute("/admin/payments")({
  head: () => ({ meta: [{ title: "Payments | LearnBridge" }] }),
  component: ReconciliationPage,
});
